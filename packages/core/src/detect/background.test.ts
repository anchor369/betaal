import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import { shouldFire } from "./background"

function vec(vals: number[]): Float32Array {
  return new Float32Array(vals)
}

describe("shouldFire", () => {
  it("returns false when embedding equals backgroundMean (sim diff = 0 < margin)", () => {
    const v = vec([1, 0, 0, 0])
    const proto = vec([0.9, 0.1, 0, 0])
    expect(shouldFire(v, proto, 0.5, v)).toBe(false)
  })

  it("returns false when simToProto < threshold", () => {
    const embedding = vec([1, 0, 0, 0])
    const proto = vec([0, 1, 0, 0])
    const background = vec([0, 0, 1, 0])
    expect(shouldFire(embedding, proto, 0.5, background)).toBe(false)
  })

  it("returns true when prototype clearly matches and background is orthogonal", () => {
    const embedding = vec([1, 0, 0, 0])
    const proto = vec([1, 0, 0, 0])
    const background = vec([0, 1, 0, 0])
    expect(shouldFire(embedding, proto, 0.5, background)).toBe(true)
  })

  it("returns false when margin not met", () => {
    const embedding = vec([1, 0.01, 0, 0])
    const proto = vec([1, 0.02, 0, 0])
    const background = vec([1, 0.0, 0, 0])
    expect(shouldFire(embedding, proto, 0.5, background, 0.05)).toBe(false)
  })

  it("respects custom margin", () => {
    const embedding = vec([1, 0, 0, 0])
    const proto = vec([1, 0, 0, 0])
    const background = vec([0.9, 0.436, 0, 0])
    expect(shouldFire(embedding, proto, 0.5, background, 0.05)).toBe(true)
    expect(shouldFire(embedding, proto, 0.5, background, 0.15)).toBe(false)
  })

  it("property: never fires when embedding equals backgroundMean", () => {
    fc.assert(
      fc.property(
        fc.array(fc.float({ min: 0, max: 1, noNaN: true }), { minLength: 4, maxLength: 16 }),
        fc.float({ min: Math.fround(0.5), max: Math.fround(0.95), noNaN: true }),
        (arr, threshold) => {
          if (arr.every((x) => x === 0)) return true
          const v = new Float32Array(arr)
          return shouldFire(v, v, threshold, v) === false
        },
      ),
      { numRuns: 500 },
    )
  })
})