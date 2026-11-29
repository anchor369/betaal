# Design: Feasibility Spike

## Overview
A single page at `/spike` in `apps/web`. Detection math lives in `packages/core/detect` as pure functions so it is unit- and property-tested and reused by the real app.

## Architecture
```
Mic ──► AudioWorklet/ScriptProcessor ──► 16 kHz mono resampler ──► 0.975 s frames (hop 0.5 s)
                                                                    │
                                                         YAMNet (tfjs, WebGL backend)
                                                                    │
                                              embedding (1024-d) + top classes
                                                                    │
                       packages/core/detect/prototypes.ts  (cosine, mean, threshold)
                                                                    │
                       packages/core/detect/debounce.ts    (2-frame confirm, 1 s release)
                                                                    ▼
                                                     sound_detected events + counts

devicemotion ──► packages/core/detect/rms.ts (2 s window) ──► hysteresis.ts ──► RUNNING / IDLE
```

## Key modules (packages/core/detect)
| Module | Signature | Notes |
|---|---|---|
| `cosine.ts` | `cosine(a: Float32Array, b: Float32Array): number` | returns [-1, 1] |
| `prototypes.ts` | `makePrototype(samples: Float32Array[]): {mean, threshold}` | threshold rule from Req 2.3 |
| `debounce.ts` | `step(state, sim, threshold, now) -> {state, fired}` | pure state machine |
| `rms.ts` | `windowRms(samples: {t, x, y, z}[], windowMs): number` | gravity removed via high-pass (subtract moving mean) |
| `hysteresis.ts` | `step(state, rms, now, cfg) -> state` | on 3 s / off 5 s |

## Property tests (fast-check) to write
1. `cosine(a, a) ≈ 1` for any non-zero vector; `cosine(a, b) == cosine(b, a)`; result always in [-1, 1].
2. Prototype threshold is always within [0.5, 0.95].
3. Debounce: for ANY sequence of similarity values, the number of `fired` events ≤ number of rising edges above threshold; never two fires without a ≥1 s sub-threshold gap.
4. Hysteresis: for ANY RMS sequence, state never flips RUNNING→IDLE→RUNNING within less than (offHold + onHold) ms; constant input never causes flicker.
5. RMS of a constant signal is 0 after gravity removal; RMS is non-negative.

## Risks & mitigations
- YAMNet load time/size on phone → cache model in Cache Storage; show load progress.
- Phone mic auto-gain/noise suppression distorts features → request `getUserMedia({audio: {echoCancellation:false, noiseSuppression:false, autoGainControl:false}})`.
- `devicemotion` rate too low → report measured Hz; vibration only needs a ~10 Hz envelope.
