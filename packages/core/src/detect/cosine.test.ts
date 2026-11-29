import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { cosine } from './cosine';

// ── helpers ──────────────────────────────────────────────────────────────────

function f32(...values: number[]): Float32Array {
  return new Float32Array(values);
}

// ── unit tests ────────────────────────────────────────────────────────────────

describe('cosine – unit tests', () => {
  it('identical unit vectors → 1', () => {
    expect(cosine(f32(1, 0), f32(1, 0))).toBeCloseTo(1, 10);
  });

  it('opposite unit vectors → -1', () => {
    expect(cosine(f32(1, 0), f32(-1, 0))).toBeCloseTo(-1, 10);
  });

  it('orthogonal vectors → 0', () => {
    expect(cosine(f32(1, 0), f32(0, 1))).toBeCloseTo(0, 10);
  });

  it('identical arbitrary vectors → 1', () => {
    const v = f32(3, -4, 0, 2);
    expect(cosine(v, v)).toBeCloseTo(1, 10);
  });

  it('zero vector a → 0', () => {
    expect(cosine(f32(0, 0), f32(1, 2))).toBe(0);
  });

  it('zero vector b → 0', () => {
    expect(cosine(f32(1, 2), f32(0, 0))).toBe(0);
  });

  it('both zero vectors → 0', () => {
    expect(cosine(f32(0, 0), f32(0, 0))).toBe(0);
  });

  it('45-degree angle → ~0.707', () => {
    expect(cosine(f32(1, 0), f32(1, 1))).toBeCloseTo(Math.SQRT1_2, 5);
  });

  it('scaled vectors have same similarity as unit vectors', () => {
    expect(cosine(f32(2, 0), f32(0, 5))).toBeCloseTo(0, 10);
    expect(cosine(f32(3, 0), f32(3, 0))).toBeCloseTo(1, 10);
  });
});

// ── property tests ────────────────────────────────────────────────────────────
// Validates: Requirements 2.3

describe('cosine – property tests', () => {
  /**
   * Generator: a Float32Array of given length whose magnitude is > 0.
   * We draw values in [-1, 1] and reject the all-zero case.
   */
  const nonZeroVector = (len: number) =>
    fc
      .array(fc.float({ min: -1, max: 1, noNaN: true }), {
        minLength: len,
        maxLength: len,
      })
      .filter((arr) => arr.some((v) => v !== 0))
      .map((arr) => new Float32Array(arr));

  const vectorPair = (len: number) =>
    fc.tuple(nonZeroVector(len), nonZeroVector(len));

  it('cosine(a, a) ≈ 1 for any non-zero vector', () => {
    fc.assert(
      fc.property(nonZeroVector(16), (a) => {
        const sim = cosine(a, a);
        expect(sim).toBeCloseTo(1, 5);
      }),
    );
  });

  it('cosine(a, b) === cosine(b, a) (symmetry)', () => {
    fc.assert(
      fc.property(vectorPair(16), ([a, b]) => {
        expect(cosine(a, b)).toBeCloseTo(cosine(b, a), 10);
      }),
    );
  });

  it('result is always in [-1, 1]', () => {
    // Test both non-zero and zero-vector cases
    const anyVector = (len: number) =>
      fc
        .array(fc.float({ min: -1, max: 1, noNaN: true }), {
          minLength: len,
          maxLength: len,
        })
        .map((arr) => new Float32Array(arr));

    fc.assert(
      fc.property(anyVector(16), anyVector(16), (a, b) => {
        const sim = cosine(a, b);
        expect(sim).toBeGreaterThanOrEqual(-1);
        expect(sim).toBeLessThanOrEqual(1);
      }),
    );
  });
});
