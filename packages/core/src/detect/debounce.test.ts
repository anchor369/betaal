import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { step, initialDebounceState, type DebounceState } from './debounce';

// ── helpers ───────────────────────────────────────────────────────────────────

const THRESHOLD = 0.8;

/** Run a sequence of (sim, now) pairs through the state machine. */
function runFrames(
  frames: Array<{ sim: number; now: number }>,
): { fired: boolean; state: DebounceState }[] {
  let state = initialDebounceState();
  return frames.map(({ sim, now }) => {
    const result = step(state, sim, THRESHOLD, now);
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
      { sim: 0.9, now: 500 }, // fires
      { sim: 0.9, now: 600 }, // still above – should NOT fire (suppressed)
      { sim: 0.9, now: 700 },
    ]);
    expect(results[1].fired).toBe(true);
    expect(results[2].fired).toBe(false);
    expect(results[3].fired).toBe(false);
  });

  it('after firing, does NOT fire again even after going below threshold for <1 s', () => {
    const results = runFrames([
      { sim: 0.9, now: 0 },
      { sim: 0.9, now: 500 }, // fires
      { sim: 0.1, now: 1000 }, // below, but gap = 500 ms < 1 s
      { sim: 0.9, now: 1500 },
      { sim: 0.9, now: 1700 }, // 2 consecutive above, but still suppressed
    ]);
    expect(results[1].fired).toBe(true);
    expect(firedCount(results.slice(2))).toBe(0);
  });

  it('after 1 s below threshold, suppression lifts and can fire again', () => {
    const results = runFrames([
      { sim: 0.9, now: 0 },
      { sim: 0.9, now: 500 },    // fires
      { sim: 0.1, now: 1000 },   // below starts at t=1000
      { sim: 0.1, now: 2001 },   // gap = 1001 ms ≥ 1 s → suppression lifted
      { sim: 0.9, now: 2500 },   // 1st above after lift
      { sim: 0.9, now: 3000 },   // 2nd consecutive → fires again
    ]);
    expect(results[1].fired).toBe(true);
    expect(results[5].fired).toBe(true);
    expect(firedCount(results)).toBe(2);
  });

  it('a below-threshold frame below the threshold does not fire', () => {
    const results = runFrames([{ sim: 0.5, now: 0 }]);
    expect(results[0].fired).toBe(false);
  });

  it('interrupting the two-frame run resets the counter', () => {
    const results = runFrames([
      { sim: 0.9, now: 0 },   // 1 above
      { sim: 0.1, now: 500 }, // reset
      { sim: 0.9, now: 1000 }, // 1 above again
    ]);
    expect(firedCount(results)).toBe(0);
  });
});

// ── property test 3 ──────────────────────────────────────────────────────────
// Validates: Requirements 3.2, 3.3

describe('debounce – property test 3', () => {
  /**
   * Generator: a sequence of frames with explicit timestamps.
   *
   * - sim values are floats in [0, 1] (keeps the domain realistic).
   * - timestamps are strictly monotonically increasing, with gaps drawn from
   *   [1, 600] ms, so a sequence can reach a 1 s gap only after several frames.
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

  it('no two fired events without ≥1000 ms sub-threshold gap between them', () => {
    fc.assert(
      fc.property(frameSequence, (frames) => {
        let state = initialDebounceState();
        let lastFiredAt: number | null = null;
        let lastFiredBelowStart: number | null = null;

        for (const { sim, now } of frames) {
          const result = step(state, sim, THRESHOLD, now);
          state = result.state;

          if (result.fired) {
            if (lastFiredAt !== null) {
              // There must have been a ≥1000 ms gap of below-threshold frames
              // between the previous fire and this one.
              // We track when below started after the last fire.
              expect(lastFiredBelowStart).not.toBeNull();
              expect(now - lastFiredBelowStart!).toBeGreaterThanOrEqual(1000);
            }
            lastFiredAt = now;
            lastFiredBelowStart = null; // reset below-start tracking
          }

          // Track start of below-threshold run after the last fire.
          if (lastFiredAt !== null && sim < THRESHOLD) {
            if (lastFiredBelowStart === null) {
              lastFiredBelowStart = now;
            }
          } else if (sim >= THRESHOLD) {
            // Reset below-start if we go above again (interrupted gap).
            lastFiredBelowStart = null;
          }
        }
      }),
    );
  });
});
