# Implementation Plan: 01b Spike bugfixes

## Overview

Fix nine bugs found during the 30 Nov field test: duplicate-name state collision, missing rename/delete, double-counting, fragile auto-threshold, missing debug visibility, corrupted UTF-8, teach picking wrong sample, broken resampler phase carry, and background contamination. All pure logic changes land in `packages/core/src/detect/`; UI changes land in `SpikePage.tsx`; encoding is fixed by re-saving files.

## Tasks

- [x] 1. Pure core changes (`packages/core/src/detect/`)
  - [ ] 1.1 Create `packages/core/src/detect/resample.ts` — export `resampleLinear(chunk: Float32Array, ratio: number, frac: number): { out: Float32Array; frac: number }` extracted verbatim from the `useAudioFramer` closure, then fix the phase-carry formula to `frac = frac + outLen * ratio - chunk.length`
    - _Bugs: 8_
  - [ ]* 1.2 Write property test for `resampleLinear` in `packages/core/src/detect/resample.test.ts`
    - **Property 1: Resampler chunk-invariance** — for any signal and any random split into two chunks, concatenated chunked output equals one-shot output (|Δ| < 1e-6) and total length matches
    - **Validates: Bug 8**
  - [ ] 1.3 Create `packages/core/src/detect/audio.ts` — export `frameRms(frame: Float32Array): number` (sqrt of mean square)
    - _Bugs: 7_
  - [ ]* 1.4 Write property test for `frameRms` in `packages/core/src/detect/audio.test.ts`
    - **Property 5: frameRms homogeneity + non-negativity** — `frameRms(c * x) === |c| * frameRms(x)` and `frameRms(x) >= 0` for all finite inputs
    - **Validates: Bug 7**
  - [ ] 1.5 Edit `packages/core/src/detect/prototypes.ts` — change `makePrototype` to also return `meanSelfSim: number` (mean cosine of each sample to the mean embedding), and add exported `defaultThreshold(meanSelfSim: number, bgSim?: number): number` = `clamp((meanSelfSim + (bgSim ?? 0.3)) / 2, 0.70, 0.90)`
    - _Bugs: 4_
  - [ ]* 1.6 Write property test for `defaultThreshold` in `packages/core/src/detect/prototypes.test.ts`
    - **Property 4: defaultThreshold range + monotonicity** — result always in [0.70, 0.90]; result is non-decreasing as `meanSelfSim` increases (with fixed `bgSim`)
    - **Validates: Bug 4**
  - [ ] 1.7 Edit `packages/core/src/detect/debounce.ts` — rename `step` to `debounceStep`; add `cooldownMs: number` and `lastFiredAt: number | null` to `DebounceState`; update `initialDebounceState()`; change signature to `debounceStep(state, sim, threshold, now, cooldownMs)` and return `reason: 'fired' | 'below' | 'margin' | 'cooldown' | 'confirming'`; keep 2-consecutive rule; suppression gate becomes `now - lastFiredAt >= cooldownMs`
    - _Bugs: 3, 5_
  - [ ]* 1.8 Write property test for cooldown in `packages/core/src/detect/debounce.test.ts`
    - **Property 2: Cooldown gap guarantee** — for any sequence of sim values and timestamps, no two `fired` events are closer than `cooldownMs` milliseconds apart
    - **Validates: Bug 3**
  - [ ]* 1.9 Write property test for debounce independence in `packages/core/src/detect/debounce.test.ts`
    - **Property 3: Debounce independence** — running `debounceStep` on sound A's state never alters the state object of sound B, even when both sounds share the same name
    - **Validates: Bugs 1, 3**
  - [ ] 1.10 Edit `packages/core/src/detect/background.ts` — add `evaluate(embedding: Float32Array, prototypeMean: Float32Array, protoThreshold: number, backgroundMean: Float32Array, margin?: number): { simProto: number; simBg: number; pass: boolean; reason: 'fired' | 'below' | 'margin' | 'cooldown' }` keeping `shouldFire` as a thin wrapper that returns `evaluate(...).pass`
    - _Bugs: 5_
  - [ ] 1.11 Edit `packages/core/src/detect/index.ts` — re-export `resampleLinear` from `./resample`, `frameRms` from `./audio`, `defaultThreshold` from `./prototypes`, `debounceStep` from `./debounce`, and `evaluate` from `./background`
    - _Bugs: 3, 4, 5, 7, 8_

- [ ] 2. Sound identity and storage (`apps/web/src/pages/SpikePage.tsx`)
  - [ ] 2.1 In `SpikePage.tsx` define `TaughtSound` interface `{ id: string; name: string; samples: number[][]; mean: number[]; threshold: number; cooldownMs: number; createdAt: number }` and replace `StoredPrototype`; add `V2_STORAGE_KEY = "betaal.sounds.v2"` constant; write `loadSounds(): TaughtSound[]` that reads v2, then falls back to reading `"betaal_prototypes"`, groups entries by label, assigns `crypto.randomUUID()` ids, sets `samples = [mean]`, `cooldownMs = 3000`, `createdAt = Date.now()`, writes v2, and returns the migrated list
    - _Bugs: 1_
  - [ ] 2.2 In `SpikePage.tsx` rekey `debounceStatesRef` (map), `detectionCounts`, `metrics`, and `liveSims` from `proto.label` to `proto.id` throughout `handleFrame` and all setters; update `recomputeMetrics` and `iHeardIt` accordingly
    - _Bugs: 1_
  - [ ] 2.3 In `SpikePage.tsx` update the teach-flow: at the "naming" step check whether `taughtSounds` already contains a sound with the same `name`; if so, show a radio choice "Add samples to existing sound (default)" vs "Create new sound with a different name"; when "Add samples" is chosen skip creating a new id and instead append the 3 new samples to the existing sound's `samples` array (capped at 10, newest first) and call `makePrototype` on all stored samples to recompute `mean` and `threshold`
    - _Bugs: 2_
  - [ ] 2.4 In `SpikePage.tsx` add inline rename on sound cards: replace the static `{s.name}` label with an `<input>` that becomes editable on click, commits on blur/Enter, and updates `taughtSounds` state + v2 localStorage; replace `deleteSound(label)` with `deleteSound(id: string)` that shows a `window.confirm` before removing
    - _Bugs: 2_

- [ ] 3. Teach + background quality (`apps/web/src/pages/SpikePage.tsx`)
  - [ ] 3.1 In `SpikePage.tsx` change `countdown.candidates` type from `Float32Array[]` to `{ embedding: Float32Array; frameRms: number }[]`; in `handleFrame` during the countdown window compute `frameRms` of the current 15 600-sample audio frame and push `{ embedding, frameRms }` instead of bare embedding; in the pick-best step select the candidate with the highest `frameRms` instead of embedding L2 energy
    - _Bugs: 7_
  - [ ] 3.2 In `SpikePage.tsx` add `bgLearnedAt: number | null` state (init `null`); set it to `Date.now()` when background collection completes; show "Learned at HH:MM:SS" in the background panel; during background collection, after each embedding is pushed to `bgCandidatesRef`, check whether any taught sound's `sim >= threshold` using `cosine(embedding, mean)`; if so set a `bgContaminated` boolean state to `true`; display a warning "Re-learn background in a quiet moment — a taught sound fired during collection" when `bgContaminated` is `true`
    - _Bugs: 9_

- [ ] 4. Tuning UI (`apps/web/src/pages/SpikePage.tsx`)
  - [ ] 4.1 In `SpikePage.tsx` add a cooldown slider (range 1000–10000 ms, step 100, default 3000) to each sound card that updates `sound.cooldownMs` and saves to v2 localStorage; add a debug line below each sound card showing live `sim→sound`, `sim→bg`, `margin`, and a reason chip with values from `evaluate()`, coloured by reason: `ghost` for `fired`, `ash` for `below`/`confirming`, `diya` for `margin`, `sindoor` for `cooldown`
    - _Bugs: 3, 5_

- [ ] 5. Encoding cleanup
  - [ ] 5.1 Re-save every `.ts` / `.tsx` file under `apps/web/src/` as UTF-8 without BOM; replace all replacement characters (`\uFFFD`, `\uFFFE`) and stray `?` prefixes in UI strings with correct UTF-8 characters: `✓`, `…`, `—`, `•`, `🔴`, `🟢`, `✅`, `🎙️`, emoji buttons; verify by running `grep -rn "\uFFFD\|\\?" apps/web/src/` returns no matches
    - _Bugs: 6_

- [ ] 6. Wire, verify and document
  - [ ] 6.1 Edit `apps/web/src/hooks/useAudioFramer.ts` — delete the inline `resampleLinear` `useCallback` closure; import `resampleLinear` from `@betaal/core`; pass `nativeSRRef.current / TARGET_SR` as `ratio` and `fracOffsetRef.current` as `frac`; set `fracOffsetRef.current = result.frac` after each call
    - _Bugs: 8_
  - [ ] 6.2 Run `npm test --workspace packages/core` and `npm run build --workspace=apps/web`; fix any type errors or test failures
    - _Bugs: 1, 2, 3, 4, 5, 6, 7, 8, 9_
  - [ ] 6.3 Create `docs/bugs-found.md` with a table: Bug # | Symptom | Root cause | Fix | How caught (code review / field test / property test)
    - _Bugs: 1–9_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Task 6.1 must come after 1.1 so the pure module exists before the hook imports it
- Task 2.1 migration must run before tasks 2.2–2.4 so the v2 model is established
- Encoding fix (5.1) is safe to do at any point but do it before the final build check
- Property tests target the pure `packages/core` functions; no browser APIs involved

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.3", "1.5", "1.7", "1.10"] },
    { "id": 1, "tasks": ["1.2", "1.4", "1.6", "1.8", "1.9", "1.11"] },
    { "id": 2, "tasks": ["2.1", "5.1"] },
    { "id": 3, "tasks": ["2.2", "2.3", "3.1", "3.2"] },
    { "id": 4, "tasks": ["2.4", "4.1"] },
    { "id": 5, "tasks": ["6.1"] },
    { "id": 6, "tasks": ["6.2"] },
    { "id": 7, "tasks": ["6.3"] }
  ]
}
```
