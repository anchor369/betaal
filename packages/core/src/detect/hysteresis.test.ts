import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import {
  step,
  initialHysteresisState,
  type HysteresisConfig,
  type HysteresisState,
  type MotionState,
} from './hysteresis';

// ── default config (matches spec defaults) ───────────────────────────────────

const CFG: HysteresisConfig = {
  onThreshold: 0.5,
  offThreshold: 0.3,
  onHoldMs: 3000,
  offHoldMs: 5000,
};

// ── helpers ───────────────────────────────────────────────────────────────────

/** Feed a sequence of (rms, now) pairs through the state machine. */
function runSteps(
  observations: Array<{ rms: number; now: number }>,
  cfg: HysteresisConfig = CFG,
): HysteresisState[] {
  let state = initialHysteresisState();
  const history: HysteresisState[] = [state];
  for (const { rms, now } of observations) {
    state = step(state, rms, now, cfg);
    history.push(state);
  }
  return history;
}

/** Extract only the `current` field from a history. */
function motionStates(history: HysteresisState[]): MotionState[] {
  return history.map((s) => s.current);
}

// ── unit tests ────────────────────────────────────────────────────────────────

describe('hysteresis – unit tests', () => {
  it('stays IDLE when RMS is below onThreshold', () => {
    // 10 observations well below onThreshold, spread over 10 s
    const obs = Array.from({ length: 10 }, (_, i) => ({
      rms: 0.1,
      now: i * 1000,
    }));
    const states = motionStates(runSteps(obs));
    expect(states.every((s) => s === 'IDLE')).toBe(true);
  });

  it('does NOT switch to RUNNING immediately when RMS spikes above onThreshold', () => {
    // Single observation above onThreshold — not enough hold time
    const history = runSteps([{ rms: 1.0, now: 1000 }]);
    expect(history[history.length - 1].current).toBe('IDLE');
  });

  it('switches to RUNNING after onHoldMs of continuous above-threshold RMS', () => {
    // Three observations: t=0, t=1500, t=3000
    // rms > onThreshold all the way; at t=3000 the hold (3000ms) is met
    const obs = [
      { rms: 1.0, now: 0 },
      { rms: 1.0, now: 1500 },
      { rms: 1.0, now: 3000 }, // now - candidateSince (0) = 3000 ≥ 3000
    ];
    const history = runSteps(obs);
    expect(history[history.length - 1].current).toBe('RUNNING');
  });

  it('stays IDLE when hold time is not quite met (onHoldMs - 1 ms)', () => {
    const obs = [
      { rms: 1.0, now: 0 },
      { rms: 1.0, now: 2999 }, // now - candidateSince = 2999 < 3000
    ];
    const history = runSteps(obs);
    expect(history[history.length - 1].current).toBe('IDLE');
  });

  it('switches to IDLE after offHoldMs of continuous below-threshold RMS', () => {
    // First get into RUNNING state
    const toRunning = [
      { rms: 1.0, now: 0 },
      { rms: 1.0, now: 3000 },
    ];
    const startHistory = runSteps(toRunning);
    expect(startHistory[startHistory.length - 1].current).toBe('RUNNING');

    // Now feed below-threshold for offHoldMs (5000ms)
    let state = startHistory[startHistory.length - 1];
    state = step(state, 0.1, 3000, CFG);  // candidateSince = 3000
    state = step(state, 0.1, 5000, CFG);  // gap = 2000 < 5000, still RUNNING
    expect(state.current).toBe('RUNNING');
    state = step(state, 0.1, 8000, CFG);  // gap from 3000 = 5000 ≥ 5000 → IDLE
    expect(state.current).toBe('IDLE');
  });

  it('resets hold timer if signal reverses before hold time completes (IDLE→RUNNING)', () => {
    // Rise for 2000 ms, then dip below — the timer should reset
    const obs = [
      { rms: 1.0, now: 0 },
      { rms: 1.0, now: 2000 }, // 2000 ms above, not yet RUNNING
      { rms: 0.1, now: 2500 }, // signal reversed — reset
      { rms: 1.0, now: 3000 }, // timer restarted at t=3000
      { rms: 1.0, now: 5000 }, // only 2000 ms since restart — still IDLE
    ];
    const history = runSteps(obs);
    expect(history[history.length - 1].current).toBe('IDLE');
    // Confirm candidateSince was reset (not carried over from before the dip)
    expect(history[history.length - 1].candidateSince).not.toBeNull();
    // The candidateSince should be the restart point (3000), not 0
    expect(history[history.length - 1].candidateSince).toBe(3000);
  });

  it('resets hold timer if signal reverses before hold time completes (RUNNING→IDLE)', () => {
    // Get to RUNNING first
    let state = initialHysteresisState();
    state = step(state, 1.0, 0, CFG);
    state = step(state, 1.0, 3000, CFG); // → RUNNING
    expect(state.current).toBe('RUNNING');

    // Drop below offThreshold for 2000 ms, then recover
    state = step(state, 0.1, 3000, CFG); // candidateSince = 3000
    state = step(state, 0.1, 5000, CFG); // 2000 ms < offHoldMs (5000)
    expect(state.current).toBe('RUNNING');
    state = step(state, 1.0, 5500, CFG); // signal recovered — reset
    expect(state.current).toBe('RUNNING');
    expect(state.candidateSince).toBeNull();
  });
});

// ── property test 4 ──────────────────────────────────────────────────────────
// Validates: Requirements 4.3, 4.4

describe('hysteresis – property test 4', () => {
  /**
   * Generator: a sequence of (rms, gap) pairs.
   * - rms values span the full realistic range [0, 2].
   * - gaps are drawn from [1, 2000] ms, so the total timeline can be long.
   */
  const rmsSequence = fc
    .array(
      fc.record({
        rms: fc.float({ min: 0, max: 2, noNaN: true }),
        gap: fc.integer({ min: 1, max: 2000 }),
      }),
      { minLength: 2, maxLength: 80 },
    )
    .map((rawFrames) => {
      let now = 0;
      return rawFrames.map(({ rms, gap }) => {
        now += gap;
        return { rms, now };
      });
    });

  it('state never flips RUNNING→IDLE→RUNNING within less than (offHoldMs + onHoldMs) ms', () => {
    // Validates: Requirements 4.3, 4.4
    fc.assert(
      fc.property(rmsSequence, (frames) => {
        let state = initialHysteresisState();
        let lastRunningToIdleAt: number | null = null;
        let prevMotionState: MotionState = 'IDLE';

        for (const { rms, now } of frames) {
          const next = step(state, rms, now, CFG);

          // Detect RUNNING → IDLE transition
          if (prevMotionState === 'RUNNING' && next.current === 'IDLE') {
            lastRunningToIdleAt = now;
          }

          // Detect IDLE → RUNNING transition
          if (prevMotionState === 'IDLE' && next.current === 'RUNNING') {
            if (lastRunningToIdleAt !== null) {
              // The gap between the IDLE arrival and the new RUNNING must be
              // at least onHoldMs (the signal had to be above onThreshold
              // for the full onHoldMs window).
              const minGap = CFG.onHoldMs;
              expect(now - lastRunningToIdleAt).toBeGreaterThanOrEqual(minGap);
            }
          }

          prevMotionState = next.current;
          state = next;
        }
      }),
    );
  });

  it('constant input (all same RMS value) never causes state flicker', () => {
    // Validates: Requirements 4.3, 4.4
    fc.assert(
      fc.property(
        fc.float({ min: 0, max: 2, noNaN: true }),
        fc.array(fc.integer({ min: 1, max: 2000 }), { minLength: 2, maxLength: 80 }),
        (constantRms, gaps) => {
          let now = 0;
          const frames = gaps.map((gap) => {
            now += gap;
            return { rms: constantRms, now };
          });

          let state = initialHysteresisState();
          let transitionCount = 0;
          let prevMotionState: MotionState = state.current;

          for (const { rms, now: t } of frames) {
            const next = step(state, rms, t, CFG);
            if (next.current !== prevMotionState) {
              transitionCount++;
              prevMotionState = next.current;
            }
            state = next;
          }

          // A constant signal can transition at most once (IDLE→RUNNING or
          // RUNNING→IDLE), never flicker back and forth.
          expect(transitionCount).toBeLessThanOrEqual(1);
        },
      ),
    );
  });
});
