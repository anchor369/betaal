/**
 * Property tests for frameRms.
 * Validates: Bug 7
 */
import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { frameRms } from './audio'

describe('frameRms', () => {
  /**
   * Property 5a: frameRms is always non-negative.
   */
  it('is always non-negative', () => {
    fc.assert(
      fc.property(
        fc.array(fc.float({ min: -100, max: 100, noNaN: true }), { minLength: 1, maxLength: 100 }),
        (arr) => {
          return frameRms(new Float32Array(arr)) >= 0
        }
      )
    )
  })

  /**
   * Property 5b: frameRms homogeneity — frameRms(c * x) === |c| * frameRms(x).
   */
  it('homogeneity: frameRms(c*x) === |c| * frameRms(x)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.float({ min: -1, max: 1, noNaN: true }), { minLength: 1, maxLength: 100 }),
        fc.float({ min: -10, max: 10, noNaN: true }),
        (arr, c) => {
          const x = new Float32Array(arr)
          const cx = new Float32Array(arr.map(v => v * c))
          const lhs = frameRms(cx)
          const rhs = Math.abs(c) * frameRms(x)
          return Math.abs(lhs - rhs) < 1e-4
        }
      )
    )
  })

  it('returns 0 for empty frame', () => {
    expect(frameRms(new Float32Array(0))).toBe(0)
  })

  it('returns correct value for known input', () => {
    // RMS([1, -1, 1, -1]) = sqrt(4/4) = 1
    expect(frameRms(new Float32Array([1, -1, 1, -1]))).toBeCloseTo(1, 10)
  })
})
