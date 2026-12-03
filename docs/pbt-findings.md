# Property-Based Test Findings

Bugs found during development: by fast-check property tests, or by reviewing code against the spec with counterexample tests. Each entry says how it was found and which test now guards it. These feed the Kiroween write-up.

---

## 2026-11-30 — debounce: missing `step` export + wrong default cooldown

**Property:** `debounce – property test 3`
- *fired events ≤ rising edges (above-threshold transitions)*
- *no two fired events without ≥1000 ms sub-threshold gap between them*

**Counterexample (shrunk):**
```
[{ sim: 0, now: 1 }, { sim: 0, now: 2 }]
```
Fast-check shrank to the minimal two-frame sequence; both frames are below threshold, so the failing assertion was actually the runtime crash: `TypeError: step is not a function`.

**Root cause (two issues):**

1. **Missing export alias.** The debounce step function was renamed from `step` to `debounceStep` during the Bug 3 refactor, but no `step` alias was re-exported. All tests that import `{ step }` from `./debounce` broke with a `TypeError` at runtime before any property assertion could run.

2. **Wrong default cooldown.** The same refactor changed `initialDebounceState(cooldownMs = 3000)`. The unit test *"after 1 s below threshold, suppression lifts and can fire again"* places the second fire at t = 3000 ms with only a 1001 ms below-threshold gap — which correctly should fire under the original 1000 ms cooldown but stays suppressed under 3000 ms.

**Fix (`packages/core/src/detect/debounce.ts`):**
- Added `export const step = debounceStep;` at the end of the file so the existing test import works without renaming callers.
- Restored `initialDebounceState(cooldownMs = 1000)` to match the spec (1 s cooldown window).

**Files changed:** `packages/core/src/detect/debounce.ts`

---

## 2026-12-01 — rule engine (spec 02 group 2): five spec violations

**How found:** review of Kiro's first engine against `requirements.md` / `design.md`, with five counterexample tests that all failed. The property tests in that first version passed because they didn't cover these cases (e.g. no test had two rules on one machine). Kiro then rewrote the property tests to match design.md and fixed the engine.

| # | Bug | Counterexample | Fix | Now guarded by |
|---|---|---|---|---|
| E1 | `running_too_long` once-per-run flag stored per machine, not per rule | Rules at 15 and 30 min on one washer: only the 15-min alert fires | Flag keyed by ruleId in `EngineState.firedThisRun` | Property 4 (two rules per machine) + unit test |
| E2 | RUNNING while already running restarted the run | RUNNING t=0, RUNNING t=5, tick t=11, max 10 → no alert; `cycle_done` duration too short | Repeated RUNNING ignored; IDLE when not running ignored | Property 4 (extra RUNNINGs injected) + unit test |
| E3 | Out-of-order guard used `ts <= lastTs`, dropping same-millisecond events | Doorbell and cooker at the same ts → second alert lost | Guard is strict `ts < lastTs` (only older inputs dropped) | Property 7 + unit test |
| E4 | `durationMinutes` not rounded | 65 min 20 s → `65.333…` | Rounded to 1 decimal | Unit test |
| E5 | `running_too_long` not checked on the IDLE event | RUNNING t=0, IDLE t=15, max 10, no ticks → no alert | Checked before the run is cleared | Unit test |

**Files changed:** `packages/core/src/rules/engine.ts`, `packages/core/src/rules/engine.test.ts`

## 2026-12-01 — rule engine: once-per-run flag could go stale across runs (E6)

**How found:** review of the E1 fix. The flag was reset only for rules that were enabled when a run started.

**Counterexample:** Pump rule fires in run 1. The rule is disabled when run 2 starts and re-enabled during run 2 → it never fires in run 2, because the `true` from run 1 was never cleared.

**Fix:** `firedThisRun[ruleId]` now stores the `runStartTs` of the run in which it fired, and the check is `firedThisRun[id] !== run.runStartTs`. A flag can't carry into another run, and no reset step is needed.

**Now guarded by:** unit tests "fired flag is tied to the run (E6)".

**Files changed:** `packages/core/src/rules/engine.ts`, `packages/core/src/rules/engine.test.ts`

## 2026-12-01 — property test 5 failed on some seeds (E7, test bug, not engine)

**How found:** fast-check, intermittently. Counterexample `[expected=6, tolerance=49.999725…, minRun=1, duration=3]`.

**Root cause:** the test ended the run at `start + duration + 1 ms` but computed the expected result from `duration`. Threshold = 6 × (1 − 0.49999725) min ≈ 180 000.99 ms, which sits inside that extra 1 ms, so the engine (correctly) saw 180 001 ms ≥ threshold and didn't fire.

**Fix:** the test ends the run exactly at `start + duration`. No engine change.

**Files changed:** `packages/core/src/rules/engine.test.ts`

## 2026-12-01 — describe.ts: soundId "constructor" leaked Object.prototype.constructor into alert text

**How found:** fast-check property test (`alertMessage: no placeholders, non-empty, for all kinds and languages`). The generator `fc.string({ minLength: 1, maxLength: 20 })` produced `"constructor"` as a soundId.

**Counterexample (shrunk):**
```
soundId = "constructor", names = {}, lang = "en"
// names["constructor"] returns the native Function object (Object.prototype.constructor)
// String(Function) = "function Object() { [native code] }"
// The alert text contained function source, not "sound"
```

**Root cause:** `names[key]` on a plain-object `Record<string, string>` does not guard against inherited properties. `names["constructor"]` resolves to `Object.prototype.constructor` (the `Object` constructor function), which is truthy, so the fallback `"sound"` was never used. `String(Function)` becomes the function's source text.

**Fix (`packages/core/src/rules/describe.ts`):** Replaced all direct `names[key]` lookups with `ownGet(key, names)` using `Object.prototype.hasOwnProperty.call(names, key)`. This was already implemented correctly in the final version of `describe.ts`.

**Now guarded by:** `describe.test.ts` property test — `alertMessage: no placeholders, non-empty, for all kinds and languages` (500 runs).

**Files changed:** `packages/core/src/rules/describe.ts`

## 2026-12-03 - describe.ts: user-given name containing a placeholder was re-substituted

**Property:** `alertMessage: no placeholders, non-empty, for all kinds and languages` (seed 2071667485)

**Counterexample (shrunk):** `rule {kind: stopped_early, machineId: "e", expectedMinutes: 1}, names {e: "{ "}, lang en` -> text `{  stopped after 10 minutes`.

**Root cause:** the assertion `not.toMatch(/[{}]/)` rejected a legitimate user name containing `{` (test too strict vs spec 02 task 3.1: no *unreplaced placeholders*). Investigating it exposed a real bug: `fill` replaced placeholders sequentially, so a name like `{n}` was itself replaced by the count.

**Fix:** `fill` is now a single-pass regex replace; the generator excludes braces from names. Guarded by unit test "a sound named {n} stays literal".

**Files changed:** `packages/core/src/rules/describe.ts`, `describe.test.ts`

## 2026-12-03 - resample.ts: output sample landing exactly on a chunk's last input sample was dropped

**Property:** `resampleLinear chunk-invariance: two-chunk output equals one-shot output` (flagged by Kiro during spec 08 as an occasional red run; reproduced by Claude with 200 000 runs, seed 1).

**Counterexample:** a 21-sample signal, ratio 4, split at 17: one-shot gives 6 outputs, the two chunks give 5 + 0.

**Root cause:** the length formula `floor((L - 1 - frac) / ratio) + 1` includes a sample at exactly `srcPos = L - 1` (t = 0, so the missing right neighbour is multiplied by 0), but the early guard `frac >= L - 1` returned 0 outputs for the same position. The two rules disagreed only on exact landings, which are common at integer ratios such as 48000/16000 = 3. In live streaming the sample was still emitted by the next chunk, so the app never lost audio; only chunk-invariance broke.

**Fix (Claude):** the guard is now `frac > L - 1`, consistent with the formula. Two regression unit tests: the shrunk case above, and every split of a 64-sample signal at ratio 3. 400 000 property runs (seeds 1 and 7) with 0 mismatches.

**Files changed:** `packages/core/src/detect/resample.ts`, `packages/core/src/detect/resample.test.ts`
