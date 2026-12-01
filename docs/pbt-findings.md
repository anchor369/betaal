# Property-Based Test Findings

Bugs surfaced by fast-check property tests during development. These feed the Kiroween write-up.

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

## 2026-12-01 — engine: running_too_long once-per-run tracked per machine (should be per rule)

**Bug:** E1  
**Property:** Property 4 (once per run) — extended to two rules on same machine  
**Counterexample:** Two `running_too_long` rules (15 min, 30 min) on the same machine. After the 15-min rule fires and sets `alreadyFiredTooLong = true` on the machine, the 30-min rule never fires because it reads the same flag.  
**Root cause:** `alreadyFiredTooLong` was stored on `MachineRunState` (keyed by machineId). The design requires `firedThisRun: Record<ruleId, boolean>` on `EngineState`.  
**Fix:** Moved per-run firing flag to `EngineState.firedThisRun[ruleId]`. Removed `alreadyFiredTooLong` from `MachineRunState`. On RUNNING: clear `firedThisRun` for all `running_too_long` rules targeting that machine.  
**Files changed:** `packages/core/src/rules/engine.ts`

## 2026-12-01 — engine: duplicate RUNNING resets run start time

**Bug:** E2  
**Property:** Property 4 (once per run) — with extra RUNNING events injected  
**Counterexample:** RUNNING at t=0, RUNNING again at t=5min, tick at t=11min with maxMinutes=10. Expected: fires (run started at 0, 11min elapsed). Actual: doesn't fire (run was reset to start at 5min, only 6min elapsed).  
**Root cause:** The RUNNING branch unconditionally overwrote `machineRuns[machineId]`, resetting `runStartTs` even when the machine was already running.  
**Fix:** Added `if (prevRun.isRunning) skip` guard in the RUNNING branch.  
**Files changed:** `packages/core/src/rules/engine.ts`

## 2026-12-01 — engine: out-of-order guard incorrectly loosened to strict `<`

**Bug:** E3 (regression)  
**Property:** Property 7 (`step returns same state and empty alerts for ts <= lastTs`) + unit test `event with same ts as lastTs is ignored`  
**Counterexample (shrunk by fast-check):** `[lastTs=1, event{kind:"tick",ts=2}, rules=[]]` — the state returned when `ts === lastTs` had an extra `firedThisRun: {}` field, proving a new state object was constructed instead of returning the original reference.  
**Root cause:** The diff changed `if (input.ts <= state.lastTs)` to `if (input.ts < state.lastTs)`, allowing same-timestamp events through. Requirement 2.7 (and both tests) specify that `ts <= lastTs` must be rejected.  
**Fix:** Reverted guard to `if (input.ts <= state.lastTs)`.  
**Files changed:** `packages/core/src/rules/engine.ts`

## 2026-12-01 — engine: durationMinutes not rounded in alert data

**Bug:** E4  
**Property:** Unit test for durationMinutes rounding  
**Counterexample:** Run of 65 min 20 sec (3920000 ms). `3920000 / 60000 = 65.33333...`. Alert data contains `65.33333...` instead of `65.3`.  
**Root cause:** `durationMs / 60_000` used directly in alert data without rounding.  
**Fix:** `Math.round(durationMs / 60_000 * 10) / 10` in all three places that emit `durationMinutes`.  
**Files changed:** `packages/core/src/rules/engine.ts`

## 2026-12-01 — engine: running_too_long not checked on IDLE event

**Bug:** E5  
**Property:** Unit test for running_too_long on IDLE  
**Counterexample:** RUNNING at t=0, IDLE at t=15min with maxMinutes=10 and no intermediate ticks. Expected: fires. Actual: doesn't fire (the IDLE branch only checks stopped_early/cycle_done, not running_too_long).  
**Root cause:** The design says "on every input (incl. tick): evaluate running_too_long for active runs." The IDLE branch did not include this check.  
**Fix:** Added running_too_long check at the start of the IDLE branch (before stopped_early/cycle_done/clearing the run).  
**Files changed:** `packages/core/src/rules/engine.ts`
