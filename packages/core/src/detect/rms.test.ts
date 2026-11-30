import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { windowRms, type AccelSample } from './rms'

// ── helpers ───────────────────────────────────────────────────────────────────

function makeSample(t: number, x: number, y: number, z: number): AccelSample {
  return { t, x, y, z }
}

// ── unit tests ────────────────────────────────────────────────────────────────

describe('windowRms – unit tests', () => {
  it('zero input returns 0', () => {
    expect(windowRms([], 2000)).toBe(0)
  })

  it('constant signal returns 0 after gravity removal', () => {
    // All samples at the same value → mean equals every sample → all diffs are 0
    const samples = [
      makeSample(0, 1, 2, 3),
      makeSample(100, 1, 2, 3),
      makeSample(200, 1, 2, 3),
      makeSample(300, 1, 2, 3),
    ]
    expect(windowRms(samples, 2000)).toBe(0)
  })

  it('window trimming: samples outside windowMs are excluded', () => {
    // latest t = 3000; windowMs = 1000 → cutoff = 2000
    // samples at t=0 and t=1000 are outside the window
    // samples at t=2500 and t=3000 are inside
    // the two inside samples have the same value → RMS = 0
    const samples = [
      makeSample(0, 10, 0, 0),    // outside
      makeSample(1000, 10, 0, 0), // outside
      makeSample(2500, 1, 2, 3),  // inside
      makeSample(3000, 1, 2, 3),  // inside (latest)
    ]
    expect(windowRms(samples, 1000)).toBe(0)
  })

  it('window trimming: returns 0 when all samples are outside the window', () => {
    // latest t = 5000; windowMs = 500 → cutoff = 4500
    // only the latest sample is inside (at t=5000), which is a single point
    // with one sample, mean == the sample itself, so gravity-removed diff = 0
    const samples = [
      makeSample(1000, 5, 5, 5),
      makeSample(2000, 5, 5, 5),
      makeSample(5000, 5, 5, 5),
    ]
    expect(windowRms(samples, 500)).toBe(0)
  })

  it('known value: two alternating samples compute correct RMS', () => {
    // Samples: (1,0,0) and (-1,0,0), both within window
    // mean x = 0, mean y = 0, mean z = 0
    // magnitudes after gravity removal: sqrt(1²+0+0)=1 and sqrt(1²+0+0)=1
    // RMS of [1,1] = sqrt((1+1)/2) = 1
    const samples = [
      makeSample(0, 1, 0, 0),
      makeSample(100, -1, 0, 0),
    ]
    expect(windowRms(samples, 2000)).toBeCloseTo(1, 10)
  })

  it('known value: mixed 3-axis signal', () => {
    // Samples: (3,0,0), (-3,0,0), (0,4,0), (0,-4,0)
    // mean: (0,0,0) → no gravity offset
    // magnitudes²: 9, 9, 16, 16
    // mean sq = (9+9+16+16)/4 = 50/4 = 12.5
    // RMS = sqrt(12.5)
    const samples = [
      makeSample(0, 3, 0, 0),
      makeSample(100, -3, 0, 0),
      makeSample(200, 0, 4, 0),
      makeSample(300, 0, -4, 0),
    ]
    expect(windowRms(samples, 2000)).toBeCloseTo(Math.sqrt(12.5), 10)
  })
})

// ── property test 5 ──────────────────────────────────────────────────────────
// Validates: Requirements 4.2

describe('windowRms – property test 5', () => {
  /**
   * Generator: an array of samples all sharing the same x, y, z values
   * (a constant signal), with strictly increasing timestamps.
   */
  const constantSignal = fc
    .tuple(
      fc.float({ min: -100, max: 100, noNaN: true }),
      fc.float({ min: -100, max: 100, noNaN: true }),
      fc.float({ min: -100, max: 100, noNaN: true }),
      fc.array(fc.integer({ min: 1, max: 500 }), { minLength: 1, maxLength: 50 }),
    )
    .map(([x, y, z, gaps]) => {
      let t = 0
      return gaps.map((gap) => {
        t += gap
        return makeSample(t, x, y, z)
      })
    })

  it('RMS of a constant signal is 0 after gravity removal', () => {
    fc.assert(
      fc.property(constantSignal, (samples) => {
        const result = windowRms(samples, 100_000)
        // floating-point arithmetic may leave tiny residuals; treat < 1e-9 as zero
        expect(result).toBeCloseTo(0, 9)
      }),
    )
  })

  it('RMS is always non-negative', () => {
    // Arbitrary samples generator
    const arbitrarySamples = fc.array(
      fc.record({
        t: fc.integer({ min: 0, max: 100_000 }),
        x: fc.float({ min: -100, max: 100, noNaN: true }),
        y: fc.float({ min: -100, max: 100, noNaN: true }),
        z: fc.float({ min: -100, max: 100, noNaN: true }),
      }),
      { minLength: 0, maxLength: 60 },
    ).map((raw) =>
      // Sort by t so latest is last (required by windowRms contract)
      [...raw].sort((a, b) => a.t - b.t),
    )

    fc.assert(
      fc.property(
        arbitrarySamples,
        fc.integer({ min: 1, max: 10_000 }),
        (samples, windowMs) => {
          const result = windowRms(samples, windowMs)
          expect(result).toBeGreaterThanOrEqual(0)
        },
      ),
    )
  })
})
