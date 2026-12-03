import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cosine,
  debounceStep,
  frameRms,
  hysteresisStep,
  initialDebounceState,
  initialHysteresisState,
  makePrototype,
  shouldFire,
  windowRms,
  type AccelSample,
  type DebounceState,
  type HysteresisConfig,
  type HysteresisState,
  matchWithNegatives,
  type Negative,
} from '@betaal/core';
import { useAudioFramer } from '../hooks/useAudioFramer';
import { useYamnet } from '../hooks/useYamnet';
import { YAMNET_LABELS } from '../hooks/yamnetLabels';

/**
 * The sensor's ears and sense of touch. Wraps the spike pipeline (spec 01/01b):
 *  - microphone → 16 kHz frames → YAMNet embedding → cosine vs taught sounds,
 *    gated by a background check and debounced → `sound` events
 *  - accelerometer → windowed RMS → hysteresis per calibrated machine → `machine_state` events
 * Raw audio never leaves this hook: only ids, confidences and timestamps come out.
 */

export interface DetectorSound {
  id: string;
  name: string;
  mean: number[];
  threshold: number;
  cooldownMs: number;
  /** Wrong-alert examples for this sound (embeddings, never audio). */
  negatives?: Negative[];
  /** Ready-made sound: YAMNet class indexes; fires on their score instead of a taught mean. */
  classes?: number[];
}

export interface DetectorMachine {
  id: string;
  name: string;
  on: number;
  off: number;
}

export type DetectorOutput =
  | { kind: 'sound'; soundId: string; confidence: number; ts: number; embedding?: Float32Array }
  | { kind: 'machine_state'; machineId: string; state: 'RUNNING' | 'IDLE'; ts: number };

export type MotionStatus = 'off' | 'on' | 'denied' | 'unsupported';
export type DetectorStatus = 'idle' | 'starting' | 'listening' | 'error';

const BG_COLLECT_MS = 5_000;
const TEACH_WINDOW_MS = 3_000;
const RMS_WINDOW_MS = 2_000;
const RMS_INTERVAL_MS = 500;
const ACCEL_BUFFER = 512;
/** On after 3 s of shaking; off after 20 s of calm, so short pauses in a wash cycle don't end the run. */
const HOLD = { onHoldMs: 3_000, offHoldMs: 20_000 };

export interface MachineLive {
  state: 'RUNNING' | 'IDLE';
  since: number;
}

export function useDetector(sounds: DetectorSound[], machines: DetectorMachine[], onEvent: (e: DetectorOutput) => void) {
  const [status, setStatus] = useState<DetectorStatus>('idle');
  const [error, setError] = useState('');
  const [bgReady, setBgReady] = useState(false);
  const [level, setLevel] = useState(0);
  const [sims, setSims] = useState<Record<string, number>>({});
  const [motion, setMotion] = useState<MotionStatus>('off');
  const [rms, setRms] = useState<number | null>(null);
  const [machineLive, setMachineLive] = useState<Record<string, MachineLive>>({});
  const [lastHeard, setLastHeard] = useState<{ id: string; at: number } | null>(null);
  /** YAMNet's top guesses for the latest frame ("what the Betaal hears now"). */
  const [hearing, setHearing] = useState<{ label: string; score: number }[]>([]);

  const { loadState, loadProgress, errorMessage: modelError, loadModel, inferEmbedding } = useYamnet();

  const soundsRef = useRef(sounds);
  const machinesRef = useRef(machines);
  const onEventRef = useRef(onEvent);
  useEffect(() => void (soundsRef.current = sounds), [sounds]);
  useEffect(() => void (machinesRef.current = machines), [machines]);
  useEffect(() => void (onEventRef.current = onEvent), [onEvent]);

  const meansRef = useRef(new Map<string, { src: number[]; arr: Float32Array }>());
  const debounceRef = useRef(new Map<string, DebounceState>());
  const bgMeanRef = useRef<Float32Array | null>(null);
  const bgUntilRef = useRef(0);
  const bgSumRef = useRef<{ sum: Float32Array | null; n: number }>({ sum: null, n: 0 });
  const captureRef = useRef<{ until: number; best: Float32Array | null; bestRms: number; resolve: (e: Float32Array | null) => void } | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);

  const accelRef = useRef<AccelSample[]>([]);
  const motionHandlerRef = useRef<((e: DeviceMotionEvent) => void) | null>(null);
  const rmsTimerRef = useRef<number | null>(null);
  const hystRef = useRef(new Map<string, HysteresisState>());
  const rmsCaptureRef = useRef<{ until: number; values: number[]; resolve: (v: number | null) => void } | null>(null);

  useEffect(() => {
    loadModel();
  }, [loadModel]);

  const meanFor = (s: DetectorSound): Float32Array => {
    // Rebuilt when the stored mean changes (a sample was added on another Betaal).
    const c = meansRef.current.get(s.id);
    if (c && c.src === s.mean) return c.arr;
    const arr = new Float32Array(s.mean);
    meansRef.current.set(s.id, { src: s.mean, arr });
    return arr;
  };

  /**
   * One frame of analysis. Runs after the (async) embedding is ready.
   * `at` is when the frame arrived, so event times are not skewed by inference time.
   */
  const analyse = useCallback((emb: Float32Array, r: number, at: number, scores?: Float32Array) => {
    const now = at;

    // Background noise model: averaged over the first seconds of listening.
    if (now < bgUntilRef.current) {
      const acc = bgSumRef.current;
      acc.sum ??= new Float32Array(emb.length);
      for (let i = 0; i < emb.length; i++) acc.sum[i]! += emb[i]!;
      acc.n++;
    } else if (bgMeanRef.current === null && bgSumRef.current.n > 0) {
      const { sum, n } = bgSumRef.current;
      bgMeanRef.current = sum!.map((v) => v / n);
      bgSumRef.current = { sum: null, n: 0 };
      setBgReady(true);
    }

    // Teaching: keep the loudest frame of the recording window.
    const cap = captureRef.current;
    if (cap) {
      if (now <= cap.until) {
        if (r > cap.bestRms) {
          cap.bestRms = r;
          cap.best = emb;
        }
      } else {
        captureRef.current = null;
        cap.resolve(cap.best);
      }
    }

    // Matching
    const next: Record<string, number> = {};
    for (const s of soundsRef.current) {
      let sim: number;
      let pass: boolean;
      if (s.classes?.length) {
        // Ready-made: YAMNet's own score for the sound's classes.
        if (!scores) continue;
        sim = Math.max(...s.classes.map((i) => scores[i] ?? 0));
        pass = sim >= s.threshold && !(s.negatives?.length && nearWrongExample(emb, s.negatives));
      } else {
        const mean = meanFor(s);
        if (mean.length !== emb.length) continue;
        sim = cosine(emb, mean);
        const bg = bgMeanRef.current;
        const base = bg ? shouldFire(emb, mean, s.threshold, bg) : sim >= s.threshold;
        pass = s.negatives?.length ? matchWithNegatives(emb, mean, s.threshold, s.negatives, base).fire : base;
      }
      next[s.id] = sim;
      const prev = debounceRef.current.get(s.id) ?? initialDebounceState(s.cooldownMs);
      const { state, fired } = debounceStep(prev, pass ? 1 : 0, 0.5, now, s.cooldownMs);
      debounceRef.current.set(s.id, state);
      if (fired && !cap) {
        setLastHeard({ id: s.id, at: Date.now() });
        onEventRef.current({ kind: 'sound', soundId: s.id, confidence: Math.round(sim * 1000) / 1000, ts: now, embedding: emb });
      }
    }
    setSims(next);
    if (scores) setHearing(topLabels(scores, 3));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // At most one inference in flight. While busy, only the newest frame waits; older
  // ones are dropped, so delay can never pile up on a slow phone.
  const busyRef = useRef(false);
  const pendingRef = useRef<{ frame: Float32Array; r: number; at: number } | null>(null);
  const perfRef = useRef({ ms: 0, dropped: 0, frames: 0 });

  const run = useCallback(
    async (frame: Float32Array, r: number, at: number) => {
      busyRef.current = true;
      let job: { frame: Float32Array; r: number; at: number } | null = { frame, r, at };
      while (job) {
        const result = await inferEmbedding(job.frame);
        if (result) {
          const p = perfRef.current;
          p.ms = p.frames === 0 ? result.inferenceMs : p.ms * 0.8 + result.inferenceMs * 0.2;
          p.frames++;
          analyse(result.embedding, job.r, job.at, result.scores);
        }
        job = pendingRef.current;
        pendingRef.current = null;
      }
      busyRef.current = false;
    },
    [inferEmbedding, analyse],
  );

  const handleFrame = useCallback(
    (frame: Float32Array) => {
      const at = Date.now();
      const r = frameRms(frame);
      setLevel(Math.min(1, r * 10));
      if (busyRef.current) {
        if (pendingRef.current) perfRef.current.dropped++;
        pendingRef.current = { frame, r, at };
        return;
      }
      void run(frame, r, at);
    },
    [run],
  );

  // Diagnostics for the settings panel: average inference time and dropped frames.
  const [perf, setPerf] = useState({ ms: 0, dropped: 0 });
  useEffect(() => {
    if (status !== 'listening') return;
    const id = window.setInterval(() => setPerf({ ms: Math.round(perfRef.current.ms), dropped: perfRef.current.dropped }), 2_000);
    return () => window.clearInterval(id);
  }, [status]);

  const framer = useAudioFramer(handleFrame);

  const startMotion = useCallback(async () => {
    if (typeof DeviceMotionEvent === 'undefined') {
      setMotion('unsupported');
      return;
    }
    type WithPerm = typeof DeviceMotionEvent & { requestPermission?: () => Promise<'granted' | 'denied'> };
    const DME = DeviceMotionEvent as WithPerm;
    if (typeof DME.requestPermission === 'function') {
      try {
        if ((await DME.requestPermission()) !== 'granted') {
          setMotion('denied');
          return;
        }
      } catch {
        setMotion('denied');
        return;
      }
    }
    accelRef.current = [];
    const handler = (e: DeviceMotionEvent) => {
      const a = e.acceleration ?? e.accelerationIncludingGravity;
      if (!a) return;
      const buf = accelRef.current;
      buf.push({ t: Date.now(), x: a.x ?? 0, y: a.y ?? 0, z: a.z ?? 0 });
      if (buf.length > ACCEL_BUFFER) accelRef.current = buf.slice(buf.length - ACCEL_BUFFER);
    };
    motionHandlerRef.current = handler;
    window.addEventListener('devicemotion', handler);
    setMotion('on');

    rmsTimerRef.current = window.setInterval(() => {
      const now = Date.now();
      const value = windowRms(accelRef.current, RMS_WINDOW_MS);
      setRms(value);
      const rc = rmsCaptureRef.current;
      if (rc) {
        if (now <= rc.until) rc.values.push(value);
        else {
          rmsCaptureRef.current = null;
          rc.resolve(rc.values.length ? rc.values.reduce((a, b) => a + b, 0) / rc.values.length : null);
        }
      }
      for (const m of machinesRef.current) {
        const cfg: HysteresisConfig = { onThreshold: m.on, offThreshold: m.off, ...HOLD };
        const prev = hystRef.current.get(m.id) ?? initialHysteresisState();
        const nextState = hysteresisStep(prev, value, now, cfg);
        hystRef.current.set(m.id, nextState);
        if (nextState.current !== prev.current) {
          setMachineLive((cur) => ({ ...cur, [m.id]: { state: nextState.current, since: now } }));
          onEventRef.current({ kind: 'machine_state', machineId: m.id, state: nextState.current, ts: now });
        }
      }
    }, RMS_INTERVAL_MS);
  }, []);

  const stopMotion = useCallback(() => {
    if (motionHandlerRef.current) window.removeEventListener('devicemotion', motionHandlerRef.current);
    motionHandlerRef.current = null;
    if (rmsTimerRef.current !== null) window.clearInterval(rmsTimerRef.current);
    rmsTimerRef.current = null;
    setMotion('off');
    setRms(null);
  }, []);

  /** Must be called from a tap (browsers need a gesture for the microphone). */
  const start = useCallback(async () => {
    if (status === 'listening' || status === 'starting') return;
    setError('');
    setStatus('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      const ctx = new AudioContext({ sampleRate: 16_000 });
      const source = ctx.createMediaStreamSource(stream);
      streamRef.current = stream;
      ctxRef.current = ctx;
      // Another app (a phone call, the camera, a voice assistant) can take the microphone away.
      // Say so instead of looking like it is still listening.
      stream.getAudioTracks().forEach((track) => {
        track.onended = () => {
          if (streamRef.current !== stream) return;
          stopRef.current();
          setError('mic-lost');
          setStatus('error');
        };
      });
      bgMeanRef.current = null;
      bgSumRef.current = { sum: null, n: 0 };
      bgUntilRef.current = Date.now() + BG_COLLECT_MS;
      setBgReady(false);
      debounceRef.current = new Map();
      await framer.start(ctx, source);
      setStatus('listening');
    } catch (err) {
      const e = err as DOMException;
      setError(e.name === 'NotAllowedError' ? 'mic-denied' : e.name === 'NotFoundError' ? 'no-mic' : e.message || 'mic-error');
      setStatus('error');
      return;
    }
    if (machinesRef.current.length > 0 || motion === 'off') await startMotion();
  }, [status, framer, startMotion, motion]);

  const stop = useCallback(() => {
    framer.stop();
    void ctxRef.current?.close();
    ctxRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    stopMotion();
    captureRef.current?.resolve(null);
    captureRef.current = null;
    rmsCaptureRef.current?.resolve(null);
    rmsCaptureRef.current = null;
    setLevel(0);
    setSims({});
    setStatus('idle');
  }, [framer, stopMotion]);

  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => () => stop(), []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Record one 3 s teaching window; resolves with the loudest frame's embedding. */
  const captureSample = useCallback(
    () =>
      new Promise<Float32Array | null>((resolve) => {
        captureRef.current?.resolve(null);
        captureRef.current = { until: Date.now() + TEACH_WINDOW_MS, best: null, bestRms: -1, resolve };
      }),
    [],
  );

  /** Average vibration level over `ms` (used for machine calibration). */
  const captureVibration = useCallback(
    (ms = 10_000) =>
      new Promise<number | null>((resolve) => {
        rmsCaptureRef.current?.resolve(null);
        rmsCaptureRef.current = { until: Date.now() + ms, values: [], resolve };
      }),
    [],
  );

  const relearnBackground = useCallback(() => {
    bgMeanRef.current = null;
    bgSumRef.current = { sum: null, n: 0 };
    bgUntilRef.current = Date.now() + BG_COLLECT_MS;
    setBgReady(false);
  }, []);

  /** Forget a machine's hysteresis (after it is deleted or recalibrated). */
  const resetMachine = useCallback((id: string) => {
    hystRef.current.delete(id);
    setMachineLive((cur) => {
      const { [id]: _drop, ...rest } = cur;
      return rest;
    });
  }, []);

  return {
    status,
    error,
    modelState: loadState,
    modelProgress: loadProgress,
    modelError,
    bgReady,
    level,
    sims,
    motion,
    rms,
    machineLive,
    lastHeard,
    hearing,
    perf,
    start,
    stop,
    startMotion,
    captureSample,
    captureVibration,
    relearnBackground,
    resetMachine,
  };
}

/** The `n` highest-scoring YAMNet classes (score > 0.05), for "hearing now". */
function topLabels(scores: Float32Array, n: number): { label: string; score: number }[] {
  const out: { label: string; score: number }[] = [];
  const idx = Array.from(scores.keys()).sort((a, b) => scores[b]! - scores[a]!).slice(0, n);
  for (const i of idx) if (scores[i]! > 0.05) out.push({ label: YAMNET_LABELS[i] ?? '?', score: scores[i]! });
  return out;
}

/**
 * Ready-made sounds have no taught mean, so spec 08's "closer to a wrong example than to the
 * mean" test can't apply. Instead a frame is skipped when it is almost the same sound as one
 * a person marked wrong (cosine >= READY_WRONG_COSINE).
 */
export const READY_WRONG_COSINE = 0.9;
function nearWrongExample(emb: Float32Array, negatives: Negative[]): boolean {
  if (!emb.some((v) => v !== 0)) return false;
  for (const n of negatives) {
    if (n.embedding.length !== emb.length) continue;
    const c = cosine(emb, n.embedding);
    if (Number.isFinite(c) && c >= READY_WRONG_COSINE) return true;
  }
  return false;
}

/** Build a taught sound from 3 sample embeddings (spec 01 teach-once). */
export function prototypeFrom(samples: Float32Array[]): { mean: number[]; threshold: number } {
  const p = makePrototype(samples);
  return { mean: Array.from(p.mean, (v) => Math.round(v * 1e5) / 1e5), threshold: Math.round(p.threshold * 1000) / 1000 };
}

/** ON/OFF thresholds from calm and running vibration levels; null if the two are too close to tell apart. */
export function thresholdsFrom(idle: number, running: number): { on: number; off: number } | null {
  if (!(running > idle * 1.3 && running - idle > 0.01)) return null;
  const mid = (idle + running) / 2;
  const gap = (running - idle) * 0.1;
  return { on: mid + gap, off: mid - gap };
}
