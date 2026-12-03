# Brief: spec 09 Routine Guardian core (for Kiro)

Betaal hears what happens and also notices what does **not** happen. A routine says "one of these
sounds should be heard by this time of day" (for example "Amma's morning cooking: cooker whistle
or kettle by 9:00"). If none is heard by then, the family gets one alert that day, on their phones.
Unacknowledged urgent alerts can also be escalated to the family after N minutes.

The web runtime is already built (`apps/web/src/alerts/useGuardianRunner.ts`, `dash/Guardian.tsx`)
against a stand-in, `apps/web/src/lib/guardian.ts`. This spec moves the pure decisions into core
with property tests, with **the same API**, so the web layer switches by changing one import.

## Scope

- New `packages/core/src/guardian/guardian.ts` (+ `guardian.test.ts`, `index.ts`), re-exported
  from `packages/core/src/index.ts`.
- Pure TypeScript: no clock, no I/O, no browser APIs, inputs never mutated.
- Do not touch `apps/web` or `supabase`.

## API (copy exactly; see the stand-in for reference behaviour)

```ts
export interface Routine { id: string; label: string; soundIds: string[]; by: number; days: number[]; on: boolean }
export interface Escalation { on: boolean; afterMin: number }
export const DEFAULT_ESCALATION: Escalation // { on: false, afterMin: 5 }
export type RoutineState = 'off' | 'not_today' | 'waiting' | 'done' | 'missed'

export function routineState(r: Routine, heardToday: number[], nowMin: number, weekday: number): RoutineState
export function suggestDeadline(firstTimes: number[], marginMin?: number /* 45 */, minDays?: number /* 3 */): number | null
export function firstTimesPerDay(tsList: number[], tzOffsetMin: number): number[]
export function escalationDue(
  a: { severity: 'critical' | 'warning' | 'info' | 'success'; ts: number; acknowledged: boolean; escalated: boolean },
  now: number,
  e: Escalation,
): boolean
```

Times of day are minutes after local midnight (0..1439). Weekdays: 0 = Sunday. `days: []` = every day.

## Rules

- `routineState`: `off` if `!on` or no sounds; `not_today` if `days` is non-empty and excludes
  `weekday`; `done` if any heard minute is `<= nowMin`; otherwise `missed` if `nowMin >= by`,
  else `waiting`.
- `suggestDeadline`: drop non-finite and out-of-range values; `null` if fewer than `minDays`
  remain; else take the 75th percentile (nearest rank), add `marginMin`, round **up** to a
  multiple of 15, cap at 23:45 (1425).
- `firstTimesPerDay`: one value per local day (shift by `tzOffsetMin`): the minute of the day's
  earliest timestamp. Order of input does not matter.
- `escalationDue`: false if off, acknowledged, already escalated, or severity is info/success;
  else true iff `now - ts >= max(1, afterMin) * 60000`.

## Properties (fast-check 4, `Math.fround` on every `fc.float` bound)

1. `routineState` returns `done` whenever some heard minute `m` satisfies `windowStart(r) <= m <= nowMin` (on, applicable day; see the watch-window addendum).
2. Monotonic in time: for a fixed routine and heard list, as `nowMin` grows the state never goes
   from `missed`/`done` back to `waiting`.
3. `missed` only when `nowMin >= by` and no heard minute ≤ `nowMin`.
4. `suggestDeadline` is a multiple of 15, ≥ min(minimum valid input, 1425), ≤ 1425, and independent of
   input order; `null` iff fewer than `minDays` valid values.
5. Adding a later first-time never lowers the suggestion (monotone in the data).
6. `firstTimesPerDay` returns one value per distinct local day, each in 0..1439, and each equals
   the minimum over that day's timestamps; permutation invariant.
7. `escalationDue` is false for acknowledged or escalated alerts and for info/success; for others
   it is monotone in `now` (once true, stays true for later `now`).
8. No function mutates its inputs.

## Tasks shape

One group per module function set: (1) routineState + properties 1–3, (2) suggestDeadline +
firstTimesPerDay + properties 4–6, (3) escalationDue + property 7, (4) exports + full
`npm test --workspace packages/core` and `npm run typecheck --workspace packages/core`.

## Addendum (Dec 4): watch window

Found on real phones: a doorbell at 3:14 AM marked an evening routine "done". A routine now has an optional start:

- `Routine.from?: number` — minutes after midnight; only hearings from this time count.
- `DEFAULT_WINDOW_MIN = 180` and `windowStart(r)`: `from` when it is a finite number in `[0, by)`, else `max(0, by - 180)`.
- `countedHearings(r, heardToday, nowMin)`: hearings `m` with `windowStart(r) <= m <= nowMin`.
- `routineState` counts only `countedHearings` (otherwise unchanged).

Extra properties: (9) a hearing before `windowStart(r)` never changes the state; (10) `windowStart(r) < r.by` whenever `r.by > 0`, and `windowStart(r) >= 0`.
