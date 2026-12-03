import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { cosine } from './cosine'
import * as core from '../index'
import {
  matchWithNegatives,
  raiseThreshold,
  addNegative,
  NEGATIVE_MARGIN,
  THRESHOLD_STEP,
  THRESHOLD_MAX,
  MAX_NEGATIVES,
  NEAR_DUPLICATE_COSINE,
  type Negative,
} from './negatives'

function vec(vals: number[]): Float32Array {
  return new Float32Array(vals)
}

function neg(vals: number[], addedAt = 0): Negative {
  return { embedding: vec(vals), addedAt }
}

const OK_NONE = { fire: true, reason: 'ok', nearestNegative: null }
const BASE_FALSE = { fire: false, reason: 'base', nearestNegative: null }

describe('matchWithNegatives – unit tests', () => {
  it('base false returns the base result even with an identical negative (Req 1.1)', () => {
    const emb = vec([1, 2, 3])
    const mean = vec([3, 2, 1])
    const r = matchWithNegatives(emb, mean, 0.5, [neg([1, 2, 3])], false)
    expect(r).toEqual(BASE_FALSE)
  })

  it('empty negatives with base true fires with reason ok and null nearest (Req 1.4)', () => {
    const r = matchWithNegatives(vec([1, 2, 3]), vec([3, 2, 1]), 0.5, [], true)
    expect(r).toEqual(OK_NONE)
  })

  it('an identical negative blocks the frame (Req 1.5, 1.10)', () => {
    const emb = vec([1, 2, 3])
    const mean = vec([3, 2, 1])
    const r = matchWithNegatives(emb, mean, 0.5, [neg([1, 2, 3])], true)
    expect(r.fire).toBe(false)
    expect(r.reason).toBe('negative')
    expect(r.nearestNegative).not.toBeNull()
    expect(r.nearestNegative as number).toBeCloseTo(1, 6)
  })

  it('margin boundary: nearest === simMean - margin blocks, just below fires (Req 1.5, 1.6)', () => {
    const emb = vec([1, 0, 0])
    const mean = vec([4, 3, 0]) // simMean = 0.8
    const n = neg([3, 4, 0]) // nearest = 0.6
    const simMean = cosine(emb, mean)
    const nearest = cosine(emb, n.embedding)
    // Sterbenz: simMean / 2 <= nearest <= 2 * simMean, so the subtraction is exact
    // and simMean - margin rounds back to exactly nearest.
    const margin = simMean - nearest
    expect(simMean - margin).toBe(nearest)

    expect(matchWithNegatives(emb, mean, 0.5, [n], true, margin)).toEqual({
      fire: false,
      reason: 'negative',
      nearestNegative: nearest,
    })

    const below = margin - 1e-12
    expect(nearest < simMean - below).toBe(true)
    expect(matchWithNegatives(emb, mean, 0.5, [n], true, below)).toEqual({
      fire: true,
      reason: 'ok',
      nearestNegative: nearest,
    })
  })

  it('uses the default margin 0.02 when margin is omitted or NaN (Req 1.8)', () => {
    const emb = vec([1, 0, 0])
    const mean = vec([1, 0, 0]) // simMean = 1
    const n = neg([1, 0.1, 0]) // nearest ≈ 0.995
    const gap = cosine(emb, mean) - cosine(emb, n.embedding)
    expect(gap).toBeGreaterThan(0)
    expect(gap).toBeLessThan(NEGATIVE_MARGIN)

    const explicit = matchWithNegatives(emb, mean, 0.5, [n], true, 0.02)
    expect(explicit.fire).toBe(false)
    expect(explicit.reason).toBe('negative')
    expect(matchWithNegatives(emb, mean, 0.5, [n], true, 0).fire).toBe(true)

    expect(matchWithNegatives(emb, mean, 0.5, [n], true)).toEqual(explicit)
    expect(matchWithNegatives(emb, mean, 0.5, [n], true, NaN)).toEqual(explicit)
  })

  it('ignores the threshold argument (Req 1.9)', () => {
    const emb = vec([1, 0, 0])
    const mean = vec([1, 0, 0])
    const blocking = [neg([1, 0.1, 0])]
    const firing = [neg([0, 1, 0])]
    for (const negs of [blocking, firing]) {
      const ref = matchWithNegatives(emb, mean, 0.5, negs, true)
      for (const t of [0, 0.99, NaN]) {
        expect(matchWithNegatives(emb, mean, t, negs, true)).toEqual(ref)
      }
    }
    expect(matchWithNegatives(emb, mean, 0.5, blocking, true).fire).toBe(false)
    expect(matchWithNegatives(emb, mean, 0.5, firing, true).fire).toBe(true)
  })

  it('ignores a negative with a mismatched length (Req 1.2, 4.2)', () => {
    const r = matchWithNegatives(vec([1, 0, 0]), vec([1, 0, 0]), 0.5, [neg([1, 0, 0, 0])], true)
    expect(r).toEqual(OK_NONE)
  })

  it('ignores a negative containing NaN (Req 1.2)', () => {
    const r = matchWithNegatives(vec([1, 0, 0]), vec([1, 0, 0]), 0.5, [neg([NaN, 0, 0])], true)
    expect(r).toEqual(OK_NONE)
  })

  it('nearestNegative is the max over Considered negatives only (Req 1.3)', () => {
    const emb = vec([1, 0, 0])
    const mean = vec([1, 0, 0])
    const negs = [
      neg([0, 1, 0]), // 0
      neg([3, 4, 0]), // 0.6
      neg([4, 3, 0]), // 0.8, the maximum among Considered negatives
      neg([1, 0, 0, 0]), // would be 1, but mismatched length
      neg([NaN, 1, 0]), // not finite
    ]
    const r = matchWithNegatives(emb, mean, 0.5, negs, true)
    expect(r).toEqual({ fire: true, reason: 'ok', nearestNegative: cosine(emb, vec([4, 3, 0])) })
  })

  it('a zero mean vector lets base stand even with an identical negative (Req 1.7)', () => {
    const emb = vec([1, 2, 3])
    const r = matchWithNegatives(emb, vec([0, 0, 0]), 0.5, [neg([1, 2, 3])], true)
    expect(r).toEqual({ fire: true, reason: 'ok', nearestNegative: cosine(emb, emb) })
  })

  it('a zero emb gives fire === base with null nearest (Req 1.2, 1.4)', () => {
    const emb = vec([0, 0, 0])
    const mean = vec([1, 0, 0])
    const negs = [neg([1, 0, 0]), neg([0, 0, 0])]
    expect(matchWithNegatives(emb, mean, 0.5, negs, true)).toEqual(OK_NONE)
    expect(matchWithNegatives(emb, mean, 0.5, negs, false)).toEqual(BASE_FALSE)
  })

  it('ignores a zero-vector negative (Req 1.2)', () => {
    const emb = vec([1, 0, 0])
    const mean = vec([1, 10, 0]) // simMean ≈ 0.0995
    // With margin 0.5, a zero negative counted as similarity 0 would block (0 >= 0.0995 - 0.5).
    const r = matchWithNegatives(emb, mean, 0.5, [neg([0, 0, 0])], true, 0.5)
    expect(r).toEqual(OK_NONE)
  })

  it('a non-comparable mean (mismatched length or NaN) lets base stand (Req 1.7)', () => {
    const emb = vec([1, 2, 3])
    const negs = [neg([1, 2, 3])]
    const expected = { fire: true, reason: 'ok', nearestNegative: cosine(emb, emb) }
    expect(matchWithNegatives(emb, vec([1, 2, 3, 4]), 0.5, negs, true)).toEqual(expected)
    expect(matchWithNegatives(emb, vec([NaN, 2, 3]), 0.5, negs, true)).toEqual(expected)
  })

  it('does not mutate emb, mean or negative embeddings (Req 1.12)', () => {
    const emb = vec([1, 2, 3])
    const mean = vec([3, 2, 1])
    const negs = [neg([1, 2, 3], 5), neg([0, 1, 0], 7), neg([1, 0, 0, 0], 9)]
    const embCopy = Array.from(emb)
    const meanCopy = Array.from(mean)
    const negCopies = negs.map((n) => ({ embedding: Array.from(n.embedding), addedAt: n.addedAt }))

    matchWithNegatives(emb, mean, 0.5, negs, true)

    expect(Array.from(emb)).toEqual(embCopy)
    expect(Array.from(mean)).toEqual(meanCopy)
    expect(negs).toHaveLength(3)
    negs.forEach((n, i) => {
      expect(Array.from(n.embedding)).toEqual(negCopies[i].embedding)
      expect(n.addedAt).toBe(negCopies[i].addedAt)
    })
  })

  it('ignores non-array negatives and malformed items without throwing (Req 4.1)', () => {
    const emb = vec([1, 2, 3])
    const mean = vec([3, 2, 1])
    for (const bad of [null, undefined, {}, 'x', 42]) {
      expect(() => matchWithNegatives(emb, mean, 0.5, bad as unknown as Negative[], true)).not.toThrow()
      expect(matchWithNegatives(emb, mean, 0.5, bad as unknown as Negative[], true)).toEqual(OK_NONE)
    }
    const malformed = [null, {}, { embedding: [1, 2, 3], addedAt: 0 }] as unknown as Negative[]
    expect(() => matchWithNegatives(emb, mean, 0.5, malformed, true)).not.toThrow()
    expect(matchWithNegatives(emb, mean, 0.5, malformed, true)).toEqual(OK_NONE)
  })
})

describe('raiseThreshold – unit tests', () => {
  it('raises 0.90 to 0.92 (Req 2.1)', () => {
    expect(raiseThreshold(0.9)).toBeCloseTo(0.92, 12)
  })

  it('caps 0.94 at exactly 0.95 (Req 2.1, 2.2)', () => {
    expect(raiseThreshold(0.94)).toBe(THRESHOLD_MAX)
    expect(raiseThreshold(0.94)).toBe(0.95)
  })

  it('keeps 0.95 at 0.95 (Req 2.8)', () => {
    expect(raiseThreshold(0.95)).toBe(0.95)
  })

  it('pulls 0.96 down to 0.95 (Req 2.2)', () => {
    expect(raiseThreshold(0.96)).toBe(0.95)
  })

  it('repeated application from 0.5 never exceeds 0.95, reaches it within 30 steps and stays (Req 2.8)', () => {
    let t = 0.5
    let reachedAt = -1
    for (let i = 1; i <= 30; i++) {
      t = raiseThreshold(t)
      expect(t).toBeLessThanOrEqual(0.95)
      if (reachedAt === -1 && t === 0.95) reachedAt = i
    }
    expect(reachedAt).toBeGreaterThan(0)
    expect(t).toBe(0.95)
    for (let i = 0; i < 5; i++) {
      t = raiseThreshold(t)
      expect(t).toBe(0.95)
    }
  })

  it('a non-finite threshold returns 0.95 (Req 2.3)', () => {
    for (const t of [NaN, Infinity, -Infinity]) {
      expect(raiseThreshold(t)).toBe(0.95)
    }
  })

  it('a negative step raises by its absolute value (Req 2.4)', () => {
    expect(raiseThreshold(0.5, -0.05)).toBeCloseTo(0.55, 12)
  })

  it('a NaN step uses the default 0.02 (Req 2.4)', () => {
    expect(raiseThreshold(0.5, NaN)).toBeCloseTo(0.52, 12)
  })

  it('a NaN max uses the default 0.95 (Req 2.5)', () => {
    expect(raiseThreshold(0.94, 0.02, NaN)).toBe(0.95)
  })

  it('an Infinity max uses the default 0.95, so 0.94 gives 0.95, not 0.96 (Req 2.5)', () => {
    expect(raiseThreshold(0.94, 0.02, Infinity)).toBe(0.95)
  })

  it('custom step and max: (0.5, 0.1, 0.55) gives 0.55 (Req 2.1, 2.2)', () => {
    expect(raiseThreshold(0.5, 0.1, 0.55)).toBe(0.55)
  })
})

describe('addNegative – unit tests', () => {
  const DIM = 32

  /** Basis vector e_i of a DIM-dimensional space, optionally scaled. */
  function basis(i: number, scale = 1): number[] {
    const v = new Array<number>(DIM).fill(0)
    v[i] = scale
    return v
  }

  /** `count` distinct (mutually orthogonal) Negatives with addedAt = start, start + 1, ... */
  function distinct(count: number, start = 1): Negative[] {
    return Array.from({ length: count }, (_, i) => neg(basis(i), start + i))
  }

  it('appending to an empty list returns [next] (Req 3.3)', () => {
    const next = neg(basis(0), 10)
    const r = addNegative([], next)
    expect(r).toHaveLength(1)
    expect(r[0]).toBe(next)
  })

  it('a full list of 20 plus a newer next drops the oldest and keeps next (Req 3.1, 3.4)', () => {
    const list = distinct(20)
    const next = neg(basis(20), 100)
    const r = addNegative(list, next)
    expect(r).toHaveLength(MAX_NEGATIVES)
    expect(r).not.toContain(list[0])
    expect(r.slice(0, 19)).toEqual(list.slice(1))
    r.slice(0, 19).forEach((item, i) => expect(item).toBe(list[i + 1]))
    expect(r[19]).toBe(next)
  })

  it('an old next added to a full list is kept and the oldest existing item is dropped (Req 3.3, 3.4)', () => {
    const list = distinct(20)
    const next = neg(basis(20), 0)
    const r = addNegative(list, next)
    expect(r).toHaveLength(20)
    expect(r[0]).toBe(next)
    expect(r).not.toContain(list[0])
    r.slice(1).forEach((item, i) => expect(item).toBe(list[i + 1]))
  })

  it('a near-duplicate next returns the cleaned list without next and keeps the existing item (Req 3.2)', () => {
    const list = distinct(3)
    const next = neg(basis(0, 2), 50) // 2 * e0
    expect(cosine(next.embedding, list[0].embedding)).toBeGreaterThanOrEqual(NEAR_DUPLICATE_COSINE)
    const r = addNegative(list, next)
    expect(r).toHaveLength(3)
    expect(r).not.toContain(next)
    r.forEach((item, i) => expect(item).toBe(list[i]))
  })

  it('a list longer than the cap plus a near-duplicate next returns at most cap items (Req 3.1, 3.2)', () => {
    const list = distinct(25)
    const dupOf = list[24]
    const nextValues = basis(24)
    nextValues[0] = 0.01
    const next = neg(nextValues, 200)
    expect(cosine(next.embedding, dupOf.embedding)).toBeGreaterThanOrEqual(NEAR_DUPLICATE_COSINE)
    const r = addNegative(list, next)
    expect(r).toHaveLength(MAX_NEGATIVES)
    expect(r).not.toContain(next)
    expect(r).toContain(dupOf)
    r.forEach((item, i) => expect(item).toBe(list[i + 5]))
  })

  it('input near-duplicates are cleaned, keeping the older item (Req 3.5)', () => {
    const newer = neg(basis(0), 5)
    const olderValues = basis(0)
    olderValues[1] = 0.01
    const older = neg(olderValues, 3)
    expect(cosine(newer.embedding, older.embedding)).toBeGreaterThanOrEqual(NEAR_DUPLICATE_COSINE)
    const next = neg(basis(2), 10)
    const r = addNegative([newer, older], next)
    expect(r).toHaveLength(2)
    expect(r[0]).toBe(older)
    expect(r[1]).toBe(next)
  })

  it('input near-duplicates with equal addedAt keep the earlier input position (Req 3.5)', () => {
    const first = neg(basis(0), 5)
    const second = neg(basis(0, 2), 5)
    const next = neg(basis(2), 10)
    const r = addNegative([first, second], next)
    expect(r).toHaveLength(2)
    expect(r[0]).toBe(first)
    expect(r[1]).toBe(next)
  })

  it('result is sorted by addedAt, ties in input order, next after existing items with the same addedAt (Req 3.6)', () => {
    const x = neg(basis(0), 5)
    const y = neg(basis(1), 3)
    const z = neg(basis(2), 5)
    const w = neg(basis(3), 5)
    const r = addNegative([x, y, z], w)
    expect(r).toHaveLength(4)
    expect(r[0]).toBe(y)
    expect(r[1]).toBe(x)
    expect(r[2]).toBe(z)
    expect(r[3]).toBe(w)
  })

  it('embeddings of different lengths are never near-duplicates (Req 3.7)', () => {
    const a = neg([1, 0, 0], 1)
    const next = neg([1, 0, 0, 0], 2)
    const r = addNegative([a], next)
    expect(r).toHaveLength(2)
    expect(r[0]).toBe(a)
    expect(r[1]).toBe(next)
  })

  it('zero-vector embeddings are never near-duplicates (Req 3.7)', () => {
    const z1 = neg([0, 0, 0], 1)
    const z2 = neg([0, 0, 0], 2)
    const z3 = neg([0, 0, 0], 3)
    const r = addNegative([z1, z2], z3)
    expect(r).toHaveLength(3)
    expect(r[0]).toBe(z1)
    expect(r[1]).toBe(z2)
    expect(r[2]).toBe(z3)
  })

  it('items with NaN addedAt sort last and do not throw (Req 3.6, 4.1)', () => {
    const a = neg(basis(0), NaN)
    const b = neg(basis(1), 5)
    const c = neg(basis(2), 10)
    expect(() => addNegative([a, b], c)).not.toThrow()
    const r = addNegative([a, b], c)
    expect(r).toHaveLength(3)
    expect(r[0]).toBe(b)
    expect(r[1]).toBe(c)
    expect(r[2]).toBe(a)
  })

  it('effective maximum: NaN, Infinity and -Infinity give 20 (Req 3.1)', () => {
    const list = distinct(25)
    const next = neg(basis(25), 100)
    for (const max of [NaN, Infinity, -Infinity]) {
      const r = addNegative(list, next, max)
      expect(r).toHaveLength(20)
      expect(r[19]).toBe(next)
    }
  })

  it('effective maximum: 0 and -3 give 1, so the result is [next] (Req 3.1, 3.3)', () => {
    const list = distinct(5)
    const next = neg(basis(5), 100)
    for (const max of [0, -3]) {
      const r = addNegative(list, next, max)
      expect(r).toHaveLength(1)
      expect(r[0]).toBe(next)
    }
  })

  it('effective maximum: 2.7 gives 2 (Req 3.1)', () => {
    const list = distinct(5)
    const next = neg(basis(5), 100)
    const r = addNegative(list, next, 2.7)
    expect(r).toHaveLength(2)
    expect(r[0]).toBe(list[4])
    expect(r[1]).toBe(next)
  })

  it('returns the same Negative objects and embedding instances in a new array (Req 3.8)', () => {
    const list = distinct(3)
    const next = neg(basis(3), 100)
    const r = addNegative(list, next)
    expect(r).not.toBe(list)
    r.slice(0, 3).forEach((item, i) => {
      expect(item).toBe(list[i])
      expect(item.embedding).toBe(list[i].embedding)
    })
    expect(r[3]).toBe(next)
    expect(r[3].embedding).toBe(next.embedding)
  })

  it('ignores malformed list items (Req 4.1)', () => {
    const good = neg(basis(0), 5)
    const next = neg(basis(1), 10)
    const list = [
      null,
      {},
      { embedding: [1, 2, 3], addedAt: 0 },
      { embedding: new Float32Array(basis(2)), addedAt: '5' },
      good,
    ] as unknown as Negative[]
    expect(() => addNegative(list, next)).not.toThrow()
    const r = addNegative(list, next)
    expect(r).toHaveLength(2)
    expect(r[0]).toBe(good)
    expect(r[1]).toBe(next)
  })

  it('a malformed next adds nothing and returns the cleaned, capped list (Req 4.1)', () => {
    const g1 = neg(basis(0), 1)
    const g2 = neg(basis(1), 2)
    const list = [g1, null, g2] as unknown as Negative[]
    const badNext = { embedding: [1, 2, 3], addedAt: 9 } as unknown as Negative

    const all = addNegative(list, badNext)
    expect(all).toHaveLength(2)
    expect(all[0]).toBe(g1)
    expect(all[1]).toBe(g2)

    const capped = addNegative(list, badNext, 1)
    expect(capped).toHaveLength(1)
    expect(capped[0]).toBe(g2)
  })

  it('a non-array list is treated as empty (Req 4.1)', () => {
    const next = neg(basis(0), 1)
    for (const bad of [null, undefined, {}, 'x', 42]) {
      const r = addNegative(bad as unknown as Negative[], next)
      expect(r).toHaveLength(1)
      expect(r[0]).toBe(next)
    }
  })

  it('does not mutate list, its items or next (Req 3.10)', () => {
    const list = [...distinct(20), neg(basis(0, 2), 30)] // includes a near-duplicate of the first item
    const next = neg(basis(21), 0)
    const listRef = list
    const itemRefs = [...list]
    const snapshot = list.map((n) => ({ embedding: Array.from(n.embedding), addedAt: n.addedAt }))
    const nextEmbedding = Array.from(next.embedding)

    addNegative(list, next)

    expect(list).toBe(listRef)
    expect(list).toHaveLength(itemRefs.length)
    list.forEach((n, i) => {
      expect(n).toBe(itemRefs[i])
      expect(Array.from(n.embedding)).toEqual(snapshot[i].embedding)
      expect(n.addedAt).toBe(snapshot[i].addedAt)
    })
    expect(Array.from(next.embedding)).toEqual(nextEmbedding)
    expect(next.addedAt).toBe(0)
  })
})

describe('matchWithNegatives – property tests', () => {
  const RUNS = 300
  /** Largest |cosine(emb, o)| accepted for a Float32 "orthogonal" Negative in Property 4. */
  const ORTHO_TOL = 1e-6

  const elem = fc.float({ min: Math.fround(-1), max: Math.fround(1), noNaN: true })
  const dim = fc.integer({ min: 2, max: 16 })
  const addedAt = fc.integer({ min: 0, max: 1000 })

  const vecOf = (d: number): fc.Arbitrary<Float32Array> =>
    fc.array(elem, { minLength: d, maxLength: d }).map((a) => new Float32Array(a))
  const otherLenVec = (d: number): fc.Arbitrary<Float32Array> =>
    fc
      .integer({ min: 1, max: 17 })
      .filter((n) => n !== d)
      .chain(vecOf)
  const zeroVec = (d: number): fc.Arbitrary<Float32Array> => fc.constant(d).map((n) => new Float32Array(n))
  const nanVec = (d: number): fc.Arbitrary<Float32Array> =>
    fc.tuple(vecOf(d), fc.integer({ min: 0, max: d - 1 })).map(([v, i]) => {
      const c = new Float32Array(v)
      c[i] = NaN
      return c
    })
  /** A Negative of the frame length d or of another length. */
  const anyNeg = (d: number): fc.Arbitrary<Negative> =>
    fc.record({ embedding: fc.oneof(vecOf(d), otherLenVec(d)), addedAt })
  /** A Negative that is never a Considered negative for a frame of length d. */
  const nonConsideredNeg = (d: number): fc.Arbitrary<Negative> =>
    fc.record({ embedding: fc.oneof(otherLenVec(d), zeroVec(d), nanVec(d)), addedAt })
  const anyMargin = fc.option(fc.float({ noNaN: true, noDefaultInfinity: true }), { nil: undefined })

  function isNonZero(v: Float32Array): boolean {
    return v.some((x) => x !== 0)
  }

  /** emb plus noise whose norm is at most scale * |emb|, so cosine(emb, mean) >= cos(asin(scale)). */
  function nearMean(emb: Float32Array, noise: Float32Array, scale: number): Float32Array {
    let sq = 0
    for (const x of emb) sq += x * x
    const k = (scale * Math.sqrt(sq)) / Math.sqrt(emb.length)
    return Float32Array.from(emb, (x, i) => x + k * noise[i])
  }

  /** Gram-Schmidt in float64: r minus its projection on e, rounded to Float32. */
  function orthogonalTo(e: Float32Array, r: Float32Array): Float32Array {
    let re = 0
    let ee = 0
    for (let i = 0; i < e.length; i++) {
      re += r[i] * e[i]
      ee += e[i] * e[i]
    }
    const k = re / ee
    return Float32Array.from(r, (x, i) => x - k * e[i])
  }

  function insertAt<T>(list: T[], item: T, pos: number): T[] {
    const out = [...list]
    out.splice(pos % (list.length + 1), 0, item)
    return out
  }

  it('Feature: 08-feedback-learning, Property 1: Negatives never add alerts — Validates: Requirements 1.1', () => {
    const arb = dim.chain((d) =>
      fc.record({
        emb: vecOf(d),
        mean: vecOf(d),
        negatives: fc.array(anyNeg(d), { maxLength: 6 }),
        withCopy: fc.boolean(),
        pos: fc.nat(),
        threshold: fc.float(),
        margin: anyMargin,
      }),
    )
    fc.assert(
      fc.property(arb, ({ emb, mean, negatives, withCopy, pos, threshold, margin }) => {
        // Optionally include a Negative identical to emb: even that must not change base = false.
        const negs = withCopy ? insertAt(negatives, { embedding: new Float32Array(emb), addedAt: 0 }, pos) : negatives
        expect(matchWithNegatives(emb, mean, threshold, negs, false, margin)).toEqual(BASE_FALSE)
      }),
      { numRuns: RUNS },
    )
  })

  it('Feature: 08-feedback-learning, Property 2: No considered negatives means fire equals base — Validates: Requirements 1.2, 1.4', () => {
    let zeroEmbRuns = 0
    const arb = dim.chain((d) =>
      fc.record({
        scenario: fc.oneof(
          fc.record({
            zeroEmb: fc.constant(false),
            emb: vecOf(d),
            negatives: fc.array(nonConsideredNeg(d), { maxLength: 6 }),
          }),
          fc.record({
            zeroEmb: fc.constant(true),
            emb: zeroVec(d),
            negatives: fc.array(anyNeg(d), { maxLength: 6 }),
          }),
        ),
        mean: fc.oneof(vecOf(d), otherLenVec(d)),
        base: fc.boolean(),
        threshold: fc.float(),
        margin: anyMargin,
      }),
    )
    fc.assert(
      fc.property(arb, ({ scenario, mean, base, threshold, margin }) => {
        if (scenario.zeroEmb) zeroEmbRuns++
        const r = matchWithNegatives(scenario.emb, mean, threshold, scenario.negatives, base, margin)
        expect(r.fire).toBe(base)
        expect(r.nearestNegative).toBeNull()
        expect(r.reason).toBe(base ? 'ok' : 'base')
      }),
      { numRuns: RUNS },
    )
    expect(zeroEmbRuns).toBeGreaterThan(0)
  })

  it('Feature: 08-feedback-learning, Property 3: A negative identical to a non-zero frame blocks it — Validates: Requirements 1.5, 1.10', () => {
    let blocked = 0
    const arb = dim.chain((d) =>
      fc.record({
        emb: vecOf(d),
        mean: vecOf(d),
        others: fc.array(anyNeg(d), { maxLength: 4 }),
        pos: fc.nat(),
        margin: fc.float({ min: Math.fround(1e-6), max: Math.fround(0.5), noNaN: true }),
      }),
    )
    fc.assert(
      fc.property(arb, ({ emb, mean, others, pos, margin }) => {
        fc.pre(isNonZero(emb) && isNonZero(mean) && Number.isFinite(cosine(emb, mean)))
        const negatives = insertAt(others, { embedding: new Float32Array(emb), addedAt: 0 }, pos)
        const r = matchWithNegatives(emb, mean, 0.5, negatives, true, margin)
        expect(r.fire).toBe(false)
        expect(r.reason).toBe('negative')
        if (!r.fire && r.reason === 'negative') blocked++
      }),
      { numRuns: RUNS },
    )
    if (process.env.NEGATIVES_DEBUG) {
      process.stderr.write(`Property 3: blocking case exercised in ${blocked} runs\n`)
    }
    expect(blocked).toBeGreaterThan(0)
  })

  it('Feature: 08-feedback-learning, Property 4: Far negatives never block — Validates: Requirements 1.6, 1.11', () => {
    let attempts = 0
    let evaluated = 0
    let othersBlocked = 0
    const arb = dim.chain((d) =>
      fc.record({
        emb: vecOf(d),
        noise: vecOf(d),
        scale: fc.float({ min: Math.fround(0), max: Math.fround(1), noNaN: true }),
        r: vecOf(d),
        others: fc.array(anyNeg(d), { maxLength: 5 }),
        pos: fc.nat(),
        margin: fc.option(fc.float({ min: Math.fround(0), max: Math.fround(0.5), noNaN: true }), {
          nil: undefined,
        }),
      }),
    )
    fc.assert(
      fc.property(arb, ({ emb, noise, scale, r, others, pos, margin }) => {
        attempts++
        fc.pre(isNonZero(emb))
        const mean = nearMean(emb, noise, scale)
        const m = margin ?? NEGATIVE_MARGIN
        const simMean = cosine(emb, mean)
        // The Float32 Negative is only orthogonal to within ORTHO_TOL, so the gap must exceed it.
        fc.pre(isNonZero(mean) && Number.isFinite(simMean) && simMean - m > ORTHO_TOL)
        const o = orthogonalTo(emb, r)
        fc.pre(isNonZero(o) && Math.abs(cosine(emb, o)) < ORTHO_TOL)
        evaluated++

        const orth: Negative = { embedding: o, addedAt: 0 }
        const alone = matchWithNegatives(emb, mean, 0.5, [orth], true, margin)
        expect(alone.fire).toBe(true)
        expect(alone.reason).toBe('ok')

        const without = matchWithNegatives(emb, mean, 0.5, others, true, margin)
        const withOrth = matchWithNegatives(emb, mean, 0.5, insertAt(others, orth, pos), true, margin)
        expect(withOrth.fire).toBe(without.fire)
        expect(withOrth.reason).toBe(without.reason)
        if (!without.fire) othersBlocked++
      }),
      { numRuns: RUNS },
    )
    if (process.env.NEGATIVES_DEBUG) {
      process.stderr.write(
        `Property 4: evaluated ${evaluated} of ${attempts} generated cases (${attempts - evaluated} skipped); mixed list already blocked in ${othersBlocked}\n`,
      )
    }
    expect(evaluated).toBeGreaterThan(0)
  })
})

describe('raiseThreshold – property tests', () => {
  const RUNS = 300
  const thresholdArb = fc.double({ min: -1, max: 2, noNaN: true })
  const stepArb = fc.option(fc.double({ min: -0.2, max: 0.2, noNaN: true }), { nil: undefined })
  const maxArb = fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined })
  const nonFinite = fc.constantFrom(NaN, Infinity, -Infinity)

  it('Feature: 08-feedback-learning, Property 5: raiseThreshold is bounded, monotonic and idempotent at max — Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8', () => {
    let exactRuns = 0
    let cappedRuns = 0
    fc.assert(
      fc.property(
        thresholdArb,
        thresholdArb,
        stepArb,
        maxArb,
        fc.integer({ min: 0, max: 60 }),
        (ta, tb, step, max, k) => {
          const s = Math.abs(step ?? THRESHOLD_STEP)
          const mx = max ?? THRESHOLD_MAX
          const f = (t: number): number => raiseThreshold(t, step, max)

          for (const t of [ta, tb]) {
            const r = f(t)
            expect(Number.isFinite(r)).toBe(true)
            expect(r).toBeLessThanOrEqual(mx)
            if (t <= mx) expect(r).toBeGreaterThanOrEqual(t)
            // Below the cap the result is exactly threshold + |step| (same float64 expression).
            // `t + s <= mx` rather than `t <= mx - s`: the subtraction can round up by one ulp.
            if (t + s <= mx) {
              expect(r === t + s).toBe(true)
              exactRuns++
            } else {
              expect(r === mx).toBe(true)
              cappedRuns++
            }
          }

          const [t1, t2] = ta <= tb ? [ta, tb] : [tb, ta]
          expect(f(t1)).toBeLessThanOrEqual(f(t2))

          expect(f(mx) === mx).toBe(true)
          expect(f(f(mx)) === mx).toBe(true)

          let prev = Math.min(ta, mx)
          for (let i = 0; i < k; i++) {
            const nextT = f(prev)
            expect(nextT).toBeLessThanOrEqual(mx)
            expect(nextT).toBeGreaterThanOrEqual(prev)
            prev = nextT
          }
        },
      ),
      { numRuns: RUNS },
    )

    // Non-finite arguments follow the defaults (Req 2.3, 2.4, 2.5).
    fc.assert(
      fc.property(thresholdArb, stepArb, maxArb, nonFinite, nonFinite, (t, step, max, bad, bad2) => {
        const mx = max ?? THRESHOLD_MAX
        expect(raiseThreshold(bad, step, max)).toBe(mx)
        expect(raiseThreshold(t, bad, max)).toBe(raiseThreshold(t, THRESHOLD_STEP, max))
        expect(raiseThreshold(t, step, bad)).toBe(raiseThreshold(t, step, THRESHOLD_MAX))
        expect(raiseThreshold(t, bad, bad2)).toBe(raiseThreshold(t, THRESHOLD_STEP, THRESHOLD_MAX))
        expect(raiseThreshold(bad, bad2, bad)).toBe(THRESHOLD_MAX)
        for (const r of [raiseThreshold(t, bad, max), raiseThreshold(t, step, bad), raiseThreshold(bad, step, bad2)]) {
          expect(Number.isFinite(r)).toBe(true)
        }
      }),
      { numRuns: RUNS },
    )

    if (process.env.NEGATIVES_DEBUG) {
      process.stderr.write(`Property 5: exact step in ${exactRuns} checks, capped in ${cappedRuns}\n`)
    }
    expect(exactRuns).toBeGreaterThan(0)
    expect(cappedRuns).toBeGreaterThan(0)
  })
})

describe('addNegative – property tests', () => {
  const RUNS = 300

  type Kind = 'random' | 'scaled' | 'noise' | 'copy' | 'zero' | 'other'
  interface Item {
    kind: Kind
    v: Float32Array
    other: Float32Array
    ref: number
    factor: number
    noise: Float32Array
    addedAt: number
  }

  const elem = fc.float({ min: Math.fround(-1), max: Math.fround(1), noNaN: true })
  const vecOf = (d: number): fc.Arbitrary<Float32Array> =>
    fc.array(elem, { minLength: d, maxLength: d }).map((a) => new Float32Array(a))
  const otherLenVec = (d: number): fc.Arbitrary<Float32Array> =>
    fc
      .integer({ min: 1, max: 13 })
      .filter((n) => n !== d)
      .chain(vecOf)
  const kindArb: fc.Arbitrary<Kind> = fc.oneof(
    { weight: 4, arbitrary: fc.constant<Kind>('random') },
    { weight: 3, arbitrary: fc.constant<Kind>('scaled') },
    { weight: 3, arbitrary: fc.constant<Kind>('noise') },
    { weight: 2, arbitrary: fc.constant<Kind>('copy') },
    { weight: 1, arbitrary: fc.constant<Kind>('zero') },
    { weight: 1, arbitrary: fc.constant<Kind>('other') },
  )
  /** Small range so ties are common, with an occasional NaN. */
  const addedAtArb = fc.oneof(
    { weight: 9, arbitrary: fc.integer({ min: 0, max: 6 }) },
    { weight: 1, arbitrary: fc.constant(NaN) },
  )
  const itemArb = (d: number): fc.Arbitrary<Item> =>
    fc.record({
      kind: kindArb,
      v: vecOf(d),
      other: otherLenVec(d),
      ref: fc.nat(),
      factor: fc.float({ min: Math.fround(0.01), max: Math.fround(100), noNaN: true }),
      noise: vecOf(d),
      addedAt: addedAtArb,
    })
  const maxArb = fc.oneof(
    fc.constantFrom<number | undefined>(undefined, 20, 2.7, 0, -3, NaN, Infinity),
    fc.integer({ min: 1, max: 8 }),
  )

  /** Build an embedding; scaled / noise / copy derive from an earlier embedding (`pool`) when there is one. */
  function build(item: Item, pool: Float32Array[], d: number): Float32Array {
    const ref = pool.length > 0 ? pool[item.ref % pool.length] : item.v
    switch (item.kind) {
      case 'random':
        return item.v
      case 'scaled':
        return Float32Array.from(ref, (x) => x * item.factor)
      case 'noise': {
        let sq = 0
        for (const x of ref) sq += x * x
        // Perturbation of at most 1e-4 relative to |ref|.
        const eps = (1e-4 * Math.sqrt(sq)) / Math.sqrt(Math.max(1, ref.length))
        return Float32Array.from(ref, (x, i) => x + eps * (item.noise[i % item.noise.length] ?? 0))
      }
      case 'copy':
        return new Float32Array(ref)
      case 'zero':
        return new Float32Array(d)
      case 'other':
        return item.other
    }
  }

  function nonZero(v: Float32Array): boolean {
    return v.some((x) => x !== 0)
  }

  /** `similar` semantics: same length, both non-zero, finite cosine; else null. */
  function sim(a: Float32Array, b: Float32Array): number | null {
    if (a.length !== b.length) return null
    if (!nonZero(a) || !nonZero(b)) return null
    const c = cosine(a, b)
    return Number.isFinite(c) ? c : null
  }

  function nearDup(a: Negative, b: Negative): boolean {
    const s = sim(a.embedding, b.embedding)
    return s !== null && s >= NEAR_DUPLICATE_COSINE
  }

  /** addedAt ascending, non-finite after every finite value, non-finite values equal. */
  function cmpAddedAt(a: number, b: number): number {
    const fa = Number.isFinite(a)
    const fb = Number.isFinite(b)
    if (fa && !fb) return -1
    if (!fa && fb) return 1
    if (!fa && !fb) return 0
    if (a < b) return -1
    if (a > b) return 1
    return 0
  }

  /** Effective maximum per Req 3.1. */
  function effectiveCap(max: number | undefined): number {
    if (max === undefined || !Number.isFinite(max)) return MAX_NEGATIVES
    const f = Math.floor(max)
    return f < 1 ? 1 : f
  }

  /** De-duplicated input: order by addedAt (non-finite last), ties by index; keep unless a near-duplicate of a kept item. */
  function dedupInput(list: Negative[]): Negative[] {
    const order = list
      .map((n, i) => ({ n, i }))
      .sort((a, b) => cmpAddedAt(a.n.addedAt, b.n.addedAt) || a.i - b.i)
    const kept: Negative[] = []
    for (const { n } of order) {
      if (!kept.some((k) => nearDup(k, n))) kept.push(n)
    }
    return kept
  }

  it('Feature: 08-feedback-learning, Property 6: addNegative is bounded, de-duplicated, keeps next, sorted, sourced and pure — Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.8, 3.9', () => {
    let inputDupRuns = 0
    let nextDupRuns = 0
    let capDropRuns = 0
    let nanRuns = 0

    const arb = fc.integer({ min: 2, max: 12 }).chain((d) =>
      fc.record({
        d: fc.constant(d),
        items: fc.array(itemArb(d), { maxLength: 30 }),
        nextItem: itemArb(d),
        max: maxArb,
      }),
    )

    fc.assert(
      fc.property(arb, ({ d, items, nextItem, max }) => {
        const pool: Float32Array[] = []
        const list: Negative[] = []
        for (const item of items) {
          const e = build(item, pool, d)
          pool.push(e)
          list.push({ embedding: e, addedAt: item.addedAt })
        }
        const next: Negative = { embedding: build(nextItem, pool, d), addedAt: nextItem.addedAt }

        const cap = effectiveCap(max)
        const kept = dedupInput(list)
        const nextIsDup = kept.some((k) => nearDup(k, next))

        // Coverage bookkeeping.
        let hasInputDup = false
        for (let i = 0; i < list.length && !hasInputDup; i++) {
          for (let j = i + 1; j < list.length; j++) {
            if (nearDup(list[i], list[j])) {
              hasInputDup = true
              break
            }
          }
        }
        if (hasInputDup) inputDupRuns++
        if (nextIsDup) nextDupRuns++
        if (kept.length + (nextIsDup ? 0 : 1) > cap) capDropRuns++
        if (list.some((n) => Number.isNaN(n.addedAt)) || Number.isNaN(next.addedAt)) nanRuns++

        // Snapshot inputs.
        const listRef = list
        const itemRefs = [...list]
        const snapshot = list.map((n) => ({ embedding: Array.from(n.embedding), addedAt: n.addedAt }))
        const nextEmbeddingRef = next.embedding
        const nextEmbedding = Array.from(next.embedding)
        const nextAddedAt = next.addedAt

        const r = max === undefined ? addNegative(list, next) : addNegative(list, next, max)

        // 1. Bounded.
        expect(r.length).toBeLessThanOrEqual(cap)

        // 2. No two near-duplicates.
        for (let i = 0; i < r.length; i++) {
          for (let j = i + 1; j < r.length; j++) {
            expect(nearDup(r[i], r[j])).toBe(false)
          }
        }

        // 3. next kept unless it is a near-duplicate of a kept input item.
        expect(r.includes(next)).toBe(!nextIsDup)

        // 5. Sourced from list or next, no item twice.
        const pos = (x: Negative): number => (x === next ? list.length : list.indexOf(x))
        for (const x of r) expect(pos(x)).toBeGreaterThanOrEqual(0)
        expect(new Set(r).size).toBe(r.length)

        // 4. Ordered by addedAt (non-finite last); ties by input index, next last.
        for (let i = 0; i + 1 < r.length; i++) {
          const c = cmpAddedAt(r[i].addedAt, r[i + 1].addedAt)
          expect(c).toBeLessThanOrEqual(0)
          if (c === 0) expect(pos(r[i])).toBeLessThan(pos(r[i + 1]))
        }

        // 6. Inputs not mutated.
        expect(list).toBe(listRef)
        expect(list).toHaveLength(itemRefs.length)
        list.forEach((n, i) => {
          expect(n).toBe(itemRefs[i])
          expect(Array.from(n.embedding)).toEqual(snapshot[i].embedding)
          expect(Object.is(n.addedAt, snapshot[i].addedAt)).toBe(true)
        })
        expect(next.embedding).toBe(nextEmbeddingRef)
        expect(Array.from(next.embedding)).toEqual(nextEmbedding)
        expect(Object.is(next.addedAt, nextAddedAt)).toBe(true)
      }),
      { numRuns: RUNS },
    )

    if (process.env.NEGATIVES_DEBUG) {
      process.stderr.write(
        `Property 6: input near-duplicate pair in ${inputDupRuns} runs; next near-duplicate of a kept item in ${nextDupRuns}; cap dropped items in ${capDropRuns}; NaN addedAt in ${nanRuns}\n`,
      )
    }
    expect(inputDupRuns).toBeGreaterThan(0)
    expect(nextDupRuns).toBeGreaterThan(0)
    expect(capDropRuns).toBeGreaterThan(0)
    expect(nanRuns).toBeGreaterThan(0)
  })
})

describe('negatives – robustness and purity (property tests)', () => {
  const RUNS = 300

  /** One generated call set: the same inputs feed all three functions. */
  interface Case {
    emb: Float32Array
    mean: Float32Array
    threshold: number
    negatives: unknown
    base: boolean
    margin: number | undefined
    step: number | undefined
    max: number | undefined
    next: unknown
  }

  const wildElem = fc.oneof(fc.float(), fc.constantFrom(NaN, Infinity, -Infinity, 0, -0))
  const cleanElem = fc.float({ min: Math.fround(-1), max: Math.fround(1), noNaN: true })
  const cleanVecOf = (d: number): fc.Arbitrary<Float32Array> =>
    fc.array(cleanElem, { minLength: d, maxLength: d }).map((a) => new Float32Array(a))
  /** Length d: wild elements, clean elements, or an explicit zero vector. */
  const wildVecOf = (d: number): fc.Arbitrary<Float32Array> =>
    fc.oneof(
      { weight: 4, arbitrary: fc.array(wildElem, { minLength: d, maxLength: d }).map((a) => new Float32Array(a)) },
      { weight: 3, arbitrary: cleanVecOf(d) },
      { weight: 1, arbitrary: fc.constant(d).map((n) => new Float32Array(n)) },
    )
  /** Any length 0..10, plus explicit empty arrays. */
  const wildVecAnyLen: fc.Arbitrary<Float32Array> = fc.oneof(
    { weight: 5, arbitrary: fc.integer({ min: 0, max: 10 }).chain(wildVecOf) },
    { weight: 1, arbitrary: fc.constant(0).map((n) => new Float32Array(n)) },
  )
  /** Mostly length d, so comparable pairs are common; otherwise any length (mismatches). */
  const wildVec = (d: number): fc.Arbitrary<Float32Array> =>
    fc.oneof({ weight: 3, arbitrary: wildVecOf(d) }, { weight: 1, arbitrary: wildVecAnyLen })

  const wildNum = fc.oneof(fc.double(), fc.constantFrom(NaN, Infinity, -Infinity, 0, -0, -3, 2.7))
  const wildOpt = fc.option(wildNum, { nil: undefined })

  /** Fresh junk values (never well-formed Negatives). */
  function junk(k: number): unknown {
    switch (k) {
      case 0:
        return null
      case 1:
        return undefined
      case 2:
        return {}
      case 3:
        return { embedding: [1, 2] }
      case 4:
        return { embedding: new Float32Array(2), addedAt: '5' }
      case 5:
        return 42
      case 6:
        return 'negative'
      default:
        return NaN
    }
  }
  const junkItem: fc.Arbitrary<unknown> = fc.integer({ min: 0, max: 7 }).map(junk)
  /** A non-array value in place of the Negative list. */
  const nonArrayList: fc.Arbitrary<unknown> = fc
    .integer({ min: 0, max: 4 })
    .map((k) => [null, undefined, {}, 'list', 7][k])

  const validNeg = (d: number): fc.Arbitrary<Negative> =>
    fc.record({ embedding: cleanVecOf(d), addedAt: fc.integer({ min: 0, max: 1000 }) })
  const wildNeg = (d: number): fc.Arbitrary<Negative> => fc.record({ embedding: wildVec(d), addedAt: wildNum })
  const listItem = (d: number): fc.Arbitrary<unknown> =>
    fc.oneof(
      { weight: 3, arbitrary: validNeg(d) },
      { weight: 3, arbitrary: wildNeg(d) },
      { weight: 2, arbitrary: junkItem },
    )
  const wildList = (d: number): fc.Arbitrary<unknown> =>
    fc.oneof(
      { weight: 6, arbitrary: fc.array(listItem(d), { maxLength: 8 }) },
      { weight: 1, arbitrary: nonArrayList },
    )

  const wildCase: fc.Arbitrary<Case> = fc.integer({ min: 0, max: 10 }).chain((d) =>
    fc.record({
      emb: wildVec(d),
      mean: wildVec(d),
      threshold: wildNum,
      negatives: wildList(d),
      base: fc.boolean(),
      margin: wildOpt,
      step: wildOpt,
      max: wildOpt,
      next: fc.oneof(validNeg(d), wildNeg(d), junkItem),
    }),
  )

  /** Well-formed inputs; optionally a copy of emb in the list and as next (blocking and de-duplication paths). */
  const validCase: fc.Arbitrary<Case> = fc.integer({ min: 1, max: 12 }).chain((d) =>
    fc
      .record({
        emb: cleanVecOf(d),
        mean: cleanVecOf(d),
        threshold: fc.double({ min: 0, max: 1, noNaN: true }),
        negatives: fc.array(validNeg(d), { maxLength: 8 }),
        base: fc.boolean(),
        margin: fc.option(fc.double({ min: 0, max: 0.5, noNaN: true }), { nil: undefined }),
        step: fc.option(fc.double({ min: -0.2, max: 0.2, noNaN: true }), { nil: undefined }),
        max: fc.option(fc.integer({ min: 1, max: 10 }), { nil: undefined }),
        next: validNeg(d),
        copyInList: fc.boolean(),
        copyAsNext: fc.boolean(),
      })
      .map(({ copyInList, copyAsNext, ...c }): Case => {
        const negatives = copyInList ? [...c.negatives, { embedding: new Float32Array(c.emb), addedAt: 0 }] : c.negatives
        const next = copyAsNext ? { embedding: new Float32Array(c.emb), addedAt: 1 } : c.next
        return { ...c, negatives, next }
      }),
  )

  function isValidNegative(x: unknown): x is Negative {
    return (
      typeof x === 'object' &&
      x !== null &&
      (x as Negative).embedding instanceof Float32Array &&
      typeof (x as Negative).addedAt === 'number'
    )
  }

  /** Effective maximum per Req 3.1. */
  function capOf(max: number | undefined): number {
    if (max === undefined || !Number.isFinite(max)) return MAX_NEGATIVES
    const f = Math.floor(max)
    return f < 1 ? 1 : f
  }

  function call(c: Case): { m: ReturnType<typeof matchWithNegatives>; t: number; a: Negative[] } {
    const negatives = c.negatives as Negative[]
    return {
      m: matchWithNegatives(c.emb, c.mean, c.threshold, negatives, c.base, c.margin),
      t: raiseThreshold(c.threshold, c.step, c.max),
      a: addNegative(negatives, c.next as Negative, c.max),
    }
  }

  it('Feature: 08-feedback-learning, Property 7: Arbitrary input never throws and results keep their shape — Validates: Requirements 4.1, 4.2, 1.2, 3.7', () => {
    const seen = { nan: 0, infinite: 0, zeroVector: 0, emptyVector: 0, mismatchedLength: 0, junkItem: 0 }

    fc.assert(
      fc.property(wildCase, (c) => {
        // Coverage bookkeeping over every vector and number that reaches the functions.
        const items: unknown[] = Array.isArray(c.negatives) ? c.negatives : []
        const vectors = [c.emb, c.mean]
        const numbers: number[] = [c.threshold]
        for (const x of [c.margin, c.step, c.max]) if (x !== undefined) numbers.push(x)
        for (const n of [...items, c.next]) {
          if (isValidNegative(n)) {
            vectors.push(n.embedding)
            numbers.push(n.addedAt)
          }
        }
        const values = [...numbers, ...vectors.flatMap((v) => Array.from(v))]
        if (values.some((x) => Number.isNaN(x))) seen.nan++
        if (values.some((x) => x === Infinity || x === -Infinity)) seen.infinite++
        if (vectors.some((v) => v.length > 0 && v.every((x) => x === 0))) seen.zeroVector++
        if (vectors.some((v) => v.length === 0)) seen.emptyVector++
        if (vectors.some((v) => v.length !== c.emb.length)) seen.mismatchedLength++
        if (!Array.isArray(c.negatives) || items.some((n) => !isValidNegative(n)) || !isValidNegative(c.next)) {
          seen.junkItem++
        }

        // A throw from any of the three calls fails the property.
        const { m, t, a } = call(c)

        // matchWithNegatives keeps the NegativeMatch shape; Property 1 still holds.
        expect(typeof m.fire).toBe('boolean')
        expect(['base', 'negative', 'ok']).toContain(m.reason)
        if (m.nearestNegative !== null) {
          expect(typeof m.nearestNegative).toBe('number')
          expect(Number.isFinite(m.nearestNegative)).toBe(true)
          expect(m.nearestNegative).toBeGreaterThanOrEqual(-1)
          expect(m.nearestNegative).toBeLessThanOrEqual(1)
        }
        if (!c.base) expect(m).toEqual(BASE_FALSE)

        // raiseThreshold: finite and capped by the effective max (finite max, otherwise 0.95).
        const effMax = c.max !== undefined && Number.isFinite(c.max) ? c.max : THRESHOLD_MAX
        expect(typeof t).toBe('number')
        expect(Number.isFinite(t)).toBe(true)
        expect(t).toBeLessThanOrEqual(effMax)

        // addNegative: an array of well-formed Negatives, within the cap, drawn from the inputs.
        expect(Array.isArray(a)).toBe(true)
        expect(a.length).toBeLessThanOrEqual(capOf(c.max))
        const sources = new Set<unknown>([...items, c.next])
        for (const x of a) {
          expect(isValidNegative(x)).toBe(true)
          expect(sources.has(x)).toBe(true)
        }
      }),
      { numRuns: RUNS },
    )

    if (process.env.NEGATIVES_DEBUG) {
      process.stderr.write(
        `Property 7: NaN in ${seen.nan} runs; infinite in ${seen.infinite}; zero vector in ${seen.zeroVector}; empty vector in ${seen.emptyVector}; mismatched length in ${seen.mismatchedLength}; junk item in ${seen.junkItem}\n`,
      )
    }
    expect(seen.nan).toBeGreaterThan(0)
    expect(seen.infinite).toBeGreaterThan(0)
    expect(seen.zeroVector).toBeGreaterThan(0)
    expect(seen.emptyVector).toBeGreaterThan(0)
    expect(seen.mismatchedLength).toBeGreaterThan(0)
    expect(seen.junkItem).toBeGreaterThan(0)
  })

  interface ItemSnap {
    ref: unknown
    embedding: unknown
    values: unknown[] | null
    addedAt: unknown
  }

  function snapItem(x: unknown): ItemSnap {
    if (typeof x !== 'object' || x === null) return { ref: x, embedding: undefined, values: null, addedAt: undefined }
    const o = x as { embedding?: unknown; addedAt?: unknown }
    const e = o.embedding
    const values = e instanceof Float32Array ? Array.from(e) : Array.isArray(e) ? [...(e as unknown[])] : null
    return { ref: x, embedding: e, values, addedAt: o.addedAt }
  }

  /** Element-wise Object.is, so NaN equals NaN and -0 differs from 0. */
  function sameValues(a: ArrayLike<unknown>, b: ArrayLike<unknown>): boolean {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
    return true
  }

  function checkItem(x: unknown, s: ItemSnap): void {
    expect(Object.is(x, s.ref)).toBe(true)
    if (typeof x !== 'object' || x === null) return
    const o = x as { embedding?: unknown; addedAt?: unknown }
    expect(Object.is(o.embedding, s.embedding)).toBe(true)
    if (s.values !== null) expect(sameValues(o.embedding as ArrayLike<unknown>, s.values)).toBe(true)
    expect(Object.is(o.addedAt, s.addedAt)).toBe(true)
  }

  /** Snapshot every input of a Case; the returned function asserts nothing changed. */
  function snapshot(c: Case): () => void {
    const emb = c.emb
    const embValues = Array.from(c.emb)
    const mean = c.mean
    const meanValues = Array.from(c.mean)
    const listRef = c.negatives
    const listSelf = snapItem(c.negatives)
    const listItems = Array.isArray(c.negatives) ? (c.negatives as unknown[]).map(snapItem) : null
    const next = snapItem(c.next)
    return () => {
      expect(sameValues(emb, embValues)).toBe(true)
      expect(sameValues(mean, meanValues)).toBe(true)
      expect(Object.is(c.negatives, listRef)).toBe(true)
      if (listItems === null) {
        checkItem(c.negatives, listSelf)
      } else {
        const list = c.negatives as unknown[]
        expect(list).toHaveLength(listItems.length)
        list.forEach((x, i) => checkItem(x, listItems[i]))
      }
      checkItem(c.next, next)
    }
  }

  it('Feature: 08-feedback-learning, Property 8: Purity — no function mutates its inputs — Validates: Requirements 1.12, 2.9, 3.10, 4.3', () => {
    let validRuns = 0
    let wildRuns = 0
    const arb = fc.oneof(
      validCase.map((c) => ({ wild: false, c })),
      wildCase.map((c) => ({ wild: true, c })),
    )

    fc.assert(
      fc.property(arb, ({ wild, c }) => {
        if (wild) wildRuns++
        else validRuns++
        const negatives = c.negatives as Negative[]
        const next = c.next as Negative
        const unchanged = snapshot(c)

        const m1 = matchWithNegatives(c.emb, c.mean, c.threshold, negatives, c.base, c.margin)
        unchanged()
        const m2 = matchWithNegatives(c.emb, c.mean, c.threshold, negatives, c.base, c.margin)
        unchanged()
        expect(m2.fire).toBe(m1.fire)
        expect(m2.reason).toBe(m1.reason)
        expect(Object.is(m2.nearestNegative, m1.nearestNegative)).toBe(true)

        const t1 = raiseThreshold(c.threshold, c.step, c.max)
        const t2 = raiseThreshold(c.threshold, c.step, c.max)
        expect(Object.is(t2, t1)).toBe(true)

        const a1 = addNegative(negatives, next, c.max)
        unchanged()
        const a2 = addNegative(negatives, next, c.max)
        unchanged()
        expect(a2).toHaveLength(a1.length)
        a1.forEach((x, i) => expect(a2[i]).toBe(x))
      }),
      { numRuns: RUNS },
    )

    if (process.env.NEGATIVES_DEBUG) {
      process.stderr.write(`Property 8: valid inputs in ${validRuns} runs; wild inputs in ${wildRuns}\n`)
    }
    expect(validRuns).toBeGreaterThan(0)
    expect(wildRuns).toBeGreaterThan(0)
  })
})

describe('negatives – package exports', () => {
  it('exposes the three functions as the same references (Req 4.1)', () => {
    expect(core.matchWithNegatives).toBe(matchWithNegatives)
    expect(core.raiseThreshold).toBe(raiseThreshold)
    expect(core.addNegative).toBe(addNegative)
  })

  it('exposes the five constants with their values (Req 4.1)', () => {
    expect(core.NEGATIVE_MARGIN).toBe(0.02)
    expect(core.THRESHOLD_STEP).toBe(0.02)
    expect(core.THRESHOLD_MAX).toBe(0.95)
    expect(core.MAX_NEGATIVES).toBe(20)
    expect(core.NEAR_DUPLICATE_COSINE).toBe(0.98)
  })

  it('exposes the Negative and NegativeMatch types (Req 4.1)', () => {
    const n: core.Negative = { embedding: vec([1, 0, 0]), addedAt: 0 }
    const r: core.NegativeMatch = core.matchWithNegatives(vec([1, 0, 0]), vec([1, 0, 0]), 0.5, [n], true)
    expect(r).toEqual({ fire: false, reason: 'negative', nearestNegative: 1 })
  })
})
