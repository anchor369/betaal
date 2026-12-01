/**
 * Pure state machine for sound-detection debouncing.
 *
 * Rules:
 *  - Requires 2 consecutive frames at or above `threshold` to fire.
 *  - After firing, suppresses further fires until `cooldownMs` milliseconds
 *    have elapsed since the last fired event.
 *
 * Bug 3: cooldown is now per-sound (passed as parameter) instead of a
 * hardcoded 1000ms window based on below-threshold duration.
 */

export interface DebounceState {
  /** Number of consecutive frames where sim >= threshold. */
  consecutiveAbove: number;
  /** Whether we are currently in the cooldown window post-fire. */
  suppressed: boolean;
  /**
   * Timestamp (ms) when the last unbroken run of below-threshold frames
   * started.  `null` when the current frame is at or above threshold.
   * @deprecated Use `lastFiredAt` for cooldown logic.
   */
  belowSince: number | null;
  /** Cooldown duration in milliseconds. */
  cooldownMs: number;
  /** Timestamp (ms) of the last fired event, or null if never fired. */
  lastFiredAt: number | null;
}

/** Returns a fresh initial state. */
export function initialDebounceState(cooldownMs = 1000): DebounceState {
  return {
    consecutiveAbove: 0,
    suppressed: false,
    belowSince: null,
    cooldownMs,
    lastFiredAt: null,
  };
}

export type DebounceReason = 'fired' | 'below' | 'margin' | 'cooldown' | 'confirming';

/**
 * Advance the state machine by one frame.
 *
 * @param state      Current state (not mutated).
 * @param sim        Cosine similarity for this frame [−1, 1].
 * @param threshold  Minimum similarity to count as "above".
 * @param now        Current wall-clock time in milliseconds.
 * @param cooldownMs Cooldown in ms (overrides state.cooldownMs when provided).
 * @returns          Next state, whether a detection event fired, and the reason.
 */
export function debounceStep(
  state: DebounceState,
  sim: number,
  threshold: number,
  now: number,
  cooldownMs?: number,
): { state: DebounceState; fired: boolean; reason: DebounceReason } {
  const effectiveCooldown = cooldownMs ?? state.cooldownMs;
  const above = sim >= threshold;

  if (above) {
    const nextConsecutive = state.consecutiveAbove + 1;

    if (nextConsecutive < 2) {
      // First consecutive frame above — waiting for confirmation
      return {
        state: {
          ...state,
          consecutiveAbove: nextConsecutive,
          belowSince: null,
        },
        fired: false,
        reason: 'confirming',
      };
    }

    // 2nd+ consecutive frame above threshold
    // Check cooldown
    const inCooldown =
      state.suppressed &&
      state.lastFiredAt !== null &&
      now - state.lastFiredAt < effectiveCooldown;

    if (inCooldown) {
      return {
        state: {
          ...state,
          consecutiveAbove: nextConsecutive,
          belowSince: null,
        },
        fired: false,
        reason: 'cooldown',
      };
    }

    // Fire on exactly the 2nd consecutive frame (and not in cooldown)
    const fired = nextConsecutive === 2;

    return {
      state: {
        ...state,
        consecutiveAbove: nextConsecutive,
        suppressed: fired ? true : state.suppressed,
        lastFiredAt: fired ? now : state.lastFiredAt,
        belowSince: null,
        cooldownMs: effectiveCooldown,
      },
      fired,
      reason: fired ? 'fired' : 'cooldown',
    };
  } else {
    // Frame is below threshold
    const belowSince = state.belowSince ?? now;

    // Lift suppression once cooldown has elapsed since the last fire
    const suppressed =
      state.suppressed &&
      state.lastFiredAt !== null &&
      now - state.lastFiredAt < effectiveCooldown;

    return {
      state: {
        consecutiveAbove: 0,
        suppressed,
        belowSince,
        cooldownMs: effectiveCooldown,
        lastFiredAt: state.lastFiredAt,
      },
      fired: false,
      reason: 'below',
    };
  }
}

/** Alias for {@link debounceStep} — used by tests and legacy callers. */
export const step = debounceStep;
