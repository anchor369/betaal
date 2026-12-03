/**
 * Property tests for resampleLinear.
 * Validates: Bug 8
 */
import { describe, expect, it } from 'vitest'
import * as fc from 'fast-check'
import { resampleLinear } from './resample'

describe('resampleLinear', () => {
  /**
   * Property 1: Resampler chunk-invariance
   * For any signal and any random split into two chunks, concatenated
   * chunked output equals one-shot output (|Δ| < 1e-5) and total length matches.
   */
  it('chunk-invariance: two-chunk output equals one-shot output', () => {
    fc.assert(
      fc.property(
        fc.array(fc.float({ min: -1, max: 1, noNaN: true }), { minLength: 20, maxLength: 200 }),
        fc.float({ min: 1.5, max: 4.0, noNaN: true }),
        fc.integer({ min: 0, max: 15 }),
        (arr, ratio, splitIdx) => {
          const signal = new Float32Array(arr)
          const split = Math.min(splitIdx + 2, signal.length - 2)
          const chunk1 = signal.slice(0, split)
          const chunk2 = signal.slice(split)

          // One-shot (prevTail = 0 for first call)
          const { out: oneShot } = resampleLinear(signal, ratio, 0, 0)

          // Two-chunk: pass tail from r1 to r2 for boundary interpolation
          const r1 = resampleLinear(chunk1, ratio, 0, 0)
          const r2 = resampleLinear(chunk2, ratio, r1.frac, r1.tail)
          const chunked = new Float32Array(r1.out.length + r2.out.length)
          chunked.set(r1.out)
          chunked.set(r2.out, r1.out.length)

          // Length must match
          if (chunked.length !== oneShot.length) return false

          // Values must match within tolerance
          for (let i = 0; i < oneShot.length; i++) {
            if (Math.abs(chunked[i] - oneShot[i]) > 1e-5) return false
          }
          return true
        }
      ),
      { numRuns: 500 }
    )
  })

  // Regression (found by the chunk-invariance property, 2026-12-03): an output sample landing
  // exactly on a chunk's last input sample was counted by the length formula but skipped by the
  // early guard, so 21 samples at ratio 4 gave 6 outputs one-shot and 5 when split at 17.
  it('exact boundary landing: split output matches one-shot (n=21, ratio 4, split 17)', () => {
    const signal = Float32Array.from({ length: 21 }, (_, i) => i / 20)
    const one = resampleLinear(signal, 4, 0, 0).out
    const r1 = resampleLinear(signal.slice(0, 17), 4, 0, 0)
    const r2 = resampleLinear(signal.slice(17), 4, r1.frac, r1.tail)
    expect([...r1.out, ...r2.out]).toEqual([...one])
    expect(one.length).toBe(6)
  })

  it('exact integer ratio 3 (48 kHz -> 16 kHz): any split matches one-shot', () => {
    const signal = Float32Array.from({ length: 64 }, (_, i) => Math.sin(i / 3))
    const one = resampleLinear(signal, 3, 0, 0).out
    for (let split = 2; split <= 62; split++) {
      const r1 = resampleLinear(signal.slice(0, split), 3, 0, 0)
      const r2 = resampleLinear(signal.slice(split), 3, r1.frac, r1.tail)
      expect([...r1.out, ...r2.out]).toEqual([...one])
    }
  })
})
