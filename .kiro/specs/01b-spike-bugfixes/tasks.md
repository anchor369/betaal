# Implementation Plan: 01b Spike bugfixes

## Overview

Fix nine bugs found during the 30 Nov field test: duplicate-name state collision, missing rename/delete, double-counting, fragile auto-threshold, missing debug visibility, corrupted UTF-8, teach picking wrong sample, broken resampler phase carry, and background contamination. All pure logic changes land in `packages/core/src/detect/` (done). Remaining work is UI wiring in `apps/web/src/pages/SpikePage.tsx`, a final verification pass, and the bug log.

Status as of the last code audit: core modules, their tests, the `useAudioFramer` wiring, v2 storage, id keying and the encoding cleanup are in place. `SpikePage.tsx` does not yet use `frameRms`, `defaultThreshold`/`meanSelfSim` or `evaluate`, and has no rename, delete confirm, add-samples flow, cooldown slider, debug line or background warning.

## Tasks


> **Superseded (2026-12-02):** the remaining `SpikePage.tsx` UI tasks (groups 2–4) were not built on the `/spike` test page. Their behaviour shipped in the production sensor screen instead (spec 03): sounds keyed by id, teach picks the loudest frame (`frameRms`), rename/delete with confirm, per-sound sensitivity, background learning with an on-screen notice, live match bars and a speed/diagnostics line. All core fixes from group 1 are in use there. Bugs are logged in `docs/pbt-findings.md` (task 6.3 asked for `docs/bugs-found.md`; one log is kept instead).

- [x] 1. Pure core changes (`packages/core/src/detect/`)
  - [x] 1.1 `resample.ts` exports `resampleLinear(chunk, ratio, frac, prevTail = 0): { out, frac, tail }` with the phase-carry fix `frac = frac + outLen * ratio - chunk.length`
    - _Bugs: 8_
  - [x]* 1.2 Property test for `resampleLinear` in `resample.test.ts`
    - **Property 1: Resampler chunk-invariance** — chunked output equals one-shot output and total length matches
    - **Validates: Bug 8**
  - [x] 1.3 `audio.ts` exports `frameRms(frame: Float32Array): number`
    - _Bugs: 7_
  - [x]* 1.4 Property test for `frameRms` in `audio.test.ts`
    - **Property 5: frameRms homogeneity + non-negativity**
    - **Validates: Bug 7**
  - [x] 1.5 `prototypes.ts`: `makePrototype` returns `{ mean, threshold, meanSelfSim }`; `defaultThreshold(meanSelfSim, bgSim?)` = clamp((meanSelfSim + (bgSim ?? 0.3)) / 2, 0.70, 0.90)
    - _Bugs: 4_
  - [x]* 1.6 Property test for `defaultThreshold` in `prototypes.test.ts`
    - **Property 4: defaultThreshold range + monotonicity**
    - **Validates: Bug 4**
  - [x] 1.7 `debounce.ts`: `debounceStep(state, sim, threshold, now, cooldownMs?)` returns `{ state, fired, reason }` with `reason` in `fired | below | margin | cooldown | confirming`; `DebounceState` carries `cooldownMs` and `lastFiredAt`; `initialDebounceState(cooldownMs = 1000)`; `step` kept as an alias
    - _Bugs: 3, 5_
  - [x]* 1.8 Property test for cooldown in `debounce.test.ts`
    - **Property 2: Cooldown gap guarantee**
    - **Validates: Bug 3**
  - [x]* 1.9 Property test for debounce independence in `debounce.test.ts`
    - **Property 3: Debounce independence**
    - **Validates: Bugs 1, 3**
  - [x] 1.10 `background.ts`: `evaluate(embedding, prototypeMean, protoThreshold, backgroundMean, margin = 0.05)` returns `{ simProto, simBg, pass, reason }` (`fired | below | margin`); `shouldFire` is a thin wrapper
    - _Bugs: 5_
  - [x] 1.11 `detect/index.ts` re-exports `resampleLinear`, `frameRms`, `defaultThreshold`, `debounceStep`, `evaluate`
    - _Bugs: 3, 4, 5, 7, 8_

- [ ] 2. Sound identity and storage _(superseded by spec 03)_ (`apps/web/src/pages/SpikePage.tsx`)
  - [x] 2.1 `TaughtSound` interface (`id, name, samples, mean, threshold, cooldownMs, createdAt`), `V2_STORAGE_KEY = "betaal.sounds.v2"`, `loadSounds()` reads v2 and otherwise migrates the legacy key `betaal_prototypes` (entries `{label, mean, threshold}`), assigning `crypto.randomUUID()` ids, `samples = [mean]`, `cooldownMs = 3000`, and writes v2. Note: design.md calls the legacy key `betaal.sounds.v1`; the code reads `betaal_prototypes`, which is the real key.
    - _Bugs: 1_
  - [x] 2.2 State keyed by `id` instead of label: `debounceStatesRef`, `detectionCounts`, `metrics`, `liveSims`, `deleteSound(id)`, `updateThreshold(id)`; `useDetector.ts` also keys debounce by `s.id` with `s.cooldownMs`
    - _Bugs: 1_
  - [ ] 2.3 Teach flow and migration merge:
    - At the naming step, if `taughtSounds` already has a sound with the same `name`, show radio "Add samples to existing sound (default)" vs "Create new sound with a different name"
    - "Add samples" appends the 3 new samples to the existing sound's `samples` (newest first, cap 10), then recomputes `mean` and `threshold` via `makePrototype` on all samples
    - Compute the threshold for new sounds with `defaultThreshold(meanSelfSim, bgSim)`, where `bgSim` is the cosine of the prototype mean to `backgroundMeanRef` when learned (otherwise omit)
    - In `loadSounds()` migration, merge legacy entries with identical labels into one sound (currently each entry becomes its own sound)
    - _Bugs: 1, 2, 4_
  - [ ] 2.4 Rename and delete confirm on sound cards:
    - Make the name an `<input>` that commits on blur/Enter and persists via `saveSounds`
    - Wrap `deleteSound(id)` in `window.confirm`, and make sure deleting also removes that id's debounce state, metrics, counts and live sim
    - _Bugs: 2_

- [ ] 3. Teach and background quality _(superseded by spec 03)_ (`apps/web/src/pages/SpikePage.tsx`)
  - [ ] 3.1 Change `countdown.candidates` from `Float32Array[]` to `{ embedding: Float32Array; frameRms: number }[]`; import `frameRms` from `@betaal/core`, compute it on the current 15 600-sample frame during the countdown, and pick the candidate with the highest `frameRms` (not embedding energy)
    - _Bugs: 7_
  - [ ] 3.2 Add `bgLearnedAt: number | null` state set when background collection completes and show "Learned at HH:MM:SS" (IST) in the background panel; during collection set `bgContaminated` when any taught sound's `cosine(embedding, mean) >= threshold`, and show "Re-learn background in a quiet moment — a taught sound fired during collection" while true; reset both on re-learn
    - _Bugs: 9_

- [ ] 4. Tuning UI _(superseded by spec 03)_ (`apps/web/src/pages/SpikePage.tsx`)
  - [ ] 4.1 Add a per-sound cooldown slider (1000–10000 ms, step 100, default 3000) that updates `cooldownMs` and calls `saveSounds`. Replace the `shouldFire` call in `handleFrame` with `evaluate(...)` and keep its `{simProto, simBg, reason}` per sound id in state. Render a debug line per card (`sim→sound`, `sim→bg`, `margin`) and a reason chip: `FIRED` (from `debounceStep` reason `fired`), `below threshold`, `blocked by background margin`, `cooldown`, `confirming`. Colour must not be the only cue, so the chip text is always shown
    - _Bugs: 3, 5_

- [x] 5. Encoding cleanup
  - [x] 5.1 Source files under `apps/web/src/` are UTF-8 with no U+FFFD characters or `? ` prefixes in UI strings (verified by search). Re-run the search after the UI tasks above and fix any artefacts introduced
    - _Bugs: 6_

- [ ] 6. Wire, verify and document
  - [x] 6.1 `useAudioFramer.ts` imports `resampleLinear` from `@betaal/core` and calls it with `nativeSR / TARGET_SR`, `fracOffsetRef`, and `prevTailRef`, storing `result.frac` and `result.tail`
    - _Bugs: 8_
  - [ ] 6.2 Run `npm test --workspace packages/core`, `npx tsc --noEmit -p packages/core` and `npm run build --workspace=apps/web` (one command per step, no `&&`); fix any failures. Do this after tasks 2.3–4.1
    - _Bugs: 1, 2, 3, 4, 5, 6, 7, 8, 9_
  - [ ] 6.3 Create `docs/bugs-found.md` (UTF-8, via the file editing tools) with a table: Bug # | Symptom | Root cause | Fix | How caught (code review / field test / property test), covering bugs 1–9
    - _Bugs: 1–9_

## Notes

- Tasks marked with `*` are property-based tests; all are written and present in `packages/core/src/detect/`
- Remaining tasks are all in `SpikePage.tsx` except 6.2 and 6.3; do them one at a time
- Tasks 2.3, 2.4, 3.1, 3.2 and 4.1 all edit the same file, so run them sequentially
- Task 6.2 is the gate before commit: `git add -A`, `git commit -m "fix(spike): ..."`, `git push`

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.3", "1.5", "1.7", "1.10"] },
    { "id": 1, "tasks": ["1.2", "1.4", "1.6", "1.8", "1.9", "1.11"] },
    { "id": 2, "tasks": ["2.1", "5.1", "6.1"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["2.3", "3.1", "3.2"] },
    { "id": 5, "tasks": ["2.4", "4.1"] },
    { "id": 6, "tasks": ["6.2"] },
    { "id": 7, "tasks": ["6.3"] }
  ]
}
```
