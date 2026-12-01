# Design: 01b Spike bugfixes

## Data model change (localStorage `betaal.sounds.v2`)
```ts
interface TaughtSound {
  id: string            // crypto.randomUUID()
  name: string
  samples: number[][]   // 1024-d embeddings (max 10 kept, newest first)
  mean: number[]        // prototype
  threshold: number
  cooldownMs: number    // default 3000
  createdAt: number
}
```
Migration: read `betaal.sounds.v1` (old `{label, mean, threshold}`), group by label, assign ids, `samples = [mean]`, write v2, keep v1 untouched.

## Core (pure, in packages/core/detect)
| Module | Change |
|---|---|
| `prototypes.ts` | `makePrototype(samples)` returns `{mean, meanSelfSim}` (mean cosine of samples to mean). New `defaultThreshold(meanSelfSim, bgSim?)` = clamp(((meanSelfSim + (bgSim ?? 0.3)) / 2), 0.70, 0.90). |
| `debounce.ts` | Add `cooldownMs` to state input: fire requires not suppressed AND `now - lastFiredAt ≥ cooldownMs`. Keep 2-consecutive rule. Return a `reason` enum: `'fired' | 'below' | 'margin' | 'cooldown' | 'confirming'`. |
| `background.ts` | Add `evaluate(embedding, proto, threshold, bg, margin)` → `{simProto, simBg, pass, reason}` (keeps `shouldFire` as a thin wrapper). |
| `resample.ts` (new, pure) | `resampleLinear(chunk, ratio, frac) → {out, frac}` moved out of the hook so it can be property-tested. |
| `audio.ts` (new, pure) | `frameRms(frame: Float32Array): number`. |

## Property tests to add
1. **Resampler chunk-invariance:** for any signal and any random split into chunks, concatenated chunked output equals one-shot output (|Δ| < 1e-6) and lengths match.
2. **Cooldown:** for any similarity/time sequence, two `fired` events for the same sound are always ≥ cooldownMs apart.
3. **Independence:** with two sounds that have the same name but different ids, firing of one never changes the other's debounce state.
4. **defaultThreshold** always in [0.70, 0.90] and monotonic in meanSelfSim.
5. `frameRms(c * x) = |c| * frameRms(x)` and `frameRms ≥ 0`.

## UI (SpikePage)
- Sound card: name (inline rename), Delete (confirm), threshold slider, cooldown slider, live similarity bar, debug line + reason chip, TP/FP/FN, "I heard it".
- Teach modal: if name exists → radio "Add samples to existing" / "New sound".
- Background panel: learned-at time, Re-learn button, contamination warning.

## Docs
- `docs/bugs-found.md`: table of every bug found in spikes 01 and 01b (symptom → root cause → fix → how caught: code review / field test / property test).
