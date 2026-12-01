import { useRef, useState, useEffect, useCallback } from "react"
import { useAudioFramer } from "../hooks/useAudioFramer"
import { useYamnet } from "../hooks/useYamnet"
import { YAMNET_LABELS } from "../hooks/yamnetLabels"
import {
  makePrototype, cosine, debounceStep, initialDebounceState, shouldFire,
  type DebounceState, type AccelSample,
  windowRms, hysteresisStep, initialHysteresisState,
  type HysteresisConfig, type HysteresisState, type MotionState as HysteresisMotionState,
} from "@betaal/core"

type ListeningState = "idle" | "listening" | "error"

interface TopClass { label: string; score: number }
interface InferenceDisplay { topClasses: TopClass[]; inferenceMs: number }

interface TaughtSound {
  id: string
  name: string
  samples: number[][]      // up to 10 raw embeddings, newest-first
  mean: number[]
  threshold: number
  cooldownMs: number
  createdAt: number
}

type TeachStep =
  | { kind: "idle" }
  | { kind: "naming" }
  | { kind: "recording"; name: string; samplesCollected: number }
  | { kind: "countdown"; name: string; samplesCollected: number; endMs: number; candidates: Float32Array[] }
  | { kind: "done" }

const STORAGE_KEY  = "betaal_prototypes"
const V2_STORAGE_KEY = "betaal.sounds.v2"
const MAX_SOUNDS   = 5
const BG_COLLECT_MS = 5_000  // auto-collect background for 5 s after listen start
const COUNTDOWN_MS  = 3_000  // 3-second recording window per sample

const MOTION_HZ_WINDOW_MS = 2000
const ACCEL_BUFFER_SIZE   = 512
const CALIB_DURATION_MS   = 10_000
const RMS_WINDOW_MS       = 2000
const RMS_INTERVAL_MS     = 500
const HYSTERESIS_CFG: HysteresisConfig = {
  onThreshold: 0, offThreshold: 0, onHoldMs: 3000, offHoldMs: 5000,
}

type MotionState = "idle" | "active" | "denied" | "unsupported"
type CalibPhase  = "ready" | "recording" | "done"

interface CalibRecord {
  phase: CalibPhase; startMs: number | null; rmsValues: number[]; meanRms: number | null
}
interface CalibrationState {
  idle: CalibRecord; running: CalibRecord
  onThreshold: number | null; offThreshold: number | null
}

function loadSounds(): TaughtSound[] {
  try {
    const v2raw = localStorage.getItem(V2_STORAGE_KEY)
    if (v2raw) {
      const parsed = JSON.parse(v2raw) as unknown
      if (Array.isArray(parsed) && parsed.length > 0) return parsed as TaughtSound[]
    }
  } catch { /* fall through to migration */ }

  // Migration from v1 "betaal_prototypes"
  try {
    const v1raw = localStorage.getItem(STORAGE_KEY)
    if (!v1raw) return []
    const parsed = JSON.parse(v1raw) as unknown
    if (!Array.isArray(parsed)) return []
    const v1 = parsed as Array<{ label: string; mean: number[]; threshold: number }>
    const migrated: TaughtSound[] = v1.map((entry) => ({
      id: crypto.randomUUID(),
      name: entry.label,
      samples: [entry.mean],   // only the stored mean is available
      mean: entry.mean,
      threshold: entry.threshold,
      cooldownMs: 3000,
      createdAt: Date.now(),
    }))
    localStorage.setItem(V2_STORAGE_KEY, JSON.stringify(migrated))
    return migrated
  } catch { return [] }
}

function saveSounds(list: TaughtSound[]): void {
  localStorage.setItem(V2_STORAGE_KEY, JSON.stringify(list))
}

function TimeInState({ motionState, transitionAt }: { motionState: HysteresisMotionState; transitionAt: number }) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    setElapsed(Math.floor((Date.now() - transitionAt) / 1000))
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - transitionAt) / 1000)), 1000)
    return () => clearInterval(id)
  }, [transitionAt])
  return <p className="mt-1 text-xs font-mono text-gray-400">In {motionState}: {elapsed.toFixed(0)} s</p>
}

export default function SpikePage() {
  const [listenState, setListenState] = useState<ListeningState>("idle")
  const [errorMsg,    setErrorMsg]    = useState<string | null>(null)
  const [level,       setLevel]       = useState(0)
  const [frameCount,  setFrameCount]  = useState(0)
  const [inferenceDisplay, setInferenceDisplay] = useState<InferenceDisplay | null>(null)

  // Teach flow
  const [teachStep,    setTeachStep]    = useState<TeachStep>({ kind: "idle" })
  const [soundName,    setSoundName]    = useState("")
  const [taughtSounds, setTaughtSounds] = useState<TaughtSound[]>(() => loadSounds())

  // Per-label live similarity (for similarity bars)
  const [liveSims, setLiveSims] = useState<Record<string, number>>({})

  // Per-label detection counters
  const [detectionCounts, setDetectionCounts] = useState<Record<string, number>>({})

  // TP/FP/FN
  interface TimedEvent { label: string; t: number }
  interface LabelMetrics { TP: number; FP: number; FN: number }
  const detectorEventsRef  = useRef<TimedEvent[]>([])
  const groundTruthEventsRef = useRef<TimedEvent[]>([])
  const [metrics, setMetrics] = useState<Record<string, LabelMetrics>>({})

  // Rolling inference time (capped at 100)
  const inferenceMsAccRef  = useRef<number[]>([])
  const [avgInferenceMs, setAvgInferenceMs] = useState<number | null>(null)
  const TP_FP_FN_WINDOW_MS = 3000

  // Per-label debounce states
  const debounceStatesRef = useRef<Map<string, DebounceState>>(new Map())

  // Background prototype
  const backgroundMeanRef   = useRef<Float32Array | null>(null)
  const bgCollectUntilRef   = useRef<number>(0)
  const bgCandidatesRef     = useRef<Float32Array[]>([])
  const [bgCollected, setBgCollected] = useState(false)

  // Motion
  const [motionState, setMotionState] = useState<MotionState>("idle")
  const [motionHz,    setMotionHz]    = useState<number | null>(null)
  const motionTimestampsRef = useRef<number[]>([])
  const accelBufferRef      = useRef<AccelSample[]>([])
  const motionHandlerRef    = useRef<((e: DeviceMotionEvent) => void) | null>(null)
  const motionIntervalRef   = useRef<ReturnType<typeof setInterval> | null>(null)

  // Calibration + RMS + Hysteresis
  const freshCalibRecord = (): CalibRecord => ({ phase: "ready", startMs: null, rmsValues: [], meanRms: null })
  const [calibration, setCalibration] = useState<CalibrationState>({
    idle: freshCalibRecord(), running: freshCalibRecord(), onThreshold: null, offThreshold: null,
  })
  const [liveRms, setLiveRms]       = useState<number | null>(null)
  const hysteresisStateRef          = useRef<HysteresisState>(initialHysteresisState())
  const [hysteresisDisplay, setHysteresisDisplay] = useState<{ motionState: HysteresisMotionState; transitionAt: number }>({ motionState: "IDLE", transitionAt: Date.now() })
  const calibThresholdsRef = useRef<{ on: number; off: number } | null>(null)
  const calibrationRef     = useRef<CalibrationState>(calibration)
  useEffect(() => { calibrationRef.current = calibration }, [calibration])
  const rmsIntervalRef     = useRef<ReturnType<typeof setInterval> | null>(null)

  const taughtSoundsRef = useRef<TaughtSound[]>(taughtSounds)
  useEffect(() => { taughtSoundsRef.current = taughtSounds }, [taughtSounds])

  const metricsRef = useRef<Record<string, LabelMetrics>>({})
  useEffect(() => { metricsRef.current = metrics }, [metrics])

  const teachStepRef      = useRef<TeachStep>({ kind: "idle" })
  const pendingSamplesRef = useRef<Float32Array[]>([])
  useEffect(() => { teachStepRef.current = teachStep }, [teachStep])

  const streamRef   = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const rafRef      = useRef<number | null>(null)

  // Wake lock
  const wakeLockRef = useRef<WakeLockSentinel | null>(null)
  const [wakeLockWarning, setWakeLockWarning] = useState(false)

  const exportMotionHzRef = useRef<number | null>(null)
  useEffect(() => { exportMotionHzRef.current = motionHz }, [motionHz])

  const acquireWakeLock = useCallback(async () => {
    if (!("wakeLock" in navigator)) return
    try {
      const sentinel = await navigator.wakeLock.request("screen")
      wakeLockRef.current = sentinel
      setWakeLockWarning(false)
      sentinel.addEventListener("release", () => {
        if (wakeLockRef.current !== null) setWakeLockWarning(true)
      })
    } catch { /* best effort */ }
  }, [])

  const releaseWakeLock = useCallback(async () => {
    const sentinel = wakeLockRef.current
    wakeLockRef.current = null
    setWakeLockWarning(false)
    if (sentinel) { try { await sentinel.release() } catch { /* ignore */ } }
  }, [])

  const { loadState, loadProgress, errorMessage: modelError, inferError, activeBackend, loadModel, infer } = useYamnet()

  useEffect(() => { loadModel() }, [loadModel])

  const recomputeMetrics = useCallback(() => {
    const detEvents = detectorEventsRef.current
    const gtEvents  = groundTruthEventsRef.current
    const labels    = Array.from(new Set([...detEvents.map((e) => e.label), ...gtEvents.map((e) => e.label)]))
    const next: Record<string, LabelMetrics> = {}
    for (const label of labels) {
      const dets = detEvents.filter((e) => e.label === label).map((e) => e.t)
      const gts  = gtEvents.filter((e)  => e.label === label).map((e) => e.t)
      const usedDet = new Set<number>(); const usedGt = new Set<number>()
      for (let gi = 0; gi < gts.length; gi++) {
        const gt = gts[gi]!; let bestDist = Infinity; let bestDi = -1
        for (let di = 0; di < dets.length; di++) {
          if (usedDet.has(di)) continue
          const dist = Math.abs(dets[di]! - gt)
          if (dist <= TP_FP_FN_WINDOW_MS && dist < bestDist) { bestDist = dist; bestDi = di }
        }
        if (bestDi >= 0) { usedDet.add(bestDi); usedGt.add(gi) }
      }
      next[label] = { TP: usedGt.size, FN: gts.length - usedGt.size, FP: dets.length - usedDet.size }
    }
    metricsRef.current = next
    setMetrics(next)
  }, [TP_FP_FN_WINDOW_MS])

  const iHeardIt = useCallback((id: string) => {
    groundTruthEventsRef.current = [...groundTruthEventsRef.current, { label: id, t: Date.now() }]
    recomputeMetrics()
  }, [recomputeMetrics])

  const exportResults = useCallback(() => {
    const m = metricsRef.current
    const allLabels = Array.from(new Set([
      ...detectorEventsRef.current.map((e) => e.label),
      ...groundTruthEventsRef.current.map((e) => e.label),
    ]))
    const labels: Record<string, { TP: number; FP: number; FN: number; detections: number; groundTruth: number }> = {}
    for (const label of allLabels) {
      const met = m[label] ?? { TP: 0, FP: 0, FN: 0 }
      labels[label] = {
        TP: met.TP, FP: met.FP, FN: met.FN,
        detections:   detectorEventsRef.current.filter((e) => e.label === label).length,
        groundTruth:  groundTruthEventsRef.current.filter((e) => e.label === label).length,
      }
    }
    const acc = inferenceMsAccRef.current
    const payload = {
      exportedAt: new Date().toISOString(),
      motionHz: exportMotionHzRef.current,
      avgInferenceMs: acc.length > 0 ? acc.reduce((a, b) => a + b, 0) / acc.length : 0,
      labels,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a"); a.href = url; a.download = "betaal-results.json"; a.click()
    URL.revokeObjectURL(url)
  }, [])

  // -- handleFrame ----------------------------------------------------------
  const handleFrame = useCallback((frame: Float32Array) => {
    setFrameCount((n) => n + 1)

    const result = infer(frame)
    if (!result) return

    const { scores, embedding, inferenceMs } = result

    // Cap rolling inference buffer at 100
    inferenceMsAccRef.current = [...inferenceMsAccRef.current, inferenceMs].slice(-100)
    const acc = inferenceMsAccRef.current
    setAvgInferenceMs(acc.reduce((a, b) => a + b, 0) / acc.length)

    // --- Background collection (auto 5 s after listen start) ---
    const now = Date.now()
    if (now < bgCollectUntilRef.current) {
      bgCandidatesRef.current.push(new Float32Array(embedding))
    } else if (bgCandidatesRef.current.length > 0 && backgroundMeanRef.current === null) {
      // Compute mean background embedding
      const cands = bgCandidatesRef.current
      const mean  = new Float32Array(embedding.length)
      for (const c of cands) { for (let i = 0; i < mean.length; i++) mean[i] += c[i] ?? 0 }
      for (let i = 0; i < mean.length; i++) mean[i] /= cands.length
      backgroundMeanRef.current = mean
      bgCandidatesRef.current   = []
      setBgCollected(true)
    }

    // --- Teach flow: countdown recording ---
    const step = teachStepRef.current
    if (step.kind === "countdown") {
      if (now < step.endMs) {
        // Still within window � accumulate candidate embeddings
        const updated: TeachStep = {
          ...step,
          candidates: [...step.candidates, new Float32Array(embedding)],
        }
        teachStepRef.current = updated
        setTeachStep(updated)
      } else {
        // Pick best-energy candidate
        const cands = step.candidates
        let bestIdx = 0; let bestEnergy = -Infinity
        for (let i = 0; i < cands.length; i++) {
          const c = cands[i]!
          const energy = c.reduce((s, x) => s + x * x, 0)
          if (energy > bestEnergy) { bestEnergy = energy; bestIdx = i }
        }
        const best = cands.length > 0 ? cands[bestIdx]! : new Float32Array(embedding)
        pendingSamplesRef.current.push(best)

        const collected = step.samplesCollected + 1
        if (collected < 3) {
          const next: TeachStep = { kind: "recording", name: step.name, samplesCollected: collected }
          teachStepRef.current = next; setTeachStep(next)
        } else {
          const prototype = makePrototype(pendingSamplesRef.current)
          const stored: TaughtSound = {
            id: crypto.randomUUID(),
            name: step.name,
          samples: pendingSamplesRef.current.map((s) => Array.from(s)),
            mean: Array.from(prototype.mean),
            threshold: prototype.threshold,
            cooldownMs: 3000,
            createdAt: Date.now(),
          }
          setTaughtSounds((prev) => {
            const updated = [...prev.slice(-(MAX_SOUNDS - 1)), stored]
            saveSounds(updated); return updated
          })
          pendingSamplesRef.current = []
          const next: TeachStep = { kind: "done" }
          teachStepRef.current = next; setTeachStep(next)
        }
      }
    }

    // --- Live matching ---
    const prototypes = taughtSoundsRef.current
    if (prototypes.length > 0) {
      const embeddingF32 = new Float32Array(embedding)
      const bgMean       = backgroundMeanRef.current

      const newSims: Record<string, number> = {}

      for (const proto of prototypes) {
        const mean = new Float32Array(proto.mean)
        const sim  = cosine(embeddingF32, mean)
        newSims[proto.id] = sim

        const fires = bgMean !== null
          ? shouldFire(embeddingF32, mean, proto.threshold, bgMean)
          : sim >= proto.threshold  // fallback: bg not yet collected

        let dbState = debounceStatesRef.current.get(proto.id) ?? initialDebounceState()
        const { state: nextState, fired } = debounceStep(dbState, fires ? 1.0 : 0.0, 0.5, now, proto.cooldownMs)
        debounceStatesRef.current.set(proto.id, nextState)

        if (fired) {
          detectorEventsRef.current = [...detectorEventsRef.current, { label: proto.id, t: now }]
          recomputeMetrics()
          setDetectionCounts((prev) => ({ ...prev, [proto.id]: (prev[proto.id] ?? 0) + 1 }))
        }
      }

      setLiveSims(newSims)
    }

    // --- Top-3 display ---
    const indexed = Array.from({ length: scores.length }, (_, i) => ({ idx: i, score: scores[i] ?? 0 }))
    indexed.sort((a, b) => b.score - a.score)
    const topClasses: TopClass[] = indexed.slice(0, 3).map(({ idx, score }) => ({
      label: YAMNET_LABELS[idx] ?? `class-${idx}`, score,
    }))
    setInferenceDisplay({ topClasses, inferenceMs })
  }, [infer, recomputeMetrics])

  const { start: startFramer, stop: stopFramer } = useAudioFramer(handleFrame)

  // Level meter
  const tick = useCallback(() => {
    const analyser = analyserRef.current; if (!analyser) return
    const buf = new Float32Array(analyser.fftSize)
    analyser.getFloatTimeDomainData(buf)
    let sumSq = 0
    for (let i = 0; i < buf.length; i++) sumSq += (buf[i] ?? 0) * (buf[i] ?? 0)
    setLevel(Math.min(Math.sqrt(sumSq / buf.length) * 10, 1))
    rafRef.current = requestAnimationFrame(tick)
  }, [])

  // -- Motion ---------------------------------------------------------------
  const stopMotion = useCallback(() => {
    if (motionHandlerRef.current) { window.removeEventListener("devicemotion", motionHandlerRef.current); motionHandlerRef.current = null }
    if (motionIntervalRef.current !== null) { clearInterval(motionIntervalRef.current); motionIntervalRef.current = null }
    if (rmsIntervalRef.current !== null)    { clearInterval(rmsIntervalRef.current);    rmsIntervalRef.current = null }
    motionTimestampsRef.current = []; accelBufferRef.current = []
    hysteresisStateRef.current = initialHysteresisState(); calibThresholdsRef.current = null
    setMotionState("idle"); setMotionHz(null); setLiveRms(null)
    setHysteresisDisplay({ motionState: "IDLE", transitionAt: Date.now() })
    const fresh: CalibrationState = { idle: freshCalibRecord(), running: freshCalibRecord(), onThreshold: null, offThreshold: null }
    setCalibration(fresh); calibrationRef.current = fresh
  }, [])

  const startMotion = useCallback(async () => {
    if (motionState === "active") return
    if (typeof DeviceMotionEvent === "undefined") { setMotionState("unsupported"); return }
    type DMEWithPerm = typeof DeviceMotionEvent & { requestPermission?: () => Promise<"granted" | "denied"> }
    const DME = DeviceMotionEvent as DMEWithPerm
    if (typeof DME.requestPermission === "function") {
      try {
        const result = await DME.requestPermission()
        if (result !== "granted") { setMotionState("denied"); return }
      } catch { setMotionState("denied"); return }
    }
    motionTimestampsRef.current = []; accelBufferRef.current = []
    const handler = (e: DeviceMotionEvent) => {
      const now = Date.now()
      const ts = motionTimestampsRef.current; ts.push(now)
      let start = 0; while (start < ts.length && ts[start]! < now - MOTION_HZ_WINDOW_MS) start++
      if (start > 0) motionTimestampsRef.current = ts.slice(start)
      const accel = e.acceleration ?? e.accelerationIncludingGravity
      if (accel) {
        const sample: AccelSample = { t: now, x: accel.x ?? 0, y: accel.y ?? 0, z: accel.z ?? 0 }
        const buf = accelBufferRef.current; buf.push(sample)
        if (buf.length > ACCEL_BUFFER_SIZE) accelBufferRef.current = buf.slice(buf.length - ACCEL_BUFFER_SIZE)
      }
    }
    motionHandlerRef.current = handler; window.addEventListener("devicemotion", handler); setMotionState("active")
    motionIntervalRef.current = setInterval(() => {
      const ts = motionTimestampsRef.current; const now = Date.now()
      const inWindow = ts.filter((t) => t >= now - MOTION_HZ_WINDOW_MS).length
      setMotionHz(inWindow / (MOTION_HZ_WINDOW_MS / 1000))
    }, 1000)
    rmsIntervalRef.current = setInterval(() => {
      const rms = windowRms(accelBufferRef.current, RMS_WINDOW_MS); setLiveRms(rms)
      const calib = calibrationRef.current; const nowMs = Date.now()
      const tryFinish = (record: CalibRecord): CalibRecord => {
        if (record.phase !== "recording" || record.startMs === null) return record
        if (nowMs - record.startMs < CALIB_DURATION_MS) return { ...record, rmsValues: [...record.rmsValues, rms] }
        const values = [...record.rmsValues, rms]; const mean = values.reduce((s, v) => s + v, 0) / values.length
        return { phase: "done", startMs: record.startMs, rmsValues: values, meanRms: mean }
      }
      const nextIdle = tryFinish(calib.idle); const nextRunning = tryFinish(calib.running)
      let nextOn = calib.onThreshold; let nextOff = calib.offThreshold
      if (nextIdle.phase === "done" && nextRunning.phase === "done" && nextIdle.meanRms !== null && nextRunning.meanRms !== null && (nextIdle !== calib.idle || nextRunning !== calib.running)) {
        const midpoint = (nextIdle.meanRms + nextRunning.meanRms) / 2; const gap = (nextRunning.meanRms - nextIdle.meanRms) * 0.1
        nextOn = midpoint + gap; nextOff = midpoint - gap; calibThresholdsRef.current = { on: nextOn, off: nextOff }
      }
      if (nextIdle !== calib.idle || nextRunning !== calib.running || nextOn !== calib.onThreshold || nextOff !== calib.offThreshold) {
        const updated: CalibrationState = { idle: nextIdle, running: nextRunning, onThreshold: nextOn, offThreshold: nextOff }
        setCalibration(updated); calibrationRef.current = updated
      }
      const thresholds = calibThresholdsRef.current
      if (thresholds !== null) {
        const cfg: HysteresisConfig = { ...HYSTERESIS_CFG, onThreshold: thresholds.on, offThreshold: thresholds.off }
        const prev = hysteresisStateRef.current; const next = hysteresisStep(prev, rms, nowMs, cfg)
        hysteresisStateRef.current = next
        if (next.current !== prev.current) setHysteresisDisplay({ motionState: next.current, transitionAt: nowMs })
      }
    }, RMS_INTERVAL_MS)
  }, [motionState])

  useEffect(() => () => stopMotion(), [stopMotion])

  const startCalibrateIdle    = useCallback(() => { setCalibration((prev) => { const updated: CalibrationState = { ...prev, idle:    { phase: "recording", startMs: Date.now(), rmsValues: [], meanRms: null } }; calibrationRef.current = updated; return updated }) }, [])
  const startCalibrateRunning = useCallback(() => { setCalibration((prev) => { const updated: CalibrationState = { ...prev, running: { phase: "recording", startMs: Date.now(), rmsValues: [], meanRms: null } }; calibrationRef.current = updated; return updated }) }, [])

  // -- Audio start / stop ---------------------------------------------------
  const startListening = useCallback(async () => {
    setErrorMsg(null); setFrameCount(0)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      })
      // Request 16 kHz directly � browser may honour this or not
      const ctx     = new AudioContext({ sampleRate: 16000 })
      const source  = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser(); analyser.fftSize = 2048
      source.connect(analyser)
      streamRef.current = stream; audioCtxRef.current = ctx; analyserRef.current = analyser
      setListenState("listening")
      rafRef.current = requestAnimationFrame(tick)
      await acquireWakeLock()
      // Kick off background collection
      backgroundMeanRef.current = null; bgCollectUntilRef.current = Date.now() + BG_COLLECT_MS
      bgCandidatesRef.current   = []; setBgCollected(false)
      await startFramer(ctx, source)
    } catch (err) {
      const msg = err instanceof DOMException && err.name === "NotAllowedError"
        ? "Microphone permission denied. Open browser site settings and allow microphone access, then reload."
        : err instanceof DOMException && err.name === "NotFoundError"
          ? "No microphone found on this device."
          : `Could not access microphone: ${(err as Error).message}`
      setErrorMsg(msg); setListenState("error")
    }
  }, [tick, startFramer, acquireWakeLock])

  const stopListening = useCallback(() => {
    if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
    stopFramer()
    analyserRef.current?.disconnect(); analyserRef.current = null
    audioCtxRef.current?.close(); audioCtxRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null
    releaseWakeLock()
    setLevel(0); setListenState("idle"); setInferenceDisplay(null)
    setDetectionCounts({}); debounceStatesRef.current = new Map()
    detectorEventsRef.current = []; groundTruthEventsRef.current = []
    inferenceMsAccRef.current = []; setMetrics({}); setAvgInferenceMs(null)
    backgroundMeanRef.current = null; bgCandidatesRef.current = []; setBgCollected(false)
    setLiveSims({})
    const idle: TeachStep = { kind: "idle" }
    teachStepRef.current = idle; setTeachStep(idle); pendingSamplesRef.current = []; setSoundName("")
  }, [stopFramer, releaseWakeLock])

  useEffect(() => () => stopListening(), [stopListening])

  // Teach flow handlers
  const startTeach = useCallback(() => { setSoundName(""); const next: TeachStep = { kind: "naming" }; teachStepRef.current = next; setTeachStep(next) }, [])
  const cancelTeach = useCallback(() => { pendingSamplesRef.current = []; const next: TeachStep = { kind: "idle" }; teachStepRef.current = next; setTeachStep(next); setSoundName("") }, [])

  const startRecordingSample = useCallback(() => {
    setTeachStep((prev) => {
      let name: string
      if (prev.kind === "naming") name = soundName.trim()
      else if (prev.kind === "recording") name = prev.name
      else return prev
      if (!name) return prev
      const samplesCollected = prev.kind === "recording" ? prev.samplesCollected : 0
      const next: TeachStep = { kind: "countdown", name, samplesCollected, endMs: Date.now() + COUNTDOWN_MS, candidates: [] }
      teachStepRef.current = next; return next
    })
  }, [soundName])

  const resetTeach = useCallback(() => { pendingSamplesRef.current = []; const next: TeachStep = { kind: "idle" }; teachStepRef.current = next; setTeachStep(next); setSoundName("") }, [])
  const deleteSound = useCallback((id: string) => {
    setTaughtSounds((prev) => {
      const updated = prev.filter((s) => s.id !== id)
      saveSounds(updated); return updated
    })
  }, [])

  const updateThreshold = useCallback((id: string, threshold: number) => {
    setTaughtSounds((prev) => {
      const updated = prev.map((s) => s.id === id ? { ...s, threshold } : s)
      saveSounds(updated); return updated
    })
  }, [])

  const relearnBackground = useCallback(() => {
    backgroundMeanRef.current = null; bgCandidatesRef.current = []; setBgCollected(false)
    bgCollectUntilRef.current = Date.now() + BG_COLLECT_MS
  }, [])

  const levelPct  = Math.round(level * 100)
  const isListening = listenState === "listening"
  const canTeach    = isListening && taughtSounds.length < MAX_SOUNDS

  return (
    <div className="min-h-screen bg-gray-950 text-white p-6">
      <h1 className="text-2xl font-bold mb-6">Betaal Feasibility Spike</h1>

      {/* YAMNet load progress */}
      {loadState === "loading" && (
        <div className="mb-6 max-w-sm">
          <p className="text-sm text-gray-400 mb-1">Loading YAMNet� {loadProgress !== null ? `${loadProgress}%` : ""}</p>
          <div className="w-full h-2 bg-gray-800 rounded overflow-hidden">
            {loadProgress !== null
              ? <div className="h-full bg-indigo-500 transition-all duration-200" style={{ width: `${loadProgress}%` }} />
              : <div className="h-full w-1/3 bg-indigo-500 animate-pulse" />}
          </div>
        </div>
      )}

      {loadState === "error" && modelError && (
        <div role="alert" className="mb-6 p-4 bg-red-900/60 border border-red-500 rounded text-sm text-red-200">
          <span className="font-semibold">Model load error: </span>{modelError}
        </div>
      )}

      {loadState === "ready" && (
        <p className="mb-6 text-sm text-green-400">
          ? YAMNet ready{activeBackend ? <span className="ml-2 text-xs text-gray-400 font-mono">� {activeBackend}</span> : null}
        </p>
      )}

      {/* Controls */}
      <div className="flex gap-3 mb-6 flex-wrap">
        {listenState !== "listening" ? (
          <button onClick={startListening} disabled={loadState !== "ready"}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed rounded font-medium transition-colors">
            {loadState === "loading" ? "Loading model�" : "Start listening"}
          </button>
        ) : (
          <button onClick={stopListening} className="px-4 py-2 bg-red-600 hover:bg-red-500 rounded font-medium transition-colors">
            Stop listening
          </button>
        )}
        {isListening && teachStep.kind === "idle" && (
          <button onClick={startTeach} disabled={!canTeach}
            title={!canTeach ? `Maximum ${MAX_SOUNDS} taught sounds reached` : undefined}
            className="px-4 py-2 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed rounded font-medium transition-colors">
            Teach new sound
          </button>
        )}
        {isListening && (
          <button onClick={relearnBackground}
            className="px-4 py-2 bg-gray-700 hover:bg-gray-600 rounded font-medium text-sm transition-colors"
            title="Re-capture 5 s of background audio">
            Re-learn background
          </button>
        )}
      </div>

      {/* Background collection status */}
      {isListening && !bgCollected && (
        <p className="mb-4 text-xs text-gray-400 animate-pulse">? Learning background� ({BG_COLLECT_MS / 1000} s)</p>
      )}
      {isListening && bgCollected && (
        <p className="mb-4 text-xs text-green-500">? Background learned</p>
      )}

      {/* Inference error banner */}
      {inferError && (
        <div role="alert" className="mb-4 p-3 bg-orange-900/60 border border-orange-500 rounded text-sm text-orange-200">
          <span className="font-semibold">Inference error: </span>{inferError}
        </div>
      )}

      {/* Mic error */}
      {listenState === "error" && errorMsg && (
        <div role="alert" className="mb-6 p-4 bg-red-900/60 border border-red-500 rounded text-sm text-red-200">
          <span className="font-semibold">Microphone error: </span>{errorMsg}
        </div>
      )}

      {/* Wake lock warning */}
      {wakeLockWarning && (
        <button onClick={acquireWakeLock}
          className="mb-6 w-full max-w-sm flex items-center gap-2 px-4 py-3 bg-yellow-600/80 hover:bg-yellow-500/80 border border-yellow-400 rounded text-sm font-medium text-yellow-100 transition-colors"
          aria-live="assertive">
          ?? Screen lock released � the screen may turn off. Tap to re-acquire.
        </button>
      )}

      {/* Motion section */}
      <div className="mb-6">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wide mb-3">Motion sensor</h2>
        <div className="flex gap-3 mb-3 flex-wrap">
          {motionState !== "active"
            ? <button onClick={startMotion} className="px-4 py-2 bg-violet-600 hover:bg-violet-500 rounded font-medium transition-colors">Start motion</button>
            : <button onClick={stopMotion}  className="px-4 py-2 bg-red-600 hover:bg-red-500 rounded font-medium transition-colors">Stop motion</button>}
        </div>
        {motionState === "unsupported" && <p className="text-sm text-yellow-400">? devicemotion is not supported in this browser.</p>}
        {motionState === "denied"      && <p className="text-sm text-red-400">? Motion permission denied. Grant permission in iOS Settings and reload.</p>}
        {motionState === "active" && (
          <div className="space-y-4 max-w-sm">
            <p className="text-sm font-mono text-violet-300">Motion: {motionHz !== null ? <span className="font-semibold">{motionHz.toFixed(1)} Hz</span> : <span className="text-gray-500">measuring�</span>}</p>
            <p className="text-sm font-mono text-violet-300">RMS: {liveRms !== null ? <span className="font-semibold">{liveRms.toFixed(4)}</span> : <span className="text-gray-500">waiting�</span>}</p>
            <div className="p-3 bg-gray-800 rounded border border-violet-800">
              <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Calibration</p>
              {calibration.onThreshold !== null && calibration.offThreshold !== null
                ? <p className="text-xs font-mono text-green-400 mb-2">? Calibrated � idle: {calibration.idle.meanRms?.toFixed(4)} � running: {calibration.running.meanRms?.toFixed(4)} � on={calibration.onThreshold.toFixed(4)} � off&lt;{calibration.offThreshold.toFixed(4)}</p>
                : <p className="text-xs text-gray-500 mb-2">Not calibrated yet</p>}
              <div className="flex gap-2 flex-wrap">
                <button onClick={startCalibrateIdle} disabled={calibration.idle.phase === "recording"}
                  className="px-3 py-1.5 bg-gray-600 hover:bg-gray-500 disabled:opacity-40 disabled:cursor-not-allowed rounded text-xs font-medium transition-colors">
                  {calibration.idle.phase === "recording" ? `Recording idle� ${Math.min(Math.round((calibration.idle.rmsValues.length / (CALIB_DURATION_MS / RMS_INTERVAL_MS)) * 100), 100)}%`
                    : calibration.idle.phase === "done" ? `? Idle done (${calibration.idle.meanRms?.toFixed(4)})` : "Calibrate idle (10 s)"}
                </button>
                <button onClick={startCalibrateRunning} disabled={calibration.running.phase === "recording"}
                  className="px-3 py-1.5 bg-gray-600 hover:bg-gray-500 disabled:opacity-40 disabled:cursor-not-allowed rounded text-xs font-medium transition-colors">
                  {calibration.running.phase === "recording" ? `Recording running� ${Math.min(Math.round((calibration.running.rmsValues.length / (CALIB_DURATION_MS / RMS_INTERVAL_MS)) * 100), 100)}%`
                    : calibration.running.phase === "done" ? `? Running done (${calibration.running.meanRms?.toFixed(4)})` : "Calibrate running (10 s)"}
                </button>
              </div>
            </div>
            {calibration.onThreshold !== null && (
              <div className="p-3 bg-gray-800 rounded border border-violet-800">
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">Machine state</p>
                <div className="flex items-center gap-3">
                  <span className={`inline-block w-3 h-3 rounded-full ${hysteresisDisplay.motionState === "RUNNING" ? "bg-green-400" : "bg-gray-500"}`} />
                  <span className={`text-lg font-bold font-mono ${hysteresisDisplay.motionState === "RUNNING" ? "text-green-400" : "text-gray-400"}`}>{hysteresisDisplay.motionState}</span>
                </div>
                <TimeInState motionState={hysteresisDisplay.motionState} transitionAt={hysteresisDisplay.transitionAt} />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Teach flow panel */}
      {isListening && teachStep.kind !== "idle" && (
        <div className="mb-6 max-w-sm p-4 bg-gray-800 rounded border border-emerald-700">
          <h2 className="text-sm font-semibold text-emerald-400 uppercase tracking-wide mb-3">Teach a sound</h2>
          {teachStep.kind === "naming" && (
            <div className="space-y-3">
              <label className="block text-sm text-gray-300">Sound name
                <input type="text" value={soundName} onChange={(e) => setSoundName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && soundName.trim()) startRecordingSample() }}
                  placeholder="e.g. kettle whistle"
                  className="mt-1 block w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded text-white placeholder-gray-500 focus:outline-none focus:border-emerald-500" autoFocus />
              </label>
              <div className="flex gap-2">
                <button onClick={startRecordingSample} disabled={!soundName.trim()}
                  className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed rounded text-sm font-medium transition-colors">Record sample</button>
                <button onClick={cancelTeach} className="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 rounded text-sm font-medium transition-colors">Cancel</button>
              </div>
            </div>
          )}
          {teachStep.kind === "recording" && (
            <div className="space-y-3">
              <p className="text-sm text-gray-300">Sound: <span className="font-semibold text-white">{teachStep.name}</span></p>
              <p className="text-sm text-gray-400">Sample {teachStep.samplesCollected}/3 recorded. Make the sound, then press the button.</p>
              <div className="flex gap-2">
                <button onClick={startRecordingSample} className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 rounded text-sm font-medium transition-colors">
                  Record sample {teachStep.samplesCollected + 1}/3
                </button>
                <button onClick={cancelTeach} className="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 rounded text-sm font-medium transition-colors">Cancel</button>
              </div>
            </div>
          )}
          {teachStep.kind === "countdown" && (
            <div className="space-y-3">
              <p className="text-sm text-gray-300">Sound: <span className="font-semibold text-white">{teachStep.name}</span></p>
              <p className="text-sm text-emerald-400 font-semibold animate-pulse">
                ? Recording� {Math.max(0, Math.ceil((teachStep.endMs - Date.now()) / 1000))} s
              </p>
              <p className="text-xs text-gray-500">Make the sound now! Best-energy frame will be kept.</p>
            </div>
          )}
          {teachStep.kind === "done" && (
            <div className="space-y-3">
              <p className="text-sm text-green-400 font-medium">? Sample 3/3 � Done! Prototype saved.</p>
              <button onClick={resetTeach} className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 rounded text-sm font-medium transition-colors">Teach another</button>
            </div>
          )}
        </div>
      )}

      {/* Taught sounds list */}
      {taughtSounds.length > 0 && (
        <div className="mb-6 max-w-sm">
          <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wide mb-2">Taught sounds ({taughtSounds.length}/{MAX_SOUNDS})</h2>
          <ul className="space-y-3">
            {taughtSounds.map((s) => {
              const met = metrics[s.id]
              const sim = liveSims[s.id]
              const simPct = sim !== undefined ? Math.round(Math.max(0, sim) * 100) : null
              return (
                <li key={s.id} className="flex flex-col gap-1.5 px-3 py-2 bg-gray-800 rounded">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-white font-medium">{s.name}</span>
                    <button onClick={() => deleteSound(s.id)} className="text-xs text-red-400 hover:text-red-300 transition-colors ml-3" title="Delete">?</button>
                  </div>
                  {/* Threshold slider */}
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-gray-400 shrink-0">Threshold</label>
                    <input type="range" min={0.5} max={0.95} step={0.01} value={s.threshold}
                      onChange={(e) => updateThreshold(s.id, parseFloat(e.target.value))}
                      className="flex-1 h-1 accent-indigo-500" />
                    <span className="text-xs font-mono text-gray-400 w-10 text-right">{s.threshold.toFixed(2)}</span>
                  </div>
                  {/* Live similarity bar */}
                  {simPct !== null && (
                    <div>
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="text-xs text-gray-400">Similarity</span>
                        <span className="text-xs font-mono text-indigo-300">{simPct}%</span>
                      </div>
                      <div className="w-full h-1.5 bg-gray-700 rounded overflow-hidden">
                        <div className={`h-full transition-all duration-200 ${simPct / 100 >= s.threshold ? "bg-emerald-500" : "bg-indigo-500"}`} style={{ width: `${simPct}%` }} />
                      </div>
                    </div>
                  )}
                  {/* Detection count */}
                  {detectionCounts[s.id] !== undefined && (
                    <span className="text-xs font-mono text-emerald-400">{detectionCounts[s.id]} detection{detectionCounts[s.id] === 1 ? "" : "s"}</span>
                  )}
                  {met && <p className="text-xs font-mono text-gray-300">TP={met.TP} FP={met.FP} FN={met.FN}</p>}
                  {isListening && (
                    <button onClick={() => iHeardIt(s.id)} className="self-start px-2 py-1 bg-amber-600 hover:bg-amber-500 rounded text-xs font-medium transition-colors">I heard it</button>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {/* Level meter + frame counter */}
      {isListening && (
        <div className="max-w-sm">
          <p className="text-sm text-gray-400 mb-1">Level � {levelPct}%</p>
          <div className="w-full h-5 bg-gray-800 rounded overflow-hidden">
            <div className="h-full bg-indigo-500 transition-none" style={{ width: `${levelPct}%` }} />
          </div>
          <p className="mt-4 text-sm text-gray-300">
            Frames captured: <span className="font-mono font-semibold text-indigo-400">{frameCount}</span>
            <span className="text-xs text-gray-500 ml-2">(15 600 samples @ 16 kHz, hop 0.5 s)</span>
          </p>
          {inferenceDisplay && (
            <div className="mt-4 p-3 bg-gray-800 rounded">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide">Top classes</span>
                <span className="text-xs font-mono text-gray-500">
                  {inferenceDisplay.inferenceMs.toFixed(0)} ms
                  {avgInferenceMs !== null && <span className="ml-2 text-gray-400">(avg {avgInferenceMs.toFixed(0)} ms)</span>}
                </span>
              </div>
              <ul className="space-y-2">
                {inferenceDisplay.topClasses.map((cls, rank) => {
                  const pct = Math.round(cls.score * 100)
                  return (
                    <li key={rank} className="flex items-center gap-2">
                      <span className="w-4 text-xs text-gray-500 text-right shrink-0">{rank + 1}.</span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between mb-0.5">
                          <span className="text-sm text-gray-200 truncate">{cls.label}</span>
                          <span className="text-xs font-mono text-indigo-400 ml-2 shrink-0">{pct}%</span>
                        </div>
                        <div className="w-full h-1.5 bg-gray-700 rounded overflow-hidden">
                          <div className="h-full bg-indigo-500 transition-all duration-200" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          <p className="mt-4 text-xs text-gray-500">Audio is processed on-device only � no samples are stored or sent anywhere.</p>
          <button onClick={exportResults} className="mt-4 px-4 py-2 bg-sky-700 hover:bg-sky-600 rounded font-medium text-sm transition-colors">Export results</button>
        </div>
      )}
    </div>
  )
}