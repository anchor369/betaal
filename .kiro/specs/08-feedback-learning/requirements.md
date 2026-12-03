# Requirements Document

08 Feedback learning

## Introduction
A user marks an alert or a "heard" event as wrong ("Not the cooker") or missed ("It missed one"). A Wrong mark turns the Embedding of the detection that fired into a Negative for that sound (an embedding vector, never audio). Every Betaal then rejects frames that are closer to one of the sound's Negatives than to the Sound mean, with a Margin, and the sound's threshold rises one bounded step. A Missed mark changes nothing automatically; the UI suggests "Hears more" or "Add more samples". The source brief is `docs/design/feedback-learning.md`.

Only Embedding vectors, labels, confidences, timestamps and device ids leave a phone; raw audio never does.

## Scope of this spec
This spec implements ONLY the pure core in `packages/core/src/detect/negatives.ts` (with `packages/core/src/detect/negatives.test.ts`) and its export from `packages/core/src/detect/index.ts`. `packages/core/src/index.ts` already re-exports it with `export * from './detect/index'`, so that file does not change. The core is verified with vitest and fast-check property tests (fast-check 4: every `fc.float` bound is wrapped in `Math.fround(...)`).

The in-scope requirements are 1, 2, 3 and 4. Requirements 5, 6 and 7 are UI and storage work. They are kept here as the product requirements and are marked as implemented in `apps/web` by Claude, not in this spec's tasks.

Nothing in `apps/web` or `supabase/` is touched by this spec. `apps/web/src/sensor/negatives.ts` is a stand-in with the same API that Claude will switch to the core version. Storage already exists in `supabase/migrations/005_home_v2.sql` (tables `feedback` and `sound_negatives`).

## Glossary
- **Betaal**: one sensor phone running the `/s` route.
- **Embedding**: the YAMNet embedding vector of one audio frame, a `Float32Array`.
- **Sound mean**: the mean Embedding of a taught sound.
- **Base decision**: the existing match decision for one sound (threshold plus background check), passed in as `base`.
- **Negative**: `{ embedding: Float32Array; addedAt: number }`, an Embedding a person marked wrong for one sound; `addedAt` is in UTC milliseconds.
- **Negative list**: the array of Negatives kept for one sound.
- **Wrong mark**: a user's statement that an alert or "heard" event was not the named sound.
- **Missed mark**: a user's statement that Betaal did not report a sound that happened.
- **Near-duplicate**: two Embeddings of the same length, neither of zero magnitude, whose cosine similarity is finite and >= 0.98.
- **Margin**: the similarity margin used by the Match_Function, default 0.02.
- **simMean**: `cosine(emb, mean)`, the cosine similarity between the frame Embedding and the Sound mean.
- **Considered negative**: a Negative whose embedding length equals `emb.length`, where neither `emb` nor the Negative's embedding has zero magnitude (all elements 0), and whose cosine similarity to `emb` is finite.
- **Match_Function**: the pure function `matchWithNegatives` in `detect/negatives.ts`.
- **Threshold_Function**: the pure function `raiseThreshold` in `detect/negatives.ts`.
- **Negative_List_Function**: the pure function `addNegative` in `detect/negatives.ts`.

## Requirements

### Requirement 1: Match decision with negatives
**Status:** In scope: pure core in packages/core/src/detect/negatives.ts (`matchWithNegatives`).

**User Story:** As a deaf or hard-of-hearing household member, I want Betaal to stop firing on a sound I marked as wrong, so that I can trust its alerts.

Signature: `matchWithNegatives(emb, mean, threshold, negatives, base, margin = 0.02): { fire: boolean; reason: 'base' | 'negative' | 'ok'; nearestNegative: number | null }`.

#### Acceptance Criteria

1. IF `base` is false, THEN THE Match_Function SHALL return `{ fire: false, reason: 'base', nearestNegative: null }` (property P1: Negatives never add alerts).
2. THE Match_Function SHALL consider only Considered negatives (embedding length equal to `emb.length`, neither `emb` nor the Negative's embedding of zero magnitude, finite cosine similarity) and SHALL ignore every other Negative, including Negatives whose embedding length differs from `emb.length`; a zero-magnitude `emb` therefore has no Considered negatives, so `fire === base` (criterion 1.4 applies).
3. THE Match_Function SHALL set `nearestNegative` to the highest cosine similarity between `emb` and a Considered negative, or to `null` when no Negative is a Considered negative.
4. WHEN `base` is true and no Negative is a Considered negative (including an empty Negative list), THE Match_Function SHALL return `{ fire: true, reason: 'ok', nearestNegative: null }` (property P2: no Negatives means `fire === base`).
5. WHEN `base` is true, `mean.length === emb.length`, neither `mean` nor `emb` has zero magnitude, simMean is finite, and `nearestNegative >= simMean - Margin`, THE Match_Function SHALL return `{ fire: false, reason: 'negative', nearestNegative }`.
6. WHEN `base` is true and criterion 1.5 does not apply, THE Match_Function SHALL return `{ fire: true, reason: 'ok', nearestNegative }`.
7. IF `mean.length !== emb.length`, `mean` or `emb` has zero magnitude, or simMean is not finite (the Sound mean is not comparable), THEN THE Match_Function SHALL let the Base decision stand and SHALL NOT block the frame because of Negatives.
8. IF `margin` is not finite, THEN THE Match_Function SHALL use the default Margin 0.02.
9. THE Match_Function SHALL accept the `threshold` argument for API compatibility with the stand-in and SHALL return a result that does not depend on `threshold`, because the threshold is already part of `base`.
10. FOR ALL inputs with `base` true, a non-zero `emb`, a non-zero `mean` with `mean.length === emb.length` and finite simMean, THE Match_Function SHALL block the frame when the Negative list contains a Negative identical to `emb` (same values), because that Negative has similarity 1 >= simMean - Margin (property P3).
11. FOR ALL inputs with `base` true and simMean > Margin, THE Match_Function SHALL return the same `fire` value with and without an added Negative orthogonal to `emb` (cosine 0) (property P4). The precondition simMean > Margin is met in practice, because `base` true means simMean >= threshold and taught thresholds are at least 0.5; without the precondition an orthogonal Negative would block a frame that is itself almost orthogonal to the Sound mean.
12. THE Match_Function SHALL be a pure function and SHALL leave `emb`, `mean` and the Negatives unmodified.

### Requirement 2: Raise the threshold after a false alarm
**Status:** In scope: pure core in packages/core/src/detect/negatives.ts (`raiseThreshold`).

**User Story:** As a household member, I want a sound's threshold to rise a little after each false alarm, so that Betaal becomes stricter without ever becoming deaf to the sound.

Signature: `raiseThreshold(threshold, step = 0.02, max = 0.95): number`.

#### Acceptance Criteria

1. WHEN `threshold`, `step` and `max` are finite and `threshold <= max`, THE Threshold_Function SHALL return `min(max, threshold + |step|)`.
2. IF `threshold > max`, THEN THE Threshold_Function SHALL return `max`, so that the result is bounded by `max`.
3. IF `threshold` is not finite, THEN THE Threshold_Function SHALL return `max` (same as the stand-in).
4. IF `step` is not finite, THEN THE Threshold_Function SHALL use the default step 0.02.
5. IF `max` is not finite, THEN THE Threshold_Function SHALL use the default max 0.95.
6. FOR ALL finite inputs, THE Threshold_Function SHALL return a value `<= max`, and, WHEN `threshold <= max`, a value `>= threshold` (property P5, bounded).
7. FOR ALL `t1 <= t2` with the same `step` and `max`, THE Threshold_Function SHALL satisfy `raiseThreshold(t1, step, max) <= raiseThreshold(t2, step, max)` (property P5, monotonic).
8. THE Threshold_Function SHALL satisfy `raiseThreshold(max, step, max) === max`, and FOR ALL starting thresholds, repeated application SHALL return values `<= max` (property P5, idempotent at max).
9. THE Threshold_Function SHALL be a pure function.

### Requirement 3: Bounded, de-duplicated negative list
**Status:** In scope: pure core in packages/core/src/detect/negatives.ts (`addNegative`).

**User Story:** As a household member, I want each sound to keep a short list of distinct wrong examples, so that the list stays small enough to check on every frame and recent corrections are not lost.

Signature: `addNegative(list, next, max = 20): Negative[]`.

#### Acceptance Criteria

1. THE Negative_List_Function SHALL return at most the effective maximum number of Negatives, where IF `max` is not finite (NaN, Infinity or -Infinity), THEN the effective maximum SHALL be `MAX_NEGATIVES` (20); IF `max` is finite and `floor(max)` is below 1, THEN the effective maximum SHALL be 1, so that the Negative list can always hold `next`; otherwise the effective maximum SHALL be `floor(max)`.
2. IF `next` is a Near-duplicate of a Negative in the de-duplicated input list, THEN THE Negative_List_Function SHALL keep the existing Negative and SHALL NOT add `next`.
3. WHEN `next` is not a Near-duplicate of a kept Negative, THE Negative_List_Function SHALL include `next` in the result, even when `next` has the oldest `addedAt`.
4. WHEN the de-duplicated list plus `next` exceeds the effective maximum, THE Negative_List_Function SHALL drop the oldest Negatives other than `next` (by `addedAt`; ties: earlier position in the input list first).
5. THE Negative_List_Function SHALL return a list in which no two Negatives are Near-duplicates, even IF the input list contains Near-duplicates; within the input list, the Negative with the older `addedAt` (ties: earlier position) SHALL be kept (property P6).
6. THE Negative_List_Function SHALL order the result by `addedAt` ascending; Negatives with equal `addedAt` SHALL keep input order, with `next` after existing Negatives that have the same `addedAt`.
7. THE Negative_List_Function SHALL treat Embeddings of different lengths, and Embeddings whose cosine similarity is not finite (for example containing NaN), as not Near-duplicates, and SHALL treat an Embedding with zero magnitude (all elements 0) as never a Near-duplicate of any Embedding.
8. THE Negative_List_Function SHALL leave the input list, its items and `next` unmodified, and SHALL return the same `Negative` objects without copying their Embeddings.
9. FOR ALL inputs, THE Negative_List_Function SHALL return at most the effective maximum number of Negatives, SHALL keep no two Near-duplicates, and SHALL contain `next` unless `next` is a Near-duplicate of a kept Negative (property P6).
10. THE Negative_List_Function SHALL be a pure function.

### Requirement 4: Robustness
**Status:** In scope: pure core in packages/core/src/detect/negatives.ts.

**User Story:** As a household member, I want bad stored data never to crash a Betaal, so that it keeps listening.

#### Acceptance Criteria

1. FOR ALL inputs, including NaN and infinite values in Embeddings or numeric arguments, empty Embeddings, zero vectors (Embeddings whose elements are all 0) and mismatched lengths, THE Match_Function, THE Threshold_Function and THE Negative_List_Function SHALL return a result without throwing (property P7).
2. WHEN Embedding lengths do not match, THE Match_Function and THE Negative_List_Function SHALL ignore the mismatched pair as described in criteria 1.2 and 3.7.
3. THE Match_Function, THE Threshold_Function and THE Negative_List_Function SHALL read no clock, use no randomness and perform no I/O.

### Requirement 5: Marking an alert wrong or missed
**Status:** Implemented in apps/web by Claude (not in this spec's tasks).

**User Story:** As a deaf or hard-of-hearing user, I want to tell Betaal when it was wrong or missed a sound, so that it gets better at my home's sounds.

#### Acceptance Criteria

1. THE SYSTEM SHALL let a user place a Wrong mark ("Not the <sound>") or a Missed mark ("It missed one") on an alert or a "heard" event, and SHALL store the mark in the `feedback` table.
2. WHEN an event receives a Wrong mark, THE SYSTEM SHALL store the Embedding of the detection that fired as a Negative for that sound in `sound_negatives` (Embedding values only, no audio).
3. WHEN an event receives a Wrong mark, THE SYSTEM SHALL raise the sound's threshold with the Threshold_Function.
4. WHEN an event receives a Missed mark, THE SYSTEM SHALL leave thresholds and Negatives unchanged and SHALL suggest "Hears more" or "Add more samples".
5. THE SYSTEM SHALL show each feedback control as a word plus an icon with a large touch target, following the accessibility rules in `design.md`.

### Requirement 6: Every Betaal uses the negatives
**Status:** Implemented in apps/web by Claude (not in this spec's tasks).

**User Story:** As a household member, I want a correction made on one phone to apply on every Betaal, so that I only have to correct a sound once.

#### Acceptance Criteria

1. WHEN a Betaal starts listening for a sound, THE Betaal SHALL load that sound's Negatives and build its Negative list with the Negative_List_Function.
2. WHEN a Betaal evaluates a frame, THE Betaal SHALL apply the Match_Function after the Base decision.
3. WHEN this spec lands, THE SYSTEM SHALL import the Match_Function, Threshold_Function and Negative_List_Function from `@betaal/core` instead of the stand-in, and the stand-in `apps/web/src/sensor/negatives.ts` SHALL be deleted.

### Requirement 7: Privacy
**Status:** Implemented in apps/web by Claude (not in this spec's tasks).

**User Story:** As a household member, I want corrections to be stored without any recording of my home, so that my privacy is kept.

#### Acceptance Criteria

1. THE SYSTEM SHALL store and transmit Negatives only as Embedding vectors and SHALL NOT store or upload any audio.

## Out of scope
- Retraining YAMNet.
- Server-side learning.
- Storing any audio.
- Automatic changes on a Missed mark.
- Per-phone Negatives (Negatives are per sound for the whole home).
