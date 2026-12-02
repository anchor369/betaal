# Design brief: Betaal learns from wrong alerts (input for spec 08)

Status: agreed 2026-12-03. Kiro turns this into `.kiro/specs/08-feedback-learning/` and builds the **pure core** in `packages/core/src/detect/negatives.ts` (+ tests). Claude wires the UI and storage.

## Behaviour
- A user marks an alert or a "heard" event as **wrong** ("Not the cooker") or **missed** ("It missed one").
- **Wrong:** the embedding of the detection that fired becomes a **negative example** for that sound (an embedding vector, never audio). Every Betaal then rejects a frame that is closer to one of the sound's negatives than to the sound itself, with a margin. The sound's threshold also rises one bounded step.
- **Missed:** no automatic change; the UI suggests "Hears more" or "Add more samples".

## Pure functions to build
```ts
export interface Negative { embedding: Float32Array; addedAt: number }

/** Final match decision for one sound. `base` is the existing decision (threshold + background check). */
export function matchWithNegatives(
  emb: Float32Array, mean: Float32Array, threshold: number,
  negatives: Negative[], base: boolean, margin?: number /* default 0.02 */,
): { fire: boolean; reason: 'base' | 'negative' | 'ok'; nearestNegative: number | null }

/** Threshold after a false alarm: +step, never above max. */
export function raiseThreshold(threshold: number, step?: number /* 0.02 */, max?: number /* 0.95 */): number

/** Keep at most `max` negatives per sound (default 20): drop the oldest; drop near-duplicates (cosine ≥ 0.98 to a kept one). */
export function addNegative(list: Negative[], next: Negative, max?: number): Negative[]
```

## Properties (fast-check; wrap every fc.float bound in Math.fround)
1. **Never adds alerts:** if `base` is false, `fire` is false.
2. **No negatives = no change:** with an empty list, `fire === base`.
3. **A negative identical to the frame blocks it** (when it is at least as close as the sound mean minus the margin).
4. **Far negatives never block:** a negative orthogonal to the frame never changes a firing decision.
5. **raiseThreshold** is monotonic, bounded by `max`, and idempotent at `max`.
6. **addNegative** never exceeds `max`, never keeps two near-duplicates, and always contains `next` unless `next` is a near-duplicate of a kept one.
7. Arbitrary input (NaN, empty, mismatched lengths) never throws; mismatched lengths are ignored.

## Out of scope
Retraining YAMNet; server-side learning; storing any audio.
