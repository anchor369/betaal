/**
 * Largest lag (ms) for which a late event is still passed to the rule engine.
 */
export const MAX_LAG_MS = 10_000

/**
 * Turns an event into an input the rule engine will accept, or `null`.
 *
 * Why: `step()` ignores any input with `ts < state.lastTs`. With several
 * phones, Broadcast delay, the brain's own 15 s ticks and clock skew make
 * remote events regularly arrive with `ts < lastTs`. Clamping `ts` up to
 * `engineLastTs` lets `step()` count them, because it accepts `ts == lastTs`.
 *
 * - `event.ts < engineLastTs - maxLagMs`: stale, returns `null`
 *   (timeline only, no live alert).
 * - otherwise: returns a COPY with `ts = max(event.ts, engineLastTs)`.
 *   An event with `ts === engineLastTs - maxLagMs` is not stale.
 *
 * Cost: a clamped event moves by at most `maxLagMs`, so a machine run
 * duration can be off by up to `maxLagMs`. This is accepted.
 *
 * `engineLastTs` is `EngineState.lastTs` (0 before the first input, so every
 * event passes then). The input is never mutated and all fields other than
 * `ts` are unchanged. The function does not validate: the web layer must drop
 * events with a non-finite `ts` before calling (with NaN it returns a copy
 * with NaN).
 */
export function toEngineInput<E extends { ts: number }>(
  event: E,
  engineLastTs: number,
  maxLagMs: number = MAX_LAG_MS,
): E | null {
  if (event.ts < engineLastTs - maxLagMs) return null
  return { ...event, ts: Math.max(event.ts, engineLastTs) }
}
