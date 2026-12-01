import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { debounceStep, initialDebounceState, type DebounceState } from './debounce';

// ── helpers ───────────────────────────────────────────────────────────────────

const THRESHOLD = 0.8;
const DEFAULT_COOLDOWN = 3000;

/** Run a sequence of (sim, now) pairs through the state machine. */
function runFrames(
  frames: Array<{ sim: number; now: number }>,
  cooldownMs = DEFAULT_COOLDOWN,
): { fired: boolean; state: DebounceState; reason: string }[] {
  let state = initialDebounceState(cooldownMs);
  return frames.map(({ sim, now }) => {
    const result = debounceStep(state, sim, THRESHOLD, now, cooldownMs);
    state = result.state;
    return result;
  });
}

/** Count fired events from a results array. */
function firedCount(results: { fired: boolean }[]): number {
  return results.filter((r) => r.fired).length;
}

// ── unit tests ────────────────────────────────────────────────────────────────

describe('debounce – unit tests', () => {
  it('single frame above threshold does NOT fire', () => {
    const results = runFrames([{ sim: 0.9, now: 0 }]);
    expect(results[0].fired).toBe(false);
  });

  it('two consecutive frames above threshold DO fire on the second', () => {
    const results = runFrames([
      { sim: 0.9, now: 0 },
      { sim: 0.9, now: 500 },
    ]);
    expect(results[0].fired).toBe(false);
    expect(results[1].fired).toBe(true);
  });

  it('after firing, does NOT fire again immediately (suppression active)', () => {
    const results = runFrames([
      { sim: 0.9, now: 0 },
      { sim: 0.9, now: 500 },    // fires
      { sim: 0.9, now: 600 },    // still above – should NOT fire (cooldown)
      { sim: 0.9, now: 700 },
    ]);
    expect(results[1].fired).toBe(true);
    expect(results[2].fired).toBe(false);
    expect(results[3].fired).toBe(false);
  });

  it('after firing, does NOT fire again even after going below threshold for <cooldown', () => {
    // Using cooldownMs=3000: gap of 500ms is less than cooldown
    const results = runFrames([
      { sim: 0.9, now: 0 },
      { sim: 0.9, now: 500 },    // fires
      { sim: 0.1, now: 1000 },   // below, but gap = 500 ms < 3000 ms cooldown
      { sim: 0.9, now: 1500 },
      { sim: 0.9, now: 1700 },   // 2 consecutive above, but still in cooldown
    ]);
    expect(results[1].fired).toBe(true);
    expect(firedCount(results.slice(2))).toBe(0);
  });

  it('after cooldown elapses, suppression lifts and can fire again', () => {
    // Use cooldownMs=1000 so the test doesn't need 3 s gaps
    const results = runFrames([
      { sim: 0.9, now: 0 },
      { sim: 0.9, now: 500 },    // fires at t=500
      { sim: 0.1, now: 1000 },   // below
      { sim: 0.1, now: 1600 },   // t - lastFiredAt = 1600 - 500 = 1100 >= 1000 → cooldown lifted
      { sim: 0.9, now: 2000 },   // 1st above after lift
      { sim: 0.9, now: 2500 },   // 2nd consecutive → fires again
    ], 1000);
    expect(results[1].fired).toBe(true);
    expect(results[5].fired).toBe(true);
    expect(firedCount(results)).toBe(2);
  });

  it('a below-threshold frame does not fire', () => {
    const results = runFrames([{ sim: 0.5, now: 0 }]);
    expect(results[0].fired).toBe(false);
  });

  it('interrupting the two-frame run resets the counter', () => {
    const results = runFrames([
      { sim: 0.9, now: 0 },    // 1 above
      { sim: 0.1, now: 500 },  // reset
      { sim: 0.9, now: 1000 }, // 1 above again
    ]);
    expect(firedCount(results)).toBe(0);
  });

  it('reason is confirming on first above frame', () => {
    const results = runFrames([{ sim: 0.9, now: 0 }]);
    expect(results[0].reason).toBe('confirming');
  });

  it('reason is fired on second consecutive above frame', () => {
    const results = runFrames([
      { sim: 0.9, now: 0 },
      { sim: 0.9, now: 100 },
    ]);
    expect(results[1].reason).toBe('fired');
  });

  it('reason is below when sim < threshold', () => {
    const results = runFrames([{ sim: 0.5, now: 0 }]);
    expect(results[0].reason).toBe('below');
  });

  it('reason is cooldown when in cooldown window after firing', () => {
    const results = runFrames([
      { sim: 0.9, now: 0 },
      { sim: 0.9, now: 100 },   // fires
      { sim: 0.9, now: 200 },   // 3rd consecutive, in cooldown
      { sim: 0.9, now: 300 },   // 4th, still in cooldown
    ]);
    expect(results[1].reason).toBe('fired');
    expect(results[2].reason).toBe('cooldown');
    expect(results[3].reason).toBe('cooldown');
  });
});

// ── property test generators ──────────────────────────────────────────────────

/**
 * Generator: a sequence of frames with explicit timestamps.
 *
 * - sim values are floats in [0, 1] (keeps the domain realistic).
 * - timestamps are strictly monotonically increasing, with gaps drawn from
 *   [1, 600] ms, so a sequence can reach a cooldown gap only after several frames.
 */
const frameSequence = fc
  .array(
    fc.record({
      sim: fc.float({ min: 0, max: 1, noNaN: true }),
      gap: fc.integer({ min: 1, max: 600 }),
    }),
    { minLength: 2, maxLength: 60 },
  )
  .map((rawFrames) => {
    let now = 0;
    return rawFrames.map(({ sim, gap }) => {
      now += gap;
      return { sim, now };
    });
  });

// ── property test 2: cooldown gap guarantee ───────────────────────────────────
// Validates: Bug 3

describe('debounce – property test 2 (cooldown gap guarantee)', () => {
  it('no two fired events are closer than cooldownMs ms apart', () => {
    const cooldownMs = 2000;
    fc.assert(
      fc.property(frameSequence, (frames) => {
        let state = initialDebounceState(cooldownMs);
        const firedTimes: number[] = [];

        for (const { sim, now } of frames) {
          const result = debounceStep(state, sim, THRESHOLD, now, cooldownMs);
          state = result.state;
          if (result.fired) {
            firedTimes.push(now);
          }
        }

        // Check no two consecutive fires are closer than cooldownMs
        for (let i = 1; i < firedTimes.length; i++) {
          expect(firedTimes[i] - firedTimes[i - 1]).toBeGreaterThanOrEqual(cooldownMs);
        }
      }),
      { numRuns: 1000 },
    );
  });
});

// ── property test 3: debounce independence ────────────────────────────────────
// Validates: Bugs 1, 3

describe('debounce – property test 3 (debounce independence)', () => {
  it('running debounceStep on state A never alters state B', () => {
    fc.assert(
      fc.property(
        frameSequence,
        frameSequence,
        (framesA, framesB) => {
          let stateA = initialDebounceState(2000);
          let stateB = initialDebounceState(2000);

          // Interleave processing: advance A through all its frames,
          // keep a snapshot of B before and after each A step
          type Tagged = (typeof framesA)[number] & { which: 'A' | 'B' };
          const allFrames: Tagged[] = [
            ...framesA.map((f): Tagged => ({ ...f, which: 'A' })),
            ...framesB.map((f): Tagged => ({ ...f, which: 'B' })),
          ]
            .sort((x, y) => x.now - y.now);

          for (const frame of allFrames) {
            if (frame.which === 'A') {
              // Snapshot B before advancing A
              const snapB = { ...stateB };

              const resultA = debounceStep(stateA, frame.sim, THRESHOLD, frame.now, 2000);
              stateA = resultA.state;

              // B must be unchanged
              expect(stateB).toEqual(snapB);
              // B must still be the same object reference (not mutated)
              expect(stateB.consecutiveAbove).toBe(snapB.consecutiveAbove);
              expect(stateB.suppressed).toBe(snapB.suppressed);
              expect(stateB.lastFiredAt).toBe(snapB.lastFiredAt);
            } else {
              const resultB = debounceStep(stateB, frame.sim, THRESHOLD, frame.now, 2000);
              stateB = resultB.state;
            }
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('two independent states starting fresh never share references', () => {
    const stateA = initialDebounceState(2000);
    const stateB = initialDebounceState(2000);

    // Advance A
    const r1 = debounceStep(stateA, 0.9, THRESHOLD, 100, 2000);
    const r2 = debounceStep(r1.state, 0.9, THRESHOLD, 200, 2000); // fires

    // B should still be in initial state
    expect(stateB.consecutiveAbove).toBe(0);
    expect(stateB.suppressed).toBe(false);
    expect(stateB.lastFiredAt).toBe(null);
    expect(r2.fired).toBe(true);
  });
});

// ── property test: rising-edge bound (kept from original) ────────────────────

describe('debounce – property test (fired events ≤ rising edges)', () => {
  it('fired events ≤ rising edges (above-threshold transitions)', () => {
    fc.assert(
      fc.property(frameSequence, (frames) => {
        // Count rising edges: transitions from below to above threshold.
        let risingEdges = 0;
        let prevAbove = false;
        for (const { sim } of frames) {
          const above = sim >= THRESHOLD;
          if (above && !prevAbove) risingEdges++;
          prevAbove = above;
        }

        const results = runFrames(frames);
        const fires = firedCount(results);

        expect(fires).toBeLessThanOrEqual(risingEdges);
      }),
    );
  });
});
