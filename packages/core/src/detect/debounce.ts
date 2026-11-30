/**
 * Pure state machine for sound-detection debouncing.
 *
 * Rules (Req 3.2, 3.3):
 *  - Requires 2 consecutive frames at or above `threshold` to fire.
 *  - After firing, suppresses further fires until similarity has stayed
 *    **below** threshold for at least 1 000 ms.
 */

export interface DebounceState {
  /** Number of consecutive frames where sim >= threshold. */
  consecutiveAbove: number;
  /** Whether we are currently in the suppression window post-fire. */
  suppressed: boolean;
  /**
   * Timestamp (ms) when the last unbroken run of below-threshold frames
   * started.  `null` when the current frame is at or above threshold.
   */
  belowSince: number | null;
}

/** Returns a fresh initial state. */
export function initialDebounceState(): DebounceState {
  return {
    consecutiveAbove: 0,
    suppressed: false,
    belowSince: null,
  };
}

/**
 * Advance the state machine by one frame.
 *
 * @param state     Current state (not mutated).
 * @param sim       Cosine similarity for this frame [−1, 1].
 * @param threshold Minimum similarity to count as "above".
 * @param now       Current wall-clock time in milliseconds.
 * @returns         Next state and whether a detection event fired.
 */
export function step(
  state: DebounceState,
  sim: number,
  threshold: number,
  now: number,
): { state: DebounceState; fired: boolean } {
  const above = sim >= threshold;

  if (above) {
    // ── Frame is above threshold ────────────────────────────────────────────
    const nextConsecutive = state.consecutiveAbove + 1;

    // Check whether suppression should be lifted.
    // (belowSince is null here because we're above; suppression check uses the
    //  previous belowSince — but once we're above, belowSince resets to null,
    //  so the gap can't be measured from an above-frame.  We only lift
    //  suppression when we confirm the gap from below frames.)
    const fired =
      !state.suppressed &&
      nextConsecutive === 2; // exactly the 2nd consecutive frame

    return {
      state: {
        consecutiveAbove: nextConsecutive,
        suppressed: fired ? true : state.suppressed,
        belowSince: null, // above-threshold frame resets the below-run
      },
      fired,
    };
  } else {
    // ── Frame is below threshold ────────────────────────────────────────────
    const belowSince = state.belowSince ?? now; // start of this below-run

    // Lift suppression once below-threshold gap ≥ 1 000 ms.
    const suppressed =
      state.suppressed && now - belowSince < 1000;

    return {
      state: {
        consecutiveAbove: 0,
        suppressed,
        belowSince,
      },
      fired: false,
    };
  }
}
