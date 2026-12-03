import { cosine } from './cosine'

/** Default similarity margin for `matchWithNegatives` (Req 1.8). */
export const NEGATIVE_MARGIN = 0.02
/** Default threshold step for `raiseThreshold` (Req 2.4). */
export const THRESHOLD_STEP = 0.02
/** Default threshold cap for `raiseThreshold` (Req 2.5). */
export const THRESHOLD_MAX = 0.95
/** Default maximum length of a Negative list (Req 3.1). */
export const MAX_NEGATIVES = 20
/** Cosine similarity at or above which two Embeddings are Near-duplicates (Req 3.2). */
export const NEAR_DUPLICATE_COSINE = 0.98

/** An Embedding a person marked wrong for one sound. Embedding only, never audio. */
export interface Negative {
  embedding: Float32Array
  /** UTC milliseconds. */
  addedAt: number
}

/** Result of `matchWithNegatives` (Req 1). */
export interface NegativeMatch {
  fire: boolean
  reason: 'base' | 'negative' | 'ok'
  nearestNegative: number | null
}

/** True when no element is non-zero. An empty vector counts as zero; NaN counts as non-zero. */
function isZeroVector(v: Float32Array): boolean {
  for (let i = 0; i < v.length; i++) if (v[i] !== 0) return false
  return true
}

/**
 * Cosine similarity, or null when the pair is not comparable:
 * lengths differ, either vector has zero magnitude, or the cosine is not finite.
 */
function similar(a: Float32Array, b: Float32Array): number | null {
  if (a.length !== b.length) return null
  if (isZeroVector(a) || isZeroVector(b)) return null
  const c = cosine(a, b)
  return Number.isFinite(c) ? c : null
}

/** Guard for Negatives read from JSON storage. A NaN `addedAt` is still a number (it sorts last). */
function isNegative(x: unknown): x is Negative {
  return (
    typeof x === 'object' &&
    x !== null &&
    (x as Negative).embedding instanceof Float32Array &&
    typeof (x as Negative).addedAt === 'number'
  )
}

function isNearDuplicate(a: Negative, b: Negative): boolean {
  const s = similar(a.embedding, b.embedding)
  return s !== null && s >= NEAR_DUPLICATE_COSINE
}

/** A Negative decorated with its input position; `next` gets index `list.length`. */
interface Ranked {
  item: Negative
  index: number
  isNext: boolean
}

/**
 * The single ordering used by `addNegative` (Req 3.4, 3.5, 3.6):
 * `addedAt` ascending (non-finite after every finite value, non-finite values equal),
 * then input index (`next` has the largest index, so it comes last on ties).
 */
function compareRanked(a: Ranked, b: Ranked): number {
  const aFinite = Number.isFinite(a.item.addedAt)
  const bFinite = Number.isFinite(b.item.addedAt)
  if (aFinite && !bFinite) return -1
  if (!aFinite && bFinite) return 1
  if (aFinite && bFinite) {
    if (a.item.addedAt < b.item.addedAt) return -1
    if (a.item.addedAt > b.item.addedAt) return 1
  }
  if (a.index < b.index) return -1
  if (a.index > b.index) return 1
  return 0
}

/** Drop the oldest entries other than `next` until the list fits `cap`. Input must be sorted. */
function capOldest(sorted: Ranked[], cap: number): Ranked[] {
  let excess = sorted.length - cap
  if (excess <= 0) return sorted
  const out: Ranked[] = []
  for (const r of sorted) {
    if (excess > 0 && !r.isNext) {
      excess--
      continue
    }
    out.push(r)
  }
  return out
}

/**
 * Apply a sound's Negatives after the Base decision (Req 1).
 * Never turns a non-firing frame into a firing one (Req 1.1). Blocks a firing frame when the
 * nearest Considered negative is at least `simMean - margin` (Req 1.5). If the Sound mean is
 * not comparable, the Base decision stands (Req 1.7). Pure (Req 1.12, 4.3).
 */
export function matchWithNegatives(
  emb: Float32Array,
  mean: Float32Array,
  threshold: number,
  negatives: Negative[],
  base: boolean,
  margin: number = NEGATIVE_MARGIN,
): NegativeMatch {
  // The threshold is already part of `base`; accepted only for API compatibility (Req 1.9).
  void threshold
  const m = Number.isFinite(margin) ? margin : NEGATIVE_MARGIN

  if (!base) return { fire: false, reason: 'base', nearestNegative: null }

  let nearest: number | null = null
  if (Array.isArray(negatives)) {
    for (const n of negatives as unknown[]) {
      if (!isNegative(n)) continue
      const s = similar(emb, n.embedding)
      if (s === null) continue
      if (nearest === null || s > nearest) nearest = s
    }
  }

  if (nearest === null) return { fire: true, reason: 'ok', nearestNegative: null }

  const simMean = similar(emb, mean)
  if (simMean === null) return { fire: true, reason: 'ok', nearestNegative: nearest }

  if (nearest >= simMean - m) return { fire: false, reason: 'negative', nearestNegative: nearest }
  return { fire: true, reason: 'ok', nearestNegative: nearest }
}

/**
 * Raise a sound's threshold one bounded step after a false alarm (Req 2):
 * `min(max, threshold + |step|)`. A non-finite threshold returns `max`; a non-finite
 * `step` or `max` uses the default. Does not round. Pure (Req 2.9, 4.3).
 */
export function raiseThreshold(
  threshold: number,
  step: number = THRESHOLD_STEP,
  max: number = THRESHOLD_MAX,
): number {
  const s = Number.isFinite(step) ? Math.abs(step) : THRESHOLD_STEP
  const mx = Number.isFinite(max) ? max : THRESHOLD_MAX
  if (!Number.isFinite(threshold)) return mx
  return Math.min(mx, threshold + s)
}

/**
 * Add `next` to a sound's Negative list (Req 3). The result is de-duplicated (older item kept),
 * ordered by `addedAt` ascending, capped by dropping the oldest items other than `next`, and
 * contains `next` unless it is a Near-duplicate of a kept Negative. Malformed items are dropped.
 * Returns a new array of the same Negative objects; inputs are not mutated (Req 3.8, 3.10, 4.3).
 */
export function addNegative(list: Negative[], next: Negative, max: number = MAX_NEGATIVES): Negative[] {
  const cap = Number.isFinite(max) ? Math.max(1, Math.floor(max)) : MAX_NEGATIVES
  const source: unknown[] = Array.isArray(list) ? list : []

  const cleaned: Ranked[] = []
  source.forEach((item, index) => {
    if (isNegative(item)) cleaned.push({ item, index, isNext: false })
  })
  cleaned.sort(compareRanked)

  const kept: Ranked[] = []
  for (const r of cleaned) {
    if (!kept.some((k) => isNearDuplicate(k.item, r.item))) kept.push(r)
  }

  if (!isNegative(next) || kept.some((k) => isNearDuplicate(k.item, next))) {
    return capOldest(kept, cap).map((r) => r.item)
  }

  const withNext: Ranked[] = [...kept, { item: next, index: source.length, isNext: true }]
  withNext.sort(compareRanked)
  return capOldest(withNext, cap).map((r) => r.item)
}
