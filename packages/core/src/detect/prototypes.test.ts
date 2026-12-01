import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { makePrototype } from './prototypes';
import { cosine } from './cosine';

// ── helpers ───────────────────────────────────────────────────────────────────

function f32(...values: number[]): Float32Array {
  return new Float32Array(values);
}

// ── unit tests ────────────────────────────────────────────────────────────────

describe('makePrototype – unit tests', () => {
  it('mean of identical vectors equals that vector', () => {
    const v = f32(0.1, 0.5, -0.3, 0.8);
    const { mean } = makePrototype([v, v, v]);
    for (let i = 0; i < v.length; i++) {
      expect(mean[i]).toBeCloseTo(v[i], 6);
    }
  });

  it('mean of two vectors is their element-wise average', () => {
    const a = f32(1, 0);
    const b = f32(0, 1);
    const { mean } = makePrototype([a, b]);
    expect(mean[0]).toBeCloseTo(0.5, 6);
    expect(mean[1]).toBeCloseTo(0.5, 6);
  });

  it('threshold = minPairwiseCosine - 0.05 (pre-clamping, in-range result)', () => {
    // Choose two vectors whose cosine similarity we can predict and whose
    // raw result (sim - 0.05) stays within [0.5, 0.95].
    // cosine([1,0], [1,1]) = 1/sqrt(2) ≈ 0.7071
    // raw = 0.7071 - 0.05 = 0.6571  →  clamped stays at 0.6571
    const a = f32(1, 0);
    const b = f32(1, 1);
    const sim = cosine(a, b); // ≈ 0.7071
    const expected = sim - 0.05;
    const { threshold } = makePrototype([a, b]);
    expect(threshold).toBeCloseTo(expected, 5);
  });

  it('threshold is clamped to 0.5 when raw value is below 0.5', () => {
    // cosine([1,0], [-1,0]) = -1  →  raw = -1.05  →  clamped to 0.5
    const a = f32(1, 0);
    const b = f32(-1, 0);
    const { threshold } = makePrototype([a, b]);
    expect(threshold).toBe(0.5);
  });

  it('threshold is clamped to 0.95 when raw value is above 0.95', () => {
    // cosine(v, v) = 1  →  raw = 0.95  →  clamped to 0.95
    const v = f32(1, 0);
    const { threshold } = makePrototype([v, v]);
    expect(threshold).toBeCloseTo(0.95, 10);
  });
});

// ── property test 2 ───────────────────────────────────────────────────────────
// Validates: Requirements 2.2, 2.3

describe('makePrototype – property test 2', () => {
  /**
   * Generator: a non-zero Float32Array of given length.
   */
  const nonZeroVector = (dim: number) =>
    fc
      .array(fc.float({ min: -1, max: 1, noNaN: true }), {
        minLength: dim,
        maxLength: dim,
      })
      .filter((arr) => arr.some((v) => v !== 0))
      .map((arr) => new Float32Array(arr));

  it('threshold is always within [0.5, 0.95] for any 3+ samples', () => {
    fc.assert(
      fc.property(
        fc
          .array(nonZeroVector(16), { minLength: 3, maxLength: 10 })
          .filter((samples) => samples.length >= 3),
        (samples) => {
          const { threshold } = makePrototype(samples);
          expect(threshold).toBeGreaterThanOrEqual(0.5);
          expect(threshold).toBeLessThanOrEqual(0.95);
        },
      ),
    );
  });
});

// ── property test 4: defaultThreshold ────────────────────────────────────────
// Validates: Bug 4

import { defaultThreshold } from './prototypes'

describe('defaultThreshold', () => {
  /**
   * Property 4a: result is always in [0.70, 0.90].
   */
  it('always in [0.70, 0.90]', () => {
    fc.assert(
      fc.property(
        fc.float({ min: -1, max: 1, noNaN: true }),
        fc.option(fc.float({ min: 0, max: 1, noNaN: true })),
        (meanSelfSim, bgSim) => {
          const t = defaultThreshold(meanSelfSim, bgSim ?? undefined)
          return t >= 0.70 && t <= 0.90
        }
      ),
      { numRuns: 1000 }
    )
  })

  /**
   * Property 4b: non-decreasing as meanSelfSim increases (fixed bgSim).
   */
  it('non-decreasing as meanSelfSim increases (fixed bgSim)', () => {
    fc.assert(
      fc.property(
        fc.float({ min: -1, max: Math.fround(0.99), noNaN: true }),
        fc.float({ min: 0, max: 1, noNaN: true }),
        fc.float({ min: 0, max: 1, noNaN: true }),
        (m1, delta, bgSim) => {
          const m2 = m1 + delta * 0.01 // m2 >= m1
          return defaultThreshold(m1, bgSim) <= defaultThreshold(m2, bgSim) + 1e-9
        }
      ),
      { numRuns: 1000 }
    )
  })
})
