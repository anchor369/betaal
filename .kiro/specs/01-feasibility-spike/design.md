# Design: Feasibility Spike

## Overview
A single page at `/spike` in `apps/web`. Detection math lives in `packages/core/detect` as pure functions so it is unit- and property-tested and reused by the real app.

## Architecture
```
Mic --? AudioContext({ sampleRate: 16000 })
         ¦
         +--? AudioWorklet (pcm-capture-processor)
         ¦         ¦
         ¦    GainNode(gain=0) --? destination   ? keeps Chrome worklet running
         ¦         ¦
         ¦    synchronous stateful linear resampler
         ¦    (only when ctx.sampleRate ? 16000; carries fracOffset between chunks)
         ¦         ¦
         ¦    15600-sample frames @ 16 kHz  (hop 8000 = 0.5 s)
         ¦         ¦
         ¦    YAMNet (tfjs, tf.tensor1d input, outputs by name)
         ¦    WebGL backend ? CPU fallback; active backend shown in UI
         ¦         ¦
         ¦    embedding (1024-d) + scores (521)
         ¦         ¦
         ¦    packages/core/detect/background.ts
         ¦    shouldFire(embedding, proto, threshold, background, margin=0.05)
         ¦         ¦
         ¦    packages/core/detect/debounce.ts (2-frame, 1 s release)
         ¦         ?
         ¦    sound_detected events + counts
         ¦
         +--? AnalyserNode --? level meter (RAF loop)

devicemotion --? packages/core/detect/rms.ts (2 s window) --? hysteresis.ts --? RUNNING / IDLE
```

## Key modules (packages/core/detect)
| Module | Signature | Notes |
|---|---|---|
| `cosine.ts` | `cosine(a: Float32Array, b: Float32Array): number` | returns [-1, 1] |
| `prototypes.ts` | `makePrototype(samples: Float32Array[]): {mean, threshold}` | threshold rule from Req 2.3 |
| `debounce.ts` | `step(state, sim, threshold, now) -> {state, fired}` | pure state machine; receives 1.0/0.0 from shouldFire result |
| `background.ts` | `shouldFire(embedding, proto, threshold, background, margin=0.05) -> boolean` | fires only when sim-bgSim = margin; prevents false positives from non-negative embeddings |
| `rms.ts` | `windowRms(samples: {t,x,y,z}[], windowMs): number` | gravity removed via high-pass (subtract moving mean) |
| `hysteresis.ts` | `step(state, rms, now, cfg) -> state` | on 3 s / off 5 s |

## Teach flow (updated)
After tapping "Record sample", a **3-second countdown** begins. All YAMNet frames arriving during the window are collected. When the window closes, the frame with the highest L2 energy is selected as the sample. This avoids capturing stale pre-tap audio.

## YAMNet inference (updated)
- Input tensor: `tf.tensor1d(frame)` — rank-1 shape `[-1]` matching the model signature `waveform:0`
- Outputs requested by name: `['Identity:0', 'Identity_1:0']` ? scores shape `[-1, 521]`, embeddings shape `[-1, 1024]`
- When output has >1 row, all rows are averaged via `tf.mean(tensor, 0)`
- `model.execute` wrapped in try/catch; `inferError` surfaced in UI
- Backend: WebGL preferred; on failure falls back to CPU; active backend shown as badge

## Audio resampling (updated)
`AudioContext({ sampleRate: 16000 })` is requested first. If the browser honours it, the worklet output is already 16 kHz — no resampling. If the actual `sampleRate` differs, a **synchronous stateful linear resampler** in `useAudioFramer` handles conversion between chunks by carrying a `fracOffset` state variable. No `OfflineAudioContext` per chunk.

The worklet node is connected through `GainNode(gain=0)` to `ctx.destination` so Chrome always keeps the worklet running even with no audible output.

## Background prototype (new)
On listening start, 5 s of ambient audio is automatically collected and averaged into a background mean embedding. The fire condition becomes:
```
sim(embedding, prototype) >= threshold  AND  sim(embedding, prototype) - sim(embedding, background) >= 0.05
```
A "Re-learn background" button re-triggers the 5 s collection. While background is not yet collected, the simpler threshold-only condition is used as fallback.

## Property tests (fast-check)
1. `cosine(a, a) ˜ 1` for any non-zero vector; `cosine(a, b) == cosine(b, a)`; result always in [-1, 1].
2. Prototype threshold is always within [0.5, 0.95].
3. Debounce: for ANY sequence, fired events = rising edges; never two fires without =1 s sub-threshold gap.
4. Hysteresis: for ANY RMS sequence, state never flips RUNNING?IDLE?RUNNING within less than (offHold + onHold) ms; constant input never causes flicker.
5. RMS of a constant signal is 0 after gravity removal; RMS is non-negative.
6. `shouldFire`: for ANY embedding that equals `backgroundMean`, returns false (sim diff = 0 < margin).

## Risks & mitigations
- YAMNet tensor rank mismatch ? use `tf.tensor1d(frame)`; request outputs by name `["Identity:0","Identity_1:0"]`; average rows if model returns >1.
- YAMNet embeddings are non-negative ? cosine similarity between unrelated sounds is high ? background prototype captured at listen-start; `shouldFire` gates on `sim - bgSim = 0.05`.
- AudioContext 16 kHz rejection ? check `ctx.sampleRate` after construction; fall back to synchronous stateful linear resampler in `useAudioFramer`.
- Chrome worklet starvation ? connect worklet ? GainNode(gain=0) ? destination so Chrome always runs it.
- WebGL backend unavailable ? catch `setBackend("webgl")` failure; fall back to CPU; show active backend in UI.
- YAMNet model CORS (tfhub.dev redirects to Kaggle) ? model + labels self-hosted in `public/models/yamnet/`; no external fetch at runtime; cached in IndexedDB (`indexeddb://yamnet`) after first load.
- Phone mic auto-gain/noise suppression distorts features ? request `getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}})`.
- `devicemotion` rate too low ? report measured Hz; vibration only needs a ~10 Hz envelope.