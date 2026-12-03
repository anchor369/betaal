# Design Document: 08 Feedback learning

## Overview

A household member marks an alert or a "heard" event as **wrong** ("Not the cooker") or **missed** ("It missed one"). A Wrong mark turns the embedding of the detection that fired into a **Negative** for that sound (an embedding vector, never audio), raises the sound's threshold one bounded step, and from then on every Betaal rejects frames that are closer to one of the sound's Negatives than to the sound mean, with a margin. A Missed mark changes nothing automatically; the UI suggests "Hears more" or "Add more samples". Source brief: `docs/design/feedback-learning.md`.

### Scope

This design builds ONLY the pure core: three functions and their constants in a new file `packages/core/src/detect/negatives.ts`, verified by `packages/core/src/detect/negatives.test.ts`, with one re-export line added to the existing `packages/core/src/detect/index.ts`. `packages/core/src/index.ts` already contains `export * from './detect/index'`, so that file does not change.

Requirements 1, 2, 3 and 4 are in scope (pure core). Requirements 5, 6 and 7 (marking UI, every-Betaal wiring, privacy/storage) are implemented in `apps/web` by Claude and are **not** in this spec's tasks; they are described here only as the context the core serves.

Nothing in `apps/web` or `supabase/` is touched by this spec. `apps/web/src/sensor/negatives.ts` is a stand-in with the same public API that Claude will replace with an import from `@betaal/core`, then delete. Storage already exists in `supabase/migrations/005_home_v2.sql` (tables `feedback` and `sound_negatives`).

Key decisions:
- **One match function, three outcomes.** `matchWithNegatives` wraps the existing base decision (`shouldFire`/`evaluate` from spec 01/06). It never turns a non-firing frame into a firing one; it can only suppress a firing frame when a Negative is at least as close as the sound mean minus a margin.
- **Similarity is plain cosine** on YAMNet embeddings, reusing `detect/cosine.ts`. A private `similar(a, b)` helper returns `cosine(a, b)` only when the lengths match, neither vector has zero magnitude, and the result is finite, else `null` ("not comparable"). This keeps every caller length-, zero-vector- and NaN-safe in one place.
- **The threshold ramp is a clamped step.** `raiseThreshold` adds `|step|` and caps at `max`; a threshold already above the cap is pulled down to the cap. The function never reads a clock or rounds; the caller (apps/web) rounds the stored value.
- **The Negative list is a bounded, de-duplicated set.** `addNegative` cleans the stored list of near-duplicates, keeps the newest corrections, caps the length, and always keeps `next` unless it duplicates a kept Negative. This fixes three stand-in behaviours (see Known limits).
- **Defensive against JSON data.** Negatives come from storage and may be malformed after a schema change. Every function skips items that are not well-formed Negatives and never throws.

Research: none needed beyond the existing code. `cosine` and the detect module conventions already exist; fast-check 4 and Vitest are already configured in `packages/core`.

### Export collision check

A workspace search of `packages/core/src` for `matchWithNegatives`, `raiseThreshold`, `addNegative`, `NEGATIVE_MARGIN`, `THRESHOLD_STEP`, `THRESHOLD_MAX`, `MAX_NEGATIVES`, `NEAR_DUPLICATE_COSINE`, `Negative` and `NegativeMatch` found no existing definitions or exports of these names (the only matches are the stand-in in `apps/web`, prose containing the word "negative", and unrelated `non-negative` comments). Adding them to `detect/index.ts`, which flows into the root `export *`, introduces no name collision.

## Architecture

```mermaid
flowchart LR
  F[frame embedding emb] --> B[base decision: shouldFire of spec 01/06]
  M[sound mean] --> MW
  N[(sound negatives: Negative list)] --> MW
  B -- base: boolean --> MW[matchWithNegatives]
  MW -- fire / reason / nearestNegative --> R[alert pipeline]
  W[Wrong mark in apps/web] -- detection embedding --> AN[addNegative]
  AN -- bounded, de-duplicated list --> N
  W -- old threshold --> RT[raiseThreshold]
  RT -- threshold + step, capped --> T[(sound.threshold)]
```

The three functions are independent pure functions. `matchWithNegatives` runs **per frame** on each listening Betaal, after the base decision. `addNegative` and `raiseThreshold` run **once per Wrong mark**, in apps/web, when a user corrects an alert. The Negative list and the threshold are stored per sound for the whole home.

### Module layout

```
packages/core/src/detect/
  negatives.ts        // Negative, NegativeMatch, the constants, matchWithNegatives, raiseThreshold, addNegative, private similar()
  negatives.test.ts   // vitest + fast-check: properties P1..P8 and unit/edge examples
  index.ts            // one added re-export line (existing file, existing style)
  cosine.ts           // reused, unchanged
```

`detect/index.ts` gains one line, in its existing named-export style:

```ts
export { matchWithNegatives, raiseThreshold, addNegative, NEGATIVE_MARGIN, THRESHOLD_STEP, THRESHOLD_MAX, MAX_NEGATIVES, NEAR_DUPLICATE_COSINE, type Negative, type NegativeMatch } from "./negatives"
```

No browser APIs, no `Date.now`, no randomness, no I/O. Strict TypeScript, no `any`, named exports. The only import is `{ cosine } from "./cosine"`.

## Components and Interfaces

### negatives.ts

```ts
import { cosine } from "./cosine"

export const NEGATIVE_MARGIN = 0.02
export const THRESHOLD_STEP = 0.02
export const THRESHOLD_MAX = 0.95
export const MAX_NEGATIVES = 20
export const NEAR_DUPLICATE_COSINE = 0.98

export interface Negative {
  embedding: Float32Array
  addedAt: number // UTC milliseconds
}

export interface NegativeMatch {
  fire: boolean
  reason: "base" | "negative" | "ok"
  nearestNegative: number | null
}

export function matchWithNegatives(
  emb: Float32Array,
  mean: Float32Array,
  threshold: number,
  negatives: Negative[],
  base: boolean,
  margin?: number,
): NegativeMatch

export function raiseThreshold(threshold: number, step?: number, max?: number): number

export function addNegative(list: Negative[], next: Negative, max?: number): Negative[]
```

#### `cosine` and the private `similar` helper

`cosine(a, b)` (from `detect/cosine.ts`, reused unchanged) iterates `a.length` only, returns `0` when either vector has zero magnitude, and clamps the result to `[-1, 1]`. That `0` is finite, so a finite-result check alone would treat a zero vector as comparable (similarity 0); `similar` must therefore check magnitude itself. `cosine` does **not** check that `a.length === b.length`, so callers must compare lengths themselves (a shorter `b` reads `undefined` → `NaN`). When an input contains `NaN`, `Math.max`/`Math.min` propagate it, so the result is `NaN`. A non-finite result therefore means "not comparable".

A private helper centralises all three guards:

```ts
function isZeroVector(v: Float32Array): boolean {
  for (let i = 0; i < v.length; i++) if (v[i] !== 0) return false
  return true
}

function similar(a: Float32Array, b: Float32Array): number | null {
  if (a.length !== b.length) return null
  if (isZeroVector(a) || isZeroVector(b)) return null
  const c = cosine(a, b)
  return Number.isFinite(c) ? c : null
}
```

`similar` returns `null` (not comparable) when the lengths differ, OR either vector has zero magnitude (every element is 0), OR the cosine result is not finite; otherwise it returns `cosine(a, b)`, a finite value in `[-1, 1]`. Zero magnitude is detected by a single pass that looks for some element with `v !== 0`; if none exists the vector is zero (an empty vector also counts as zero). `NaN` counts as non-zero here (`NaN !== 0` is true), so a vector containing `NaN` passes the magnitude check and is caught by the finite check on the result. All three public functions use `similar`, so length mismatch, zero vectors and `NaN` are handled identically everywhere.

A private type guard keeps the functions defensive against JSON-sourced data:

```ts
function isNegative(x: unknown): x is Negative {
  return (
    typeof x === "object" && x !== null &&
    (x as Negative).embedding instanceof Float32Array &&
    typeof (x as Negative).addedAt === "number"
  )
}
```

#### `matchWithNegatives` (Requirement 1)

Signature uses `margin = NEGATIVE_MARGIN` as a default parameter. Steps:

1. `const m = Number.isFinite(margin) ? (margin as number) : NEGATIVE_MARGIN` (criterion 1.8; the default parameter covers `undefined`, this line also covers `NaN`/`Infinity`).
2. If `!base`, return `{ fire: false, reason: "base", nearestNegative: null }` (criterion 1.1).
3. Compute `nearest`: walk `negatives`, skip any item for which `isNegative(item)` is false (JSON may contain malformed rows), compute `similar(emb, item.embedding)`, ignore `null` results, and take the maximum of the remaining values. `nearest` is `null` when no Negative is a Considered negative (criteria 1.2, 1.3). A zero-vector negative always gives `null`, so it is never considered; a zero `emb` gives `null` for every Negative, so it has no Considered negatives.
4. If `nearest === null`, return `{ fire: true, reason: "ok", nearestNegative: null }` (criterion 1.4). When `base` is true, a zero `emb` always reaches this step, so `fire === base` (criteria 1.2, 1.4).
5. `const simMean = similar(emb, mean)`. If `simMean === null` (length mismatch, zero `mean`, or non-finite), return `{ fire: true, reason: "ok", nearestNegative: nearest }` — Negatives cannot block without a comparable sound mean, so the base decision stands (criterion 1.7).
6. If `nearest >= simMean - m`, return `{ fire: false, reason: "negative", nearestNegative: nearest }` (criterion 1.5), else `{ fire: true, reason: "ok", nearestNegative: nearest }` (criterion 1.6).

`threshold` is accepted for API compatibility with the stand-in and is deliberately ignored: it is already folded into `base` (criterion 1.9). To satisfy `noUnusedParameters`, the body starts with `void threshold`, with a comment that the threshold is part of `base`.

Why the properties hold:
- **Identical Negative (P3, criterion 1.10).** A Negative equal to a non-zero `emb` has `similar === 1` (cosine of a vector with itself, non-zero magnitude). The property requires a non-zero `mean` of the same length with finite `simMean`; otherwise step 5 lets the base decision stand (criterion 1.7). With such a `mean`, `simMean <= 1` always. So `nearest = 1 >= simMean - m` for every `m >= 0`, and the frame is blocked. (With a negative margin it still blocks whenever `simMean <= 1 + m`; the property is claimed for the default `m` and every `m >= 0`.)
- **Orthogonal Negative (P4, criterion 1.11).** A Negative orthogonal to `emb` has `similar === 0`. It blocks iff `0 >= simMean - m`, i.e. `simMean <= m`; equivalently it does **not** block iff `simMean > m`. In practice `base` true implies `simMean >= threshold >= 0.5 > 0.02 = m`, so an orthogonal Negative never changes a firing decision. Hence the property's precondition `simMean > m`.
- **Zero vectors.** A zero `emb` or a zero `mean` is not comparable: `similar` returns `null` for it, so Negatives cannot block and the base decision stands. A zero `emb` has no Considered negatives and returns at step 4 with `fire === base` (criteria 1.2, 1.4); a zero `mean` makes `simMean` `null` and returns at step 5 with `fire === base` (criterion 1.7). A zero-vector negative is never considered, so it never affects `nearestNegative` or `fire`.

#### `raiseThreshold` (Requirement 2)

Signature uses `step = THRESHOLD_STEP`, `max = THRESHOLD_MAX`. Steps:

1. `const s = Number.isFinite(step) ? Math.abs(step as number) : THRESHOLD_STEP` (criterion 2.4; `|step|` so a negative step still raises).
2. `const mx = Number.isFinite(max) ? (max as number) : THRESHOLD_MAX` (criterion 2.5).
3. If `!Number.isFinite(threshold)`, return `mx` (criterion 2.3).
4. Return `Math.min(mx, threshold + s)` (criteria 2.1, 2.2).

Consequences:
- **Bounded:** the result is `<= mx` always, and `>= threshold` when `threshold <= mx` (criterion 2.6).
- **Monotonic:** for fixed `s`, `mx`, `t1 <= t2 ⇒ raiseThreshold(t1) <= raiseThreshold(t2)` (criterion 2.7), because `min(mx, t + s)` is non-decreasing in `t`.
- **Idempotent at max:** `raiseThreshold(mx, s, mx) === min(mx, mx + s) === mx`; repeated application stays `<= mx` (criterion 2.8).
- **Raises by exactly `s` below the cap:** when `threshold + s <= mx`, the result is `threshold + s`.
- **A threshold above `mx` is pulled down to `mx`** (criterion 2.2). This is intended: it enforces the cap even on bad stored data.

Agreement with the stand-in: the stand-in returns `Math.min(max, Math.max(threshold, threshold + Math.abs(step)))`. The two agree on every input where `step` and `max` are finite: for those inputs `Math.max(threshold, threshold + |step|)` equals `threshold + |step|` (since `|step| >= 0`), so both compute `min(max, threshold + |step|)`, including `threshold > max` (both give `max`), and both return `max` for a non-finite `threshold`. For a non-finite `step` or `max` they differ: the core uses the defaults (`0.02`, `0.95`) and the stand-in does not, so with a `NaN` step the stand-in returns `NaN`, and with `max = Infinity` it does not cap. The caller rounds the stored threshold (apps/web rounds to 3 decimals); core does not round.

#### `addNegative` (Requirement 3)

Signature uses `max = MAX_NEGATIVES`. Steps:

1. `const cap = Number.isFinite(max) ? Math.max(1, Math.floor(max as number)) : MAX_NEGATIVES` (criterion 3.1). The default parameter `max = MAX_NEGATIVES` covers `undefined`. `NaN`, `Infinity` and `-Infinity` give `20`; a finite `max` with `floor(max) < 1` (for example `0` or `-3`) gives `1`; otherwise the cap is `floor(max)` (for example `2.7` gives `2`).
2. Build the cleaned input: iterate `list`, keep only items for which `isNegative(item)` is true (ignore malformed JSON rows). If `isNegative(next)` is false, return the de-duplicated, capped cleaned list unchanged in order (a malformed `next` adds nothing).
3. **De-duplicate the input** in a stable order: order the cleaned items by `addedAt` ascending, ties broken by original input position (a non-finite `addedAt` sorts last). Walk this order, keeping an item only when it is **not** a near-duplicate (`similar(a.embedding, b.embedding) !== null && >= NEAR_DUPLICATE_COSINE`) of an already-kept item. Call the kept set `keptList` (criterion 3.5, with the older/earlier item kept).
4. If `next` is a near-duplicate of any item in `keptList`, return `keptList` sorted as in step 6 — do not add `next` (criterion 3.2).
5. Otherwise form `keptList + next`.
6. Sort by `addedAt` ascending with a **stable** sort; for equal `addedAt`, existing items keep their relative order and come before `next` (criterion 3.6). (Implemented by tagging each entry with its order index and sorting on `(addedAt, isNext ? 1 : 0, index)`.)
7. If the result is longer than `cap`, drop the oldest entries **other than `next`** until the length is `cap`. Because `cap >= 1` and `next` is never dropped, `next` is always kept when it was added (criteria 3.3, 3.4).
8. Return a **new array** holding the same `Negative` objects (no embedding copies); never mutate `list`, its items, or `next` (criterion 3.8).

Notes:
- **Zero-vector negatives.** Near-duplicate checks go through `similar`, which returns `null` for a zero vector, so a zero-vector embedding is never a near-duplicate of anything (criterion 3.7). Zero-vector negatives are therefore kept as ordinary items, subject to the cap.
- **Near-duplicate is not transitive.** `A ~ B` and `B ~ C` do not imply `A ~ C` (cosine thresholding is not transitive). The greedy pass still guarantees "no two near-duplicates in the result" because every kept item was compared against **every** earlier kept item, and `next` is compared against **all** kept items. So no surviving pair is a near-duplicate, even though the choice of which of a chain survives depends on order (resolved deterministically by `addedAt`, then position).
- **Cost.** `addNegative` is `O(n^2 · d)` with `n <= 21` (20 stored + `next`) and `d = 1024` (YAMNet embedding size): about 450 000 multiply-adds per call. It runs on a user feedback action, not per frame, so this is fine. `matchWithNegatives` runs per frame and costs `O(n · d) ≈ 20 000` multiply-adds per sound per frame.

Behaviour this design fixes versus the stand-in (the stand-in is **not** edited; it is replaced wholesale by Claude later):
1. The stand-in returns the **original** `list` (not de-duplicated, not capped) whenever `next` is a near-duplicate; this design returns the de-duplicated, capped list.
2. The stand-in can keep two near-duplicates that were already present in its input list; this design removes them.
3. The stand-in drops `next` when `next` is the oldest of an already-full list (its `slice` keeps the newest `max`); this design always keeps `next` when it is added.

Property P6 would fail on the stand-in for all three reasons.

## Data Models

| Name | Shape | Notes |
|---|---|---|
| `Negative` | `{ embedding: Float32Array; addedAt: number }` | `addedAt` in UTC ms. Embedding only, never audio. |
| `NegativeMatch` | `{ fire: boolean; reason: "base" \| "negative" \| "ok"; nearestNegative: number \| null }` | `nearestNegative` is `null` when no Considered negative, else a finite cosine in `[-1, 1]`. |
| Negative list | `Negative[]` per sound | Stored in `sound_negatives` (apps/web); loaded and passed to `matchWithNegatives` per frame and to `addNegative` on a Wrong mark. |
| Constants | `NEGATIVE_MARGIN = 0.02`, `THRESHOLD_STEP = 0.02`, `THRESHOLD_MAX = 0.95`, `MAX_NEGATIVES = 20`, `NEAR_DUPLICATE_COSINE = 0.98` | Exported for the app and tests. |

Persistence (`feedback`, `sound_negatives`), the Wrong/Missed UI and the per-Betaal wiring live in `apps/web` and `supabase/` and are outside this spec.

## Known limits

- **Negatives are per sound for the whole home**, not per phone (a correction on one Betaal applies on all). This is intended (Requirement 6) and Out of scope lists per-phone Negatives as excluded.
- **A bad Wrong mark can suppress real detections.** If a Negative happens to lie close to the sound mean itself, `matchWithNegatives` will block genuine frames. Removing a Negative is a UI concern (apps/web); core only adds.
- **The margin is a single global constant** (`NEGATIVE_MARGIN`), not per sound. A caller may override it per call, but there is no per-sound storage of margins in this spec.
- **Similarity is plain cosine on YAMNet embeddings**, which are non-negative, so cosine is mostly in `[0, 1]`; the `[-1, 0)` range is reachable only with crafted or corrupt data and is still handled safely.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT applies: all three functions are pure functions over generated data. The UI, storage and wiring (Requirements 5, 6, 7) are outside this spec and are not covered by properties.

### Property 1: Negatives never add alerts

For any `emb`, `mean`, `threshold`, `negatives` and `margin`, when `base` is `false`, `matchWithNegatives` returns exactly `{ fire: false, reason: "base", nearestNegative: null }`.

**Validates: Requirements 1.1**

### Property 2: No considered negatives means fire equals base

For any `emb`, `mean`, `threshold`, `base` and `margin`, when the Negative list is empty, or contains only Negatives that are not Considered negatives (mismatched length, zero-vector embedding, or cosine not finite), or `emb` is a zero vector, `matchWithNegatives` returns `fire === base`, with `reason` `"base"` when `base` is false and `"ok"` with `nearestNegative === null` when `base` is true.

**Validates: Requirements 1.2, 1.4**

### Property 3: A negative identical to a non-zero frame blocks it

For any non-zero `emb`, any non-zero `mean` with `mean.length === emb.length` and finite `simMean`, any `margin >= 0`, with `base` true, when the Negative list contains a Negative whose embedding equals `emb`, `matchWithNegatives` returns `fire: false` and `reason: "negative"` (its similarity is `1 >= simMean - margin`).

**Validates: Requirements 1.5, 1.10**

### Property 4: Far negatives never block

For any `emb`, `mean` with equal length and `simMean > margin`, and `base` true, adding a Negative orthogonal to `emb` (built by Gram-Schmidt from a random vector, verified with `|cosine| < 1e-6`) does not change the `fire` value versus the same call without that Negative.

**Validates: Requirements 1.6, 1.11**

### Property 5: raiseThreshold is bounded, monotonic and idempotent at max

For any finite `threshold`, `step` and `max`: the result is `<= max`, and `>= threshold` when `threshold <= max`; for `t1 <= t2` with the same `step` and `max`, `raiseThreshold(t1) <= raiseThreshold(t2)`; `raiseThreshold(max, step, max) === max`; and when `threshold + |step| <= max` the result equals `threshold + |step|`.

**Validates: Requirements 2.1, 2.2, 2.6, 2.7, 2.8**

### Property 6: addNegative is bounded, de-duplicated, keeps next, sorted, sourced and pure

For any `list`, `next` and `max`, the result of `addNegative`: has length `<= cap` (the effective maximum); contains no two Negatives that are near-duplicates, even when the input `list` contains near-duplicates; contains `next` unless `next` is a near-duplicate of a kept Negative; is sorted by `addedAt` ascending (ties: input order, `next` last); contains only objects drawn from `list` or `next` (by identity); and does not mutate `list`, its items or `next`.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.8, 3.9**

### Property 7: Arbitrary input never throws and results keep their shape

For any inputs including `NaN` and `Infinity` in embeddings or numeric arguments, empty embeddings, mismatched lengths, zero vectors (generated for `emb`, `mean` and Negative embeddings), and odd `max`/`margin`/`step` values, all three functions return without throwing. `matchWithNegatives` returns a `NegativeMatch` whose `fire` is a boolean, `reason` is one of `"base" | "negative" | "ok"`, and `nearestNegative` is `null` or a finite number in `[-1, 1]`. `raiseThreshold` returns a finite number whenever `max` is finite or defaulted. `addNegative` returns an array of well-formed Negatives.

**Validates: Requirements 4.1, 4.2, 1.2, 3.7**

### Property 8: Purity — no function mutates its inputs

For any inputs to `matchWithNegatives`, `raiseThreshold` and `addNegative`, the inputs (embeddings compared element-wise via a pre-call copy, objects via `structuredClone`) are deeply unchanged after the call, and calling a function twice with the same inputs returns deeply equal results.

**Validates: Requirements 1.12, 2.9, 3.10, 4.3**

## Error Handling

- `matchWithNegatives` never throws. Malformed Negatives (not an object, embedding not a `Float32Array`) are skipped; mismatched lengths, zero vectors and `NaN` cosines are treated as "not comparable" via `similar`; a non-comparable `mean` lets the base decision stand (`reason: "ok"`); a non-finite `margin` falls back to `NEGATIVE_MARGIN`.
- `raiseThreshold` never throws. A non-finite `threshold` returns `max`; a non-finite `step` uses `THRESHOLD_STEP`; a non-finite `max` uses `THRESHOLD_MAX`. The result is always `<= max` for a finite or defaulted `max`.
- `addNegative` never throws. A non-finite `max` (`NaN`, `Infinity`, `-Infinity`) becomes effective maximum `MAX_NEGATIVES` (20); a finite `max` with `floor(max) < 1` becomes `1`; otherwise the effective maximum is `floor(max)`; zero-vector embeddings are never near-duplicates; malformed items in `list` are dropped; a malformed `next` is not added (the cleaned, capped list is returned); a non-finite `addedAt` sorts last. The input is never mutated.
- None of the three reads a clock, uses randomness, or performs I/O (Requirement 4.3); the only import is `cosine` from `./cosine`.

## Requirements Coverage

Criteria of Requirements 1–4 mapped to a property (P) or a named unit test (U, listed in Testing Strategy). Requirements 5–7 are apps/web and are not in this spec.

| Criterion | Covered by |
|---|---|
| 1.1 | P1 |
| 1.2 | P2, P7, U mismatched-length negative ignored, U NaN negative ignored, U zero emb gives fire === base |
| 1.3 | P7 (nearestNegative shape), U nearestNegative = max over considered |
| 1.4 | P2 |
| 1.5 | P3, U margin boundary (equality blocks) |
| 1.6 | P4, U just-below boundary fires |
| 1.7 | U mismatched mean, U NaN mean, U zero mean vector lets base stand; P7 |
| 1.8 | U default margin, U NaN margin |
| 1.9 | U threshold argument ignored |
| 1.10 | P3 |
| 1.11 | P4 |
| 1.12 | P8 |
| 2.1 | P5, U 0.90 step to 0.92 |
| 2.2 | P5, U 0.96 → 0.95 |
| 2.3 | U NaN → 0.95; P7 |
| 2.4 | U NaN step uses default, U negative step uses abs |
| 2.5 | U Infinity max uses default; P7 |
| 2.6 | P5 |
| 2.7 | P5 |
| 2.8 | P5, U repeated application at max |
| 2.9 | P8 |
| 3.1 | P6, U NaN and Infinity give 20; 0 and -3 give 1; 2.7 gives 2 |
| 3.2 | P6, U duplicate next returns de-duplicated list |
| 3.3 | P6, U next older than a full list is kept |
| 3.4 | P6, U cap 20 drops the oldest |
| 3.5 | P6, U input with duplicates is cleaned |
| 3.6 | P6 |
| 3.7 | U different lengths never duplicates; P7 |
| 3.8 | P6, P8, U same objects returned |
| 3.9 | P6 |
| 3.10 | P8 |
| 4.1 | P7 |
| 4.2 | P2, P7, U mismatched-length cases |
| 4.3 | P8, code review (only `./cosine` imported) |
| 5.x, 6.x, 7.1 | apps/web, not in this spec |

All in-scope criteria (Requirements 1–4) are mapped.

## Testing Strategy

PBT library: **fast-check 4** with **Vitest**, in `packages/core/src/detect/negatives.test.ts`. Properties P1–P8 each get a single property test with **at least 300 runs** (`fc.assert(..., { numRuns: 300 })`). Each test carries the tag line `Feature: 08-feedback-learning, Property N: <title>`.

Generators:
- Embeddings are `Float32Array` of a small dimension (4–16), built from `fc.float` with every bound wrapped in `Math.fround(...)` and `noNaN: true` for the main properties P1–P6 and P8.
- Property P7 additionally uses `fc.float` **without** `noNaN`, plus explicit injection of `NaN`, `Infinity` and `-Infinity` into embeddings and into `margin`/`step`/`max`.
- `addedAt` is an integer with deliberate ties (small pool), plus occasional non-finite values for P7.
- Near-duplicates are generated **deliberately** for P6: copy an embedding and add tiny noise (`< 1e-4`), and a scaled copy (`k · v`), so the de-duplication path is really exercised. A coverage counter increments whenever a generated case contained a near-duplicate pair; after `fc.assert` the test asserts the counter is `> 0` so the property is not vacuously passing.
- Orthogonal vectors for P4 are built by Gram-Schmidt from a random vector against `emb`, rejected unless `|cosine(emb, orth)| < 1e-6`.

Unit tests (examples and edges):
- `matchWithNegatives`: margin boundary — `nearest === simMean - m` blocks (`reason: "negative"`), just below does not; default margin when `margin` omitted and when `NaN`; `threshold` argument ignored (two thresholds, same result); a mismatched-length Negative ignored; a `NaN` Negative ignored; zero mean vector lets base stand (not comparable, `reason: "ok"`, even with an identical Negative); zero emb gives fire === base; `nearestNegative` equals the max cosine over considered negatives on a fixed example.
- `raiseThreshold`: `0.94 → 0.95`? no — use `0.90 → 0.92`; at `0.94 → 0.95` (capped), `0.95 → 0.95`, `0.96 → 0.95`; `NaN → 0.95`; negative `step` uses `|step|`; `NaN` `step` uses default `0.02`; `Infinity` `max` uses default `0.95`; repeated application from a high start stays at `0.95`.
- `addNegative`: cap 20 drops the oldest; `next` older than all of a full list is kept; a duplicate `next` returns the de-duplicated list (not the raw input); an input containing duplicates is cleaned; embeddings of different lengths are never duplicates; effective maximum per Requirement 3.1: NaN and Infinity give 20; 0 and -3 give 1; 2.7 gives 2; the same `Negative` objects are returned (identity check).

Before a task is marked done, run `npm test --workspace packages/core` and `npm run typecheck --workspace packages/core` (no web build — no web file changes).

### Contradictions found with requirements.md

None. Requirement 3.1 states that a non-finite `max` (`NaN`, `Infinity`, `-Infinity`) yields effective maximum `MAX_NEGATIVES` (20); this design follows that in `addNegative` step 1. The stand-in and `raiseThreshold` agree whenever `step` and `max` are finite and differ only for a non-finite `step` or `max` (see "Agreement with the stand-in"); no requirement depends on the stand-in's behaviour there, so no requirement is contradicted.
