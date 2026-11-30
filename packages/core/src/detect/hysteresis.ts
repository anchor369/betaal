/**
 * Hysteresis state machine for motion detection (Req 4.3, 4.4).
 *
 * Rules:
 *  - Switches from IDLE → RUNNING only after `rms > onThreshold` has been
 *    true continuously for `onHoldMs` milliseconds (default 3 000 ms).
 *  - Switches from RUNNING → IDLE only after `rms < offThreshold` has been
 *    true continuously for `offHoldMs` milliseconds (default 5 000 ms).
 *  - If the signal reverses before the hold time elapses, `candidateSince`
 *    is reset to null, and the timer restarts on the next qualifying sample.
 */

export type MotionState = 'IDLE' | 'RUNNING';

export interface HysteresisConfig {
  /** RMS level above which a transition to RUNNING is desired. */
  onThreshold: number;
  /** RMS level below which a transition to IDLE is desired. */
  offThreshold: number;
  /** Milliseconds the signal must remain above onThreshold before switching to RUNNING. */
  onHoldMs: number;
  /** Milliseconds the signal must remain below offThreshold before switching to IDLE. */
  offHoldMs: number;
}

export interface HysteresisState {
  /** Current motion state. */
  current: MotionState;
  /**
   * Timestamp (ms) when the current candidate condition first became true.
   * null when no candidate transition is in progress.
   */
  candidateSince: number | null;
}

/** Returns a fresh initial state. */
export function initialHysteresisState(): HysteresisState {
  return {
    current: 'IDLE',
    candidateSince: null,
  };
}

/**
 * Advance the hysteresis state machine by one RMS observation.
 *
 * @param state  Current state (not mutated).
 * @param rms    Current RMS value.
 * @param now    Current wall-clock time in milliseconds.
 * @param cfg    Hysteresis configuration.
 * @returns      Next state.
 */
export function step(
  state: HysteresisState,
  rms: number,
  now: number,
  cfg: HysteresisConfig,
): HysteresisState {
  const { current, candidateSince } = state;

  if (current === 'IDLE') {
    // Trying to transition to RUNNING
    if (rms > cfg.onThreshold) {
      // Signal is above threshold — start or continue the hold timer.
      const since = candidateSince ?? now;
      if (now - since >= cfg.onHoldMs) {
        // Hold time elapsed → switch to RUNNING.
        return { current: 'RUNNING', candidateSince: null };
      }
      return { current: 'IDLE', candidateSince: since };
    } else {
      // Signal dropped back below threshold — reset.
      return { current: 'IDLE', candidateSince: null };
    }
  } else {
    // current === 'RUNNING'
    // Trying to transition to IDLE
    if (rms < cfg.offThreshold) {
      // Signal is below threshold — start or continue the hold timer.
      const since = candidateSince ?? now;
      if (now - since >= cfg.offHoldMs) {
        // Hold time elapsed → switch to IDLE.
        return { current: 'IDLE', candidateSince: null };
      }
      return { current: 'RUNNING', candidateSince: since };
    } else {
      // Signal rose back above threshold — reset.
      return { current: 'RUNNING', candidateSince: null };
    }
  }
}
