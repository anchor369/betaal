# Implementation Plan: 08 Feedback learning

## Overview

This plan builds the pure core of feedback learning in `packages/core/src/detect/negatives.ts`: `matchWithNegatives`, `raiseThreshold`, `addNegative` and their constants. The module gets unit tests and fast-check property tests in `packages/core/src/detect/negatives.test.ts`, and one export line is added to `packages/core/src/detect/index.ts`. Requirements 5, 6 and 7 (marking UI, every-Betaal wiring, privacy and storage) are done in `apps/web` by Claude and have no tasks here; Claude also switches the stand-in `apps/web/src/sensor/negatives.ts` to the core version.

## Notes

- Pure core only. Tasks touch only `packages/core/src/detect/negatives.ts`, `packages/core/src/detect/negatives.test.ts` and one export line in `packages/core/src/detect/index.ts`. No changes to `apps/web`, `supabase/`, `packages/core/src/index.ts` or any other existing file.
- Run one task at a time.
- fast-check 4: wrap every `fc.float` bound in `Math.fround(...)`.
- Property generators must really exercise near-duplicates and blocking: count the generated cases that contain a near-duplicate pair (Property 6) and the cases that block (Property 3), and assert each counter is greater than 0 after `fc.assert`.
- When a property fails, decide whether the code or the test is wrong. Only real code bugs found by fast-check are logged in `docs/pbt-findings.md`, with the date of the run. The file is append only; never edit existing entries.
- Each task ends with `npm test --workspace packages/core` and `npm run typecheck --workspace packages/core`.

## Tasks

- [x] 1. Negatives module (`packages/core/src/detect/negatives.ts`)
  - [x] 1.1 Create `packages/core/src/detect/negatives.ts` with the constants (`NEGATIVE_MARGIN`, `THRESHOLD_STEP`, `THRESHOLD_MAX`, `MAX_NEGATIVES`, `NEAR_DUPLICATE_COSINE`), the `Negative` and `NegativeMatch` types, the private `similar` and `isNegative` helpers, and `matchWithNegatives`, `raiseThreshold` and `addNegative` exactly as in design.md.
  - _Requirements: 1.1 to 1.12, 2.1 to 2.9, 3.1 to 3.10, 4.3_
- [x] 2. Unit tests (`packages/core/src/detect/negatives.test.ts`)
  - [x] 2.1 Write unit tests for `matchWithNegatives` in `packages/core/src/detect/negatives.test.ts` covering the margin boundary (equality blocks, just below fires), the default margin (omitted and `NaN`), the `threshold` argument being ignored, mismatched-length and `NaN` Negatives being ignored, `nearestNegative` being the maximum over Considered negatives, a zero mean vector letting the base decision stand (not comparable, even with an identical Negative), a zero `emb` giving `fire === base`, a zero-vector Negative being ignored, and a non-comparable mean (mismatched length or `NaN`) letting the base decision stand.
  - [x] 2.2 Write unit tests in `packages/core/src/detect/negatives.test.ts` for `raiseThreshold` (0.90 to 0.92, 0.94, 0.95, 0.96, repeated application at max, `NaN` threshold, negative step, `NaN` step, `NaN` and `Infinity` max) and for `addNegative` (cap drops the oldest, an old `next` kept in a full list, a duplicate `next`, input duplicates cleaned, different lengths never duplicates, a zero-vector embedding never being a near-duplicate, the effective maximum (`NaN` and `Infinity` give 20; 0 and -3 give 1; 2.7 gives 2), the same objects returned, malformed items ignored).
  - _Requirements: 1.1 to 1.9, 2.1 to 2.5, 2.8, 3.1 to 3.8, 4.2_
- [x] 3. Property tests (`packages/core/src/detect/negatives.test.ts`)
  - [x] 3.1 Add property tests in `packages/core/src/detect/negatives.test.ts` for Properties 1 to 4 (Negatives never add alerts, no Considered negatives means fire equals base, an identical Negative blocks a frame when `emb` and `mean` are both non-zero, an orthogonal Negative never blocks).
  - [x] 3.2 Add property tests in `packages/core/src/detect/negatives.test.ts` for Properties 5 and 6 (`raiseThreshold` bounded, monotonic and idempotent at max; `addNegative` capped, free of near-duplicates, keeping `next`, sorted and sourced from its inputs).
  - [x] 3.3 Add property tests in `packages/core/src/detect/negatives.test.ts` for Properties 7 and 8 (arbitrary input never throws and keeps result shapes (generators include `NaN`, `Infinity`, empty and zero vectors for `emb`, `mean` and Negative embeddings, and mismatched lengths); no function mutates its inputs and repeated calls give equal results).
  - _Requirements: 1.1, 1.2, 1.4, 1.5, 1.6, 1.10, 1.11, 1.12, 2.1, 2.2, 2.5 to 2.9, 3.1 to 3.10, 4.1, 4.2, 4.3_
- [x] 4. Export and verify
  - [x] 4.1 Add the one export line from design.md to `packages/core/src/detect/index.ts` (change nothing else) and a test in `packages/core/src/detect/negatives.test.ts` that the three functions and the five constants are reachable from the package index `../index`.
  - [x] 4.2 Run `npm test --workspace packages/core` and `npm run typecheck --workspace packages/core`, fix failures, and log any real code bug found by a property in `docs/pbt-findings.md`.
  - _Requirements: 4.1, 4.2, 4.3_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2"] },
    { "id": 3, "tasks": ["3.1"] },
    { "id": 4, "tasks": ["3.2"] },
    { "id": 5, "tasks": ["3.3"] },
    { "id": 6, "tasks": ["4.1"] },
    { "id": 7, "tasks": ["4.2"] }
  ]
}
```
