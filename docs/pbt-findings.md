# Property-Based Test Findings

Bugs surfaced by fast-check property tests during development. These feed the Kiroween write-up.

---

## 2025-07-28 — debounce: missing `step` export + wrong default cooldown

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
