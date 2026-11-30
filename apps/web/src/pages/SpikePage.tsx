import { useRef, useState, useEffect, useCallback } from 'react'
import { useAudioFramer } from '../hooks/useAudioFramer'
import { useYamnet } from '../hooks/useYamnet'
import { YAMNET_LABELS } from '../hooks/yamnetLabels'
import {
  makePrototype, cosine, debounceStep, initialDebounceState,
  type DebounceState, type AccelSample,
  windowRms, hysteresisStep, initialHysteresisState,
  type HysteresisConfig, type HysteresisState, type MotionState as HysteresisMotionState,
} from '@betaal/core'

type ListeningState = 'idle' | 'listening' | 'error'

interface TopClass {
  label: string
  score: number
}

interface InferenceDisplay {
  topClasses: TopClass[]
  inferenceMs: number
}

/** A taught sound prototype persisted to localStorage */
interface StoredPrototype {
  label: string
  mean: number[]
  threshold: number
}

/** Teach-flow state machine */
type TeachStep =
  | { kind: 'idle' }
  | { kind: 'naming' }
  | { kind: 'recording'; name: string; samplesCollected: number } // 0, 1, 2 collected; waiting for next frame
  | { kind: 'saving'; name: string; samplesCollected: number }    // transient: in between pressing button and frame arriving
  | { kind: 'done' }

const STORAGE_KEY = 'betaal_prototypes'
const MAX_SOUNDS = 5

// Motion constants
const MOTION_HZ_WINDOW_MS = 2000   // sliding window for Hz measurement
const ACCEL_BUFFER_SIZE = 512       // circular buffer capacity (≥ 2 s at 100 Hz)
const CALIB_DURATION_MS = 10_000   // 10 s calibration window
const RMS_WINDOW_MS = 2000         // 2 s sliding window for RMS (Req 4.2)
const RMS_INTERVAL_MS = 500        // update RMS every 500 ms
const HYSTERESIS_CFG: HysteresisConfig = {
  onThreshold: 0,  // set after calibration
  offThreshold: 0, // set after calibration
  onHoldMs: 3000,
  offHoldMs: 5000,
}

type MotionState = 'idle' | 'active' | 'denied' | 'unsupported'

/** Calibration phase for a single state (idle or running) */
type CalibPhase = 'ready' | 'recording' | 'done'

interface CalibRecord {
  phase: CalibPhase
  startMs: number | null
  /** RMS samples collected during the 10-second window */
  rmsValues: number[]
  /** Computed mean RMS once done */
  meanRms: number | null
}

interface CalibrationState {
  idle: CalibRecord
  running: CalibRecord
  /** Computed thresholds — present only when both idle & running are done */
  onThreshold: number | null
  offThreshold: number | null
}

function loadPrototypes(): StoredPrototype[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed as StoredPrototype[]
  } catch {
    return []
  }
}

function savePrototypes(list: StoredPrototype[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
}

/** Counts up elapsed time in the current machine state, refreshed every second. */
function TimeInState({
  motionState,
  transitionAt,
}: {
  motionState: HysteresisMotionState
  transitionAt: number
}) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    setElapsed(Math.floor((Date.now() - transitionAt) / 1000))
    const id = setInterval(() => {
      setElapsed(Math.floor((Date.now() - transitionAt) / 1000))
    }, 1000)
    return () => clearInterval(id)
  }, [transitionAt])
  return (
    <p className="mt-1 text-xs font-mono text-gray-400">
      In {motionState}: {elapsed.toFixed(0)} s
    </p>
  )
}

export default function SpikePage() {
  const [listenState, setListenState] = useState<ListeningState>('idle')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [level, setLevel] = useState(0)         // 0–1, RMS-based
  const [frameCount, setFrameCount] = useState(0)
  const [inferenceDisplay, setInferenceDisplay] = useState<InferenceDisplay | null>(null)

  // Teach flow
  const [teachStep, setTeachStep] = useState<TeachStep>({ kind: 'idle' })
  const [soundName, setSoundName] = useState('')
  const [taughtSounds, setTaughtSounds] = useState<StoredPrototype[]>(() => loadPrototypes())

  // Per-label detection counters (Req 3.4)
  const [detectionCounts, setDetectionCounts] = useState<Record<string, number>>({})

  // ── TP/FP/FN measurement log (Req 6.1) ──────────────────────────────────
  interface TimedEvent { label: string; t: number }
  interface LabelMetrics { TP: number; FP: number; FN: number }

  const detectorEventsRef = useRef<TimedEvent[]>([])
  const groundTruthEventsRef = useRef<TimedEvent[]>([])
  const [metrics, setMetrics] = useState<Record<string, LabelMetrics>>({})

  // Rolling average inference time
  const inferenceMsAccRef = useRef<number[]>([])
  const [avgInferenceMs, setAvgInferenceMs] = useState<number | null>(null)

  const TP_FP_FN_WINDOW_MS = 3000 // ±3 s window

  // Per-label debounce state machines (Req 3.2, 3.3)
  const debounceStatesRef = useRef<Map<string, DebounceState>>(new Map())

  // ── Motion tracking (Req 4.1) ────────────────────────────────────────────
  const [motionState, setMotionState] = useState<MotionState>('idle')
  const [motionHz, setMotionHz] = useState<number | null>(null)
  // Timestamps of recent events for Hz computation (sliding window)
  const motionTimestampsRef = useRef<number[]>([])
  // Circular buffer for raw AccelSamples (for use by task 5.2)
  const accelBufferRef = useRef<AccelSample[]>([])
  const motionHandlerRef = useRef<((e: DeviceMotionEvent) => void) | null>(null)
  const motionIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // ── Calibration + RMS + Hysteresis (Req 4.2–4.5, Task 5.2) ─────────────
  const freshCalibRecord = (): CalibRecord => ({
    phase: 'ready', startMs: null, rmsValues: [], meanRms: null,
  })
  const [calibration, setCalibration] = useState<CalibrationState>({
    idle: freshCalibRecord(),
    running: freshCalibRecord(),
    onThreshold: null,
    offThreshold: null,
  })
  // Live RMS value (updated every 500 ms)
  const [liveRms, setLiveRms] = useState<number | null>(null)
  // Hysteresis state machine
  const hysteresisStateRef = useRef<HysteresisState>(initialHysteresisState())
  const [hysteresisDisplay, setHysteresisDisplay] = useState<{
    motionState: HysteresisMotionState
    transitionAt: number  // Date.now() when last transition happened
  }>({ motionState: 'IDLE', transitionAt: Date.now() })
  // Current calibration config (copied into ref to avoid stale closures)
  const calibThresholdsRef = useRef<{ on: number; off: number } | null>(null)
  // Calibration ref for use inside intervals (avoid stale state)
  const calibrationRef = useRef<CalibrationState>(calibration)
  useEffect(() => { calibrationRef.current = calibration }, [calibration])
  // Ref to store the RMS interval id
  const rmsIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Mirror of taughtSounds for use inside handleFrame without stale closure
  const taughtSoundsRef = useRef<StoredPrototype[]>(taughtSounds)
  useEffect(() => {
    taughtSoundsRef.current = taughtSounds
  }, [taughtSounds])

  // Mirror of metrics for export (avoid stale closure in exportResults)
  const metricsRef = useRef<Record<string, LabelMetrics>>({})
  useEffect(() => { metricsRef.current = metrics }, [metrics])

  // Refs used inside handleFrame — must be refs so the callback doesn't go stale
  const teachStepRef = useRef<TeachStep>({ kind: 'idle' })
  const pendingSamplesRef = useRef<Float32Array[]>([])

  // Keep ref in sync with state
  useEffect(() => {
    teachStepRef.current = teachStep
  }, [teachStep])

  const streamRef = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const rafRef = useRef<number | null>(null)

  // ── Screen Wake Lock (Req 5.1) ───────────────────────────────────────────
  const wakeLockRef = useRef<WakeLockSentinel | null>(null)
  const [wakeLockWarning, setWakeLockWarning] = useState(false)

  const acquireWakeLock = useCallback(async () => {
    if (!('wakeLock' in navigator)) return
    try {
      const sentinel = await navigator.wakeLock.request('screen')
      wakeLockRef.current = sentinel
      setWakeLockWarning(false)
      sentinel.addEventListener('release', () => {
        // Only show warning if we're still supposed to be listening
        // (i.e. the user didn't explicitly stop — that path sets wakeLockRef to null first)
        if (wakeLockRef.current !== null) {
          setWakeLockWarning(true)
        }
      })
    } catch {
      // Silently skip — wake lock is a best-effort feature
    }
  }, [])

  const releaseWakeLock = useCallback(async () => {
    const sentinel = wakeLockRef.current
    wakeLockRef.current = null  // clear before release so the 'release' handler doesn't warn
    setWakeLockWarning(false)
    if (sentinel) {
      try { await sentinel.release() } catch { /* ignore */ }
    }
  }, [])

  const { loadState, loadProgress, errorMessage: modelError, loadModel, infer } = useYamnet()

  // Kick off model load when the page mounts
  useEffect(() => {
    loadModel()
  }, [loadModel])

  /**
   * Recompute TP/FP/FN for all labels after any new event.
   * TP: detector & ground-truth within ±3 s of each other (greedy 1:1 match)
   * FP: detector event not matched to any ground-truth
   * FN: ground-truth event not matched to any detector event
   */
  const recomputeMetrics = useCallback(() => {
    const detEvents = detectorEventsRef.current
    const gtEvents = groundTruthEventsRef.current
    const labels = Array.from(new Set([...detEvents.map((e) => e.label), ...gtEvents.map((e) => e.label)]))

    const next: Record<string, LabelMetrics> = {}
    for (const label of labels) {
      const dets = detEvents.filter((e) => e.label === label).map((e) => e.t)
      const gts = gtEvents.filter((e) => e.label === label).map((e) => e.t)

      // Greedy matching: for each GT event find the closest unmatched detector event within ±3s
      const usedDet = new Set<number>()
      const usedGt = new Set<number>()

      for (let gi = 0; gi < gts.length; gi++) {
        const gt = gts[gi]!
        let bestDist = Infinity
        let bestDi = -1
        for (let di = 0; di < dets.length; di++) {
          if (usedDet.has(di)) continue
          const dist = Math.abs(dets[di]! - gt)
          if (dist <= TP_FP_FN_WINDOW_MS && dist < bestDist) {
            bestDist = dist
            bestDi = di
          }
        }
        if (bestDi >= 0) {
          usedDet.add(bestDi)
          usedGt.add(gi)
        }
      }

      const TP = usedGt.size
      const FN = gts.length - TP
      const FP = dets.length - usedDet.size
      next[label] = { TP, FP, FN }
    }

    metricsRef.current = next
    setMetrics(next)
  }, [TP_FP_FN_WINDOW_MS])

  /** Called when user taps "I heard it" for a label (Req 6.1) */
  const iHeardIt = useCallback((label: string) => {
    groundTruthEventsRef.current = [...groundTruthEventsRef.current, { label, t: Date.now() }]
    recomputeMetrics()
  }, [recomputeMetrics])

  /** Export JSON results (Req 6.2) */
  const exportResults = useCallback(() => {
    const m = metricsRef.current
    const labels: Record<string, { TP: number; FP: number; FN: number; detections: number; groundTruth: number }> = {}
    const allLabels = Array.from(new Set([
      ...detectorEventsRef.current.map((e) => e.label),
      ...groundTruthEventsRef.current.map((e) => e.label),
    ]))
    for (const label of allLabels) {
      const met = m[label] ?? { TP: 0, FP: 0, FN: 0 }
      labels[label] = {
        TP: met.TP,
        FP: met.FP,
        FN: met.FN,
        detections: detectorEventsRef.current.filter((e) => e.label === label).length,
        groundTruth: groundTruthEventsRef.current.filter((e) => e.label === label).length,
      }
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      motionHz: null as number | null,
      avgInferenceMs: inferenceMsAccRef.current.length > 0
        ? inferenceMsAccRef.current.reduce((a, b) => a + b, 0) / inferenceMsAccRef.current.length
        : 0,
      labels,
    }
    // motionHz is set via state; read from DOM isn't ideal so we capture it via ref
    payload.motionHz = exportMotionHzRef.current

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'betaal-results.json'
    a.click()
    URL.revokeObjectURL(url)
  }, [])

  // Ref to capture latest motionHz for export without stale closure
  const exportMotionHzRef = useRef<number | null>(null)
  useEffect(() => { exportMotionHzRef.current = motionHz }, [motionHz])

  // Frame callback: run YAMNet inference, display top-3 classes, and capture samples for teach flow
  const handleFrame = useCallback((frame: Float32Array) => {
    setFrameCount((n) => n + 1)

    const result = infer(frame)
    if (!result) return

    const { scores, embedding, inferenceMs } = result

    // --- Track rolling average inference time ---
    inferenceMsAccRef.current = [...inferenceMsAccRef.current, inferenceMs]
    const acc = inferenceMsAccRef.current
    setAvgInferenceMs(acc.reduce((a, b) => a + b, 0) / acc.length)

    // --- Teach flow: capture embeddings when in 'saving' step ---
    const step = teachStepRef.current
    if (step.kind === 'saving') {
      const samples = pendingSamplesRef.current
      samples.push(new Float32Array(embedding)) // copy the embedding
      const collected = step.samplesCollected + 1

      if (collected < 3) {
        // Need more samples; go back to 'recording' waiting state
        const next: TeachStep = { kind: 'recording', name: step.name, samplesCollected: collected }
        teachStepRef.current = next
        setTeachStep(next)
      } else {
        // All 3 samples collected → compute prototype and save
        const prototype = makePrototype(samples)
        const stored: StoredPrototype = {
          label: step.name,
          mean: Array.from(prototype.mean),
          threshold: prototype.threshold,
        }

        setTaughtSounds((prev) => {
          const updated = [...prev.slice(-(MAX_SOUNDS - 1)), stored]
          savePrototypes(updated)
          return updated
        })

        pendingSamplesRef.current = []
        const next: TeachStep = { kind: 'done' }
        teachStepRef.current = next
        setTeachStep(next)
      }
    }

    // --- Live matching against taught prototypes (Req 3.1–3.4) ---
    const prototypes = taughtSoundsRef.current
    if (prototypes.length > 0) {
      const embeddingF32 = new Float32Array(embedding)
      const now = Date.now()

      for (const proto of prototypes) {
        const mean = new Float32Array(proto.mean)
        const sim = cosine(embeddingF32, mean)

        // Get or create debounce state for this label
        let dbState = debounceStatesRef.current.get(proto.label)
        if (!dbState) {
          dbState = initialDebounceState()
        }

        const { state: nextState, fired } = debounceStep(dbState, sim, proto.threshold, now)
        debounceStatesRef.current.set(proto.label, nextState)

        if (fired) {
          detectorEventsRef.current = [...detectorEventsRef.current, { label: proto.label, t: now }]
          recomputeMetrics()
          setDetectionCounts((prev) => ({
            ...prev,
            [proto.label]: (prev[proto.label] ?? 0) + 1,
          }))
        }
      }
    }

    // --- Display top-3 classes ---
    const indexed: { idx: number; score: number }[] = []
    for (let i = 0; i < scores.length; i++) {
      indexed.push({ idx: i, score: scores[i] ?? 0 })
    }
    indexed.sort((a, b) => b.score - a.score)

    const topClasses: TopClass[] = indexed.slice(0, 3).map(({ idx, score }) => ({
      label: YAMNET_LABELS[idx] ?? `class-${idx}`,
      score,
    }))

    setInferenceDisplay({ topClasses, inferenceMs })
  }, [infer, recomputeMetrics])

  const { start: startFramer, stop: stopFramer } = useAudioFramer(handleFrame)

  // Compute RMS from the AnalyserNode on every animation frame
  const tick = useCallback(() => {
    const analyser = analyserRef.current
    if (!analyser) return

    const buf = new Float32Array(analyser.fftSize)
    analyser.getFloatTimeDomainData(buf)

    let sumSq = 0
    for (let i = 0; i < buf.length; i++) {
      sumSq += buf[i] * buf[i]
    }
    const rms = Math.sqrt(sumSq / buf.length)
    setLevel(Math.min(rms * 10, 1))

    rafRef.current = requestAnimationFrame(tick)
  }, [])

  // ── Motion start / stop ──────────────────────────────────────────────────

  const stopMotion = useCallback(() => {
    if (motionHandlerRef.current) {
      window.removeEventListener('devicemotion', motionHandlerRef.current)
      motionHandlerRef.current = null
    }
    if (motionIntervalRef.current !== null) {
      clearInterval(motionIntervalRef.current)
      motionIntervalRef.current = null
    }
    if (rmsIntervalRef.current !== null) {
      clearInterval(rmsIntervalRef.current)
      rmsIntervalRef.current = null
    }
    motionTimestampsRef.current = []
    accelBufferRef.current = []
    hysteresisStateRef.current = initialHysteresisState()
    calibThresholdsRef.current = null
    setMotionState('idle')
    setMotionHz(null)
    setLiveRms(null)
    setHysteresisDisplay({ motionState: 'IDLE', transitionAt: Date.now() })
    const fresh: CalibrationState = {
      idle: { phase: 'ready', startMs: null, rmsValues: [], meanRms: null },
      running: { phase: 'ready', startMs: null, rmsValues: [], meanRms: null },
      onThreshold: null,
      offThreshold: null,
    }
    setCalibration(fresh)
    calibrationRef.current = fresh
  }, [])

  const startMotion = useCallback(async () => {
    // Guard: already active
    if (motionState === 'active') return

    // Check support
    if (typeof DeviceMotionEvent === 'undefined') {
      setMotionState('unsupported')
      return
    }

    // iOS 13+ requires explicit permission
    type DMEWithPerm = typeof DeviceMotionEvent & {
      requestPermission?: () => Promise<'granted' | 'denied'>
    }
    const DME = DeviceMotionEvent as DMEWithPerm
    if (typeof DME.requestPermission === 'function') {
      try {
        const result = await DME.requestPermission()
        if (result !== 'granted') {
          setMotionState('denied')
          return
        }
      } catch {
        setMotionState('denied')
        return
      }
    }

    // Clear old data
    motionTimestampsRef.current = []
    accelBufferRef.current = []

    const handler = (e: DeviceMotionEvent) => {
      const now = Date.now()

      // --- Hz measurement: maintain sliding window of timestamps ---
      const ts = motionTimestampsRef.current
      ts.push(now)
      const cutoff = now - MOTION_HZ_WINDOW_MS
      // Remove timestamps older than the window
      let start = 0
      while (start < ts.length && ts[start] < cutoff) start++
      if (start > 0) motionTimestampsRef.current = ts.slice(start)

      // --- Store raw sample in circular buffer ---
      const accel = e.acceleration ?? e.accelerationIncludingGravity
      if (accel) {
        const sample: AccelSample = {
          t: now,
          x: accel.x ?? 0,
          y: accel.y ?? 0,
          z: accel.z ?? 0,
        }
        const buf = accelBufferRef.current
        buf.push(sample)
        if (buf.length > ACCEL_BUFFER_SIZE) {
          accelBufferRef.current = buf.slice(buf.length - ACCEL_BUFFER_SIZE)
        }
      }
    }

    motionHandlerRef.current = handler
    window.addEventListener('devicemotion', handler)
    setMotionState('active')

    // Update Hz display every second
    motionIntervalRef.current = setInterval(() => {
      const ts = motionTimestampsRef.current
      const now = Date.now()
      const cutoff = now - MOTION_HZ_WINDOW_MS
      const inWindow = ts.filter((t) => t >= cutoff).length
      const hz = inWindow / (MOTION_HZ_WINDOW_MS / 1000)
      setMotionHz(hz)
    }, 1000)

    // ── Live RMS + hysteresis update every 500 ms (Req 4.2–4.5) ────────────
    rmsIntervalRef.current = setInterval(() => {
      const buf = accelBufferRef.current
      const rms = windowRms(buf, RMS_WINDOW_MS)
      setLiveRms(rms)

      // Feed calibration recorder if active
      const calib = calibrationRef.current
      const nowMs = Date.now()

      const tryFinish = (record: CalibRecord): CalibRecord => {
        if (record.phase !== 'recording' || record.startMs === null) return record
        // Still within window?
        if (nowMs - record.startMs < CALIB_DURATION_MS) {
          return { ...record, rmsValues: [...record.rmsValues, rms] }
        }
        // Window elapsed → compute mean and mark done
        const values = [...record.rmsValues, rms]
        const mean = values.reduce((s, v) => s + v, 0) / values.length
        return { phase: 'done', startMs: record.startMs, rmsValues: values, meanRms: mean }
      }

      const nextIdle = tryFinish(calib.idle)
      const nextRunning = tryFinish(calib.running)

      // Recompute thresholds when both are done
      let nextOn = calib.onThreshold
      let nextOff = calib.offThreshold
      if (
        nextIdle.phase === 'done' && nextRunning.phase === 'done' &&
        nextIdle.meanRms !== null && nextRunning.meanRms !== null &&
        (nextIdle !== calib.idle || nextRunning !== calib.running)
      ) {
        const idleMean = nextIdle.meanRms
        const runMean = nextRunning.meanRms
        const midpoint = (idleMean + runMean) / 2
        const gap = (runMean - idleMean) * 0.1  // 10% of range
        nextOn = midpoint + gap
        nextOff = midpoint - gap
        calibThresholdsRef.current = { on: nextOn, off: nextOff }
      }

      if (
        nextIdle !== calib.idle || nextRunning !== calib.running ||
        nextOn !== calib.onThreshold || nextOff !== calib.offThreshold
      ) {
        const updated: CalibrationState = {
          idle: nextIdle,
          running: nextRunning,
          onThreshold: nextOn,
          offThreshold: nextOff,
        }
        setCalibration(updated)
        calibrationRef.current = updated
      }

      // Run hysteresis step if calibrated
      const thresholds = calibThresholdsRef.current
      if (thresholds !== null) {
        const cfg: HysteresisConfig = {
          ...HYSTERESIS_CFG,
          onThreshold: thresholds.on,
          offThreshold: thresholds.off,
        }
        const prev = hysteresisStateRef.current
        const next = hysteresisStep(prev, rms, nowMs, cfg)
        hysteresisStateRef.current = next
        if (next.current !== prev.current) {
          setHysteresisDisplay({ motionState: next.current, transitionAt: nowMs })
        }
      }
    }, RMS_INTERVAL_MS)
  }, [motionState])

  // Clean up motion on unmount
  useEffect(() => {
    return () => {
      stopMotion()
    }
  }, [stopMotion])

  // ── Calibration handlers (Req 4.3) ───────────────────────────────────────

  const startCalibrateIdle = useCallback(() => {
    setCalibration((prev) => {
      const updated: CalibrationState = {
        ...prev,
        idle: { phase: 'recording', startMs: Date.now(), rmsValues: [], meanRms: null },
      }
      calibrationRef.current = updated
      return updated
    })
  }, [])

  const startCalibrateRunning = useCallback(() => {
    setCalibration((prev) => {
      const updated: CalibrationState = {
        ...prev,
        running: { phase: 'recording', startMs: Date.now(), rmsValues: [], meanRms: null },
      }
      calibrationRef.current = updated
      return updated
    })
  }, [])

  // ── Audio start / stop ───────────────────────────────────────────────────

  const startListening = useCallback(async () => {
    setErrorMsg(null)
    setFrameCount(0)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      })

      const ctx = new AudioContext()
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 2048
      source.connect(analyser)

      streamRef.current = stream
      audioCtxRef.current = ctx
      analyserRef.current = analyser

      setListenState('listening')
      rafRef.current = requestAnimationFrame(tick)

      // Acquire wake lock — silently skipped if unsupported (Req 5.1)
      await acquireWakeLock()

      await startFramer(ctx, source)
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Microphone permission denied. Open browser site settings and allow microphone access, then reload.'
          : err instanceof DOMException && err.name === 'NotFoundError'
            ? 'No microphone found on this device.'
            : `Could not access microphone: ${(err as Error).message}`
      setErrorMsg(msg)
      setListenState('error')
    }
  }, [tick, startFramer, acquireWakeLock])

  const stopListening = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }

    stopFramer()

    analyserRef.current?.disconnect()
    analyserRef.current = null

    audioCtxRef.current?.close()
    audioCtxRef.current = null

    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null

    // Release wake lock explicitly on stop (Req 5.1)
    releaseWakeLock()

    setLevel(0)
    setListenState('idle')
    setInferenceDisplay(null)
    setDetectionCounts({})
    debounceStatesRef.current = new Map()

    // Reset TP/FP/FN logs and inference accumulator
    detectorEventsRef.current = []
    groundTruthEventsRef.current = []
    inferenceMsAccRef.current = []
    setMetrics({})
    setAvgInferenceMs(null)

    // Reset teach flow
    const idle: TeachStep = { kind: 'idle' }
    teachStepRef.current = idle
    setTeachStep(idle)
    pendingSamplesRef.current = []
    setSoundName('')
  }, [stopFramer, releaseWakeLock])

  // Clean up on unmount
  useEffect(() => {
    return () => {
      stopListening()
    }
  }, [stopListening])

  // --- Teach flow handlers ---
  const startTeach = useCallback(() => {
    setSoundName('')
    const next: TeachStep = { kind: 'naming' }
    teachStepRef.current = next
    setTeachStep(next)
  }, [])

  const cancelTeach = useCallback(() => {
    pendingSamplesRef.current = []
    const next: TeachStep = { kind: 'idle' }
    teachStepRef.current = next
    setTeachStep(next)
    setSoundName('')
  }, [])

  const startRecordingSample = useCallback(() => {
    // The name input is in state; read it from soundName via closure — but
    // soundName is captured at the time the callback was created. We use a
    // functional approach: read from the step or pass it directly.
    // We'll determine the current name from teachStep in the caller.
    setTeachStep((prev) => {
      let name: string
      if (prev.kind === 'naming') {
        name = soundName.trim()
      } else if (prev.kind === 'recording') {
        name = prev.name
      } else {
        return prev
      }
      if (!name) return prev

      const samplesCollected = prev.kind === 'recording' ? prev.samplesCollected : 0
      const next: TeachStep = { kind: 'saving', name, samplesCollected }
      teachStepRef.current = next
      return next
    })
  }, [soundName])

  const resetTeach = useCallback(() => {
    pendingSamplesRef.current = []
    const next: TeachStep = { kind: 'idle' }
    teachStepRef.current = next
    setTeachStep(next)
    setSoundName('')
  }, [])

  const deleteSound = useCallback((label: string) => {
    setTaughtSounds((prev) => {
      const updated = prev.filter((s) => s.label !== label)
      savePrototypes(updated)
      return updated
    })
  }, [])

  const levelPct = Math.round(level * 100)
  const isListening = listenState === 'listening'
  const canTeach = isListening && taughtSounds.length < MAX_SOUNDS

  return (
    <div className="min-h-screen bg-gray-950 text-white p-6">
      <h1 className="text-2xl font-bold mb-6">Betaal Feasibility Spike</h1>

      {/* YAMNet load progress */}
      {loadState === 'loading' && (
        <div className="mb-6 max-w-sm">
          <p className="text-sm text-gray-400 mb-1">
            Loading YAMNet…{' '}
            {loadProgress !== null ? `${loadProgress}%` : ''}
          </p>
          <div className="w-full h-2 bg-gray-800 rounded overflow-hidden">
            {loadProgress !== null ? (
              <div
                className="h-full bg-indigo-500 transition-all duration-200"
                style={{ width: `${loadProgress}%` }}
              />
            ) : (
              <div className="h-full w-1/3 bg-indigo-500 animate-[slide_1.2s_ease-in-out_infinite]" />
            )}
          </div>
        </div>
      )}

      {loadState === 'error' && modelError && (
        <div
          role="alert"
          className="mb-6 p-4 bg-red-900/60 border border-red-500 rounded text-sm text-red-200"
        >
          <span className="font-semibold">Model load error: </span>
          {modelError}
        </div>
      )}

      {loadState === 'ready' && (
        <p className="mb-6 text-sm text-green-400">
          ✓ YAMNet ready
        </p>
      )}

      {/* Controls */}
      <div className="flex gap-3 mb-6 flex-wrap">
        {listenState !== 'listening' ? (
          <button
            onClick={startListening}
            disabled={loadState !== 'ready'}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed rounded font-medium transition-colors"
          >
            {loadState === 'loading' ? 'Loading model…' : 'Start listening'}
          </button>
        ) : (
          <button
            onClick={stopListening}
            className="px-4 py-2 bg-red-600 hover:bg-red-500 rounded font-medium transition-colors"
          >
            Stop listening
          </button>
        )}

        {/* Teach new sound button — only while listening and below limit */}
        {isListening && teachStep.kind === 'idle' && (
          <button
            onClick={startTeach}
            disabled={!canTeach}
            title={!canTeach ? `Maximum ${MAX_SOUNDS} taught sounds reached` : undefined}
            className="px-4 py-2 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed rounded font-medium transition-colors"
          >
            Teach new sound
          </button>
        )}
      </div>

      {/* Error message */}
      {listenState === 'error' && errorMsg && (
        <div
          role="alert"
          className="mb-6 p-4 bg-red-900/60 border border-red-500 rounded text-sm text-red-200"
        >
          <span className="font-semibold">Microphone error: </span>
          {errorMsg}
        </div>
      )}

      {/* ── Wake lock released warning (Req 5.1) ── */}
      {wakeLockWarning && (
        <button
          onClick={acquireWakeLock}
          className="mb-6 w-full max-w-sm flex items-center gap-2 px-4 py-3 bg-yellow-600/80 hover:bg-yellow-500/80 border border-yellow-400 rounded text-sm font-medium text-yellow-100 transition-colors"
          aria-live="assertive"
        >
          <span>⚠️ Screen lock released — the screen may turn off. Tap to re-acquire.</span>
        </button>
      )}

      {/* ── Motion section (Req 4.1–4.5) ── */}
      <div className="mb-6">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wide mb-3">
          Motion sensor
        </h2>

        <div className="flex gap-3 mb-3 flex-wrap">
          {motionState !== 'active' ? (
            <button
              onClick={startMotion}
              className="px-4 py-2 bg-violet-600 hover:bg-violet-500 rounded font-medium transition-colors"
            >
              Start motion
            </button>
          ) : (
            <button
              onClick={stopMotion}
              className="px-4 py-2 bg-red-600 hover:bg-red-500 rounded font-medium transition-colors"
            >
              Stop motion
            </button>
          )}
        </div>

        {motionState === 'unsupported' && (
          <p className="text-sm text-yellow-400">
            ⚠ devicemotion is not supported in this browser.
          </p>
        )}

        {motionState === 'denied' && (
          <p className="text-sm text-red-400">
            ✕ Motion permission denied. Grant permission in iOS Settings and reload.
          </p>
        )}

        {motionState === 'active' && (
          <div className="space-y-4 max-w-sm">
            {/* Hz readout */}
            <p className="text-sm font-mono text-violet-300">
              Motion:{' '}
              {motionHz !== null ? (
                <span className="font-semibold">{motionHz.toFixed(1)} Hz</span>
              ) : (
                <span className="text-gray-500">measuring…</span>
              )}
            </p>

            {/* Live RMS (Req 4.2) */}
            <p className="text-sm font-mono text-violet-300">
              RMS:{' '}
              {liveRms !== null ? (
                <span className="font-semibold">{liveRms.toFixed(4)}</span>
              ) : (
                <span className="text-gray-500">waiting…</span>
              )}
            </p>

            {/* Calibration (Req 4.3) */}
            <div className="p-3 bg-gray-800 rounded border border-violet-800">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
                Calibration
              </p>

              {/* Calibration status line */}
              {calibration.onThreshold !== null && calibration.offThreshold !== null ? (
                <p className="text-xs font-mono text-green-400 mb-2">
                  ✓ Calibrated — idle RMS: {calibration.idle.meanRms?.toFixed(4)}{' '}
                  · running RMS: {calibration.running.meanRms?.toFixed(4)}{' '}
                  · on≥{calibration.onThreshold.toFixed(4)}{' '}
                  · off&lt;{calibration.offThreshold.toFixed(4)}
                </p>
              ) : (
                <p className="text-xs text-gray-500 mb-2">Not calibrated yet</p>
              )}

              <div className="flex gap-2 flex-wrap">
                {/* Calibrate idle */}
                <button
                  onClick={startCalibrateIdle}
                  disabled={calibration.idle.phase === 'recording'}
                  className="px-3 py-1.5 bg-gray-600 hover:bg-gray-500 disabled:opacity-40 disabled:cursor-not-allowed rounded text-xs font-medium transition-colors"
                >
                  {calibration.idle.phase === 'recording'
                    ? `Recording idle… ${Math.min(
                        Math.round(((calibration.idle.rmsValues.length) / (CALIB_DURATION_MS / RMS_INTERVAL_MS)) * 100),
                        100,
                      )}%`
                    : calibration.idle.phase === 'done'
                      ? `✓ Idle done (${calibration.idle.meanRms?.toFixed(4)})`
                      : 'Calibrate idle (10 s)'}
                </button>

                {/* Calibrate running */}
                <button
                  onClick={startCalibrateRunning}
                  disabled={calibration.running.phase === 'recording'}
                  className="px-3 py-1.5 bg-gray-600 hover:bg-gray-500 disabled:opacity-40 disabled:cursor-not-allowed rounded text-xs font-medium transition-colors"
                >
                  {calibration.running.phase === 'recording'
                    ? `Recording running… ${Math.min(
                        Math.round(((calibration.running.rmsValues.length) / (CALIB_DURATION_MS / RMS_INTERVAL_MS)) * 100),
                        100,
                      )}%`
                    : calibration.running.phase === 'done'
                      ? `✓ Running done (${calibration.running.meanRms?.toFixed(4)})`
                      : 'Calibrate running (10 s)'}
                </button>
              </div>
            </div>

            {/* Machine state + time-in-state (Req 4.4, 4.5) */}
            {calibration.onThreshold !== null && (
              <div className="p-3 bg-gray-800 rounded border border-violet-800">
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
                  Machine state
                </p>
                <div className="flex items-center gap-3">
                  <span
                    className={`inline-block w-3 h-3 rounded-full ${
                      hysteresisDisplay.motionState === 'RUNNING'
                        ? 'bg-green-400'
                        : 'bg-gray-500'
                    }`}
                  />
                  <span
                    className={`text-lg font-bold font-mono ${
                      hysteresisDisplay.motionState === 'RUNNING'
                        ? 'text-green-400'
                        : 'text-gray-400'
                    }`}
                  >
                    {hysteresisDisplay.motionState}
                  </span>
                </div>
                <TimeInState
                  motionState={hysteresisDisplay.motionState}
                  transitionAt={hysteresisDisplay.transitionAt}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Teach flow panel ── */}
      {isListening && teachStep.kind !== 'idle' && (
        <div className="mb-6 max-w-sm p-4 bg-gray-800 rounded border border-emerald-700">
          <h2 className="text-sm font-semibold text-emerald-400 uppercase tracking-wide mb-3">
            Teach a sound
          </h2>

          {/* Step: naming */}
          {teachStep.kind === 'naming' && (
            <div className="space-y-3">
              <label className="block text-sm text-gray-300">
                Sound name
                <input
                  type="text"
                  value={soundName}
                  onChange={(e) => setSoundName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && soundName.trim()) startRecordingSample()
                  }}
                  placeholder="e.g. kettle whistle"
                  className="mt-1 block w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded text-white placeholder-gray-500 focus:outline-none focus:border-emerald-500"
                  autoFocus
                />
              </label>
              <div className="flex gap-2">
                <button
                  onClick={startRecordingSample}
                  disabled={!soundName.trim()}
                  className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed rounded text-sm font-medium transition-colors"
                >
                  Record sample
                </button>
                <button
                  onClick={cancelTeach}
                  className="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 rounded text-sm font-medium transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Step: waiting for next frame (recording state) */}
          {teachStep.kind === 'recording' && (
            <div className="space-y-3">
              <p className="text-sm text-gray-300">
                Sound: <span className="font-semibold text-white">{teachStep.name}</span>
              </p>
              <p className="text-sm text-gray-400">
                Sample {teachStep.samplesCollected}/3 recorded.{' '}
                {teachStep.samplesCollected < 3
                  ? `Make the sound, then press the button.`
                  : ''}
              </p>
              <div className="flex gap-2">
                <button
                  onClick={startRecordingSample}
                  className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 rounded text-sm font-medium transition-colors"
                >
                  Record sample {teachStep.samplesCollected + 1}/3
                </button>
                <button
                  onClick={cancelTeach}
                  className="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 rounded text-sm font-medium transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Step: waiting for embedding (saving / capturing state) */}
          {teachStep.kind === 'saving' && (
            <div className="space-y-3">
              <p className="text-sm text-gray-300">
                Sound: <span className="font-semibold text-white">{teachStep.name}</span>
              </p>
              <p className="text-sm text-emerald-400 animate-pulse">
                ⏺ Capturing sample {teachStep.samplesCollected + 1}/3…
              </p>
              <p className="text-xs text-gray-500">Waiting for the next audio frame…</p>
            </div>
          )}

          {/* Step: done */}
          {teachStep.kind === 'done' && (
            <div className="space-y-3">
              <p className="text-sm text-green-400 font-medium">
                ✓ Sample 3/3 — Done! Prototype saved.
              </p>
              <button
                onClick={resetTeach}
                className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 rounded text-sm font-medium transition-colors"
              >
                Teach another
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Taught sounds list ── */}
      {taughtSounds.length > 0 && (
        <div className="mb-6 max-w-sm">
          <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wide mb-2">
            Taught sounds ({taughtSounds.length}/{MAX_SOUNDS})
          </h2>
          <ul className="space-y-2">
            {taughtSounds.map((s) => {
              const met = metrics[s.label]
              return (
                <li
                  key={s.label}
                  className="flex flex-col gap-1.5 px-3 py-2 bg-gray-800 rounded"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-sm text-white font-medium">{s.label}</span>
                      <span className="ml-2 text-xs font-mono text-gray-400">
                        threshold {s.threshold.toFixed(3)}
                      </span>
                      {detectionCounts[s.label] !== undefined && (
                        <span className="ml-2 text-xs font-mono text-emerald-400">
                          {detectionCounts[s.label]} detection{detectionCounts[s.label] === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                    <button
                      onClick={() => deleteSound(s.label)}
                      className="text-xs text-red-400 hover:text-red-300 transition-colors ml-3"
                      title="Delete"
                    >
                      ✕
                    </button>
                  </div>

                  {/* TP/FP/FN metrics (Req 6.1) */}
                  {met && (
                    <p className="text-xs font-mono text-gray-300">
                      TP={met.TP} FP={met.FP} FN={met.FN}
                    </p>
                  )}

                  {/* "I heard it" button (Req 6.1) */}
                  {isListening && (
                    <button
                      onClick={() => iHeardIt(s.label)}
                      className="self-start px-2 py-1 bg-amber-600 hover:bg-amber-500 rounded text-xs font-medium transition-colors"
                    >
                      I heard it
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {/* Level meter + frame counter */}
      {listenState === 'listening' && (
        <div className="max-w-sm">
          <p className="text-sm text-gray-400 mb-1">
            Level — {levelPct}%
          </p>
          <div className="w-full h-5 bg-gray-800 rounded overflow-hidden">
            <div
              className="h-full bg-indigo-500 transition-none"
              style={{ width: `${levelPct}%` }}
            />
          </div>

          <p className="mt-4 text-sm text-gray-300">
            Frames captured:{' '}
            <span className="font-mono font-semibold text-indigo-400">
              {frameCount}
            </span>
            <span className="text-xs text-gray-500 ml-2">
              (15 600 samples @ 16 kHz, hop 0.5 s)
            </span>
          </p>

          {/* Top-3 YAMNet classes */}
          {inferenceDisplay && (
            <div className="mt-4 p-3 bg-gray-800 rounded">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                  Top classes
                </span>
                <span className="text-xs font-mono text-gray-500">
                  Inference: {inferenceDisplay.inferenceMs.toFixed(0)} ms
                  {avgInferenceMs !== null && (
                    <span className="ml-2 text-gray-400">
                      (avg {avgInferenceMs.toFixed(0)} ms)
                    </span>
                  )}
                </span>
              </div>
              <ul className="space-y-2">
                {inferenceDisplay.topClasses.map((cls, rank) => {
                  const pct = Math.round(cls.score * 100)
                  return (
                    <li key={rank} className="flex items-center gap-2">
                      <span className="w-4 text-xs text-gray-500 text-right shrink-0">
                        {rank + 1}.
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between mb-0.5">
                          <span className="text-sm text-gray-200 truncate">
                            {cls.label}
                          </span>
                          <span className="text-xs font-mono text-indigo-400 ml-2 shrink-0">
                            {pct}%
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-gray-700 rounded overflow-hidden">
                          <div
                            className="h-full bg-indigo-500 transition-all duration-200"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          <p className="mt-4 text-xs text-gray-500">
            Audio is processed on-device only — no samples are stored or sent anywhere.
          </p>

          {/* Export results (Req 6.2) */}
          <button
            onClick={exportResults}
            className="mt-4 px-4 py-2 bg-sky-700 hover:bg-sky-600 rounded font-medium text-sm transition-colors"
          >
            Export results
          </button>
        </div>
      )}
    </div>
  )
}
