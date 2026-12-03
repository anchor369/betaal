/**
 * Pure, chunk-invariant linear resampler.
 *
 * Key design: a chunk emits only the output samples whose interpolation window
 * (`lo` and `lo+1`) lies ENTIRELY within that chunk. The last output sample of
 * a chunk always satisfies `floor(srcPos) <= chunk.length - 2` so that
 * `hi = lo + 1` never needs to be clamped to `chunk.length - 1`.
 *
 * Samples whose `srcPos` straddles the boundary (i.e. `srcPos ∈ [L-1, L)`)
 * are deferred to the next chunk, where `frac` is set to a small negative
 * value. The right neighbour (`prevTail`) of those boundary samples must be
 * passed from one call to the next.
 *
 * Phase carry formula: `nextFrac = frac + outLen * ratio - chunk.length`.
 * This can be negative (in `(-ratio, 0]`) when the next output straddles the
 * chunk boundary; `prevTail` supplies the missing left neighbour.
 *
 * Bug 8 fix: the original useAudioFramer used `frac = totalNative - outLen*ratio`
 * which resets the phase to a within-chunk offset and breaks chunk-invariance.
 */

/**
 * Resample `chunk` to a lower sample rate using linear interpolation.
 *
 * @param chunk     Input samples at the native rate.
 * @param ratio     Native rate / target rate  (e.g. 44100 / 16000 = 2.75625).
 * @param frac      Phase carry from the previous call.  Pass 0 for the first chunk.
 *                  Encodes the position of the next output sample within this chunk;
 *                  may be negative when the sample straddles the previous boundary.
 * @param prevTail  Last sample of the previous chunk.  Pass 0 for the first chunk.
 *                  Used only when `frac < 0` to interpolate the boundary sample.
 * @returns `{ out, frac, tail }` — resampled output, next phase carry, and the
 *          last sample of this chunk (pass as `prevTail` on the next call).
 */
export function resampleLinear(
  chunk: Float32Array,
  ratio: number,
  frac: number,
  prevTail = 0,
): { out: Float32Array; frac: number; tail: number } {
  if (chunk.length === 0) {
    return { out: new Float32Array(0), frac, tail: prevTail }
  }

  // Include output sample k only when its full interpolation window fits in this chunk:
  //   floor(frac + k * ratio) <= chunk.length - 2
  //   frac + k * ratio < chunk.length - 1
  //   k < (chunk.length - 1 - frac) / ratio
  //
  // outLen = number of non-negative integers k satisfying the above.
  // For non-negative-reals X, #{k ∈ ℤ≥0 : k < X} = ceil(X) when X is not an integer,
  // = X when it is.  However we want STRICT inequality, so:
  //   outLen = floor((chunk.length - 1 - frac) / ratio) + 1   (when chunk.length - 1 > frac)
  //   outLen = 0                                               (otherwise)
  //
  // Extra guard: if frac > chunk.length - 1, every sample lies past the end; output nothing.
  // It must agree with the formula below, which INCLUDES a sample landing exactly on
  // chunk.length - 1 (t = 0 there, so the missing right neighbour is never read). A `>=`
  // here dropped that sample from a chunk while a longer one-shot kept it (chunk-invariance
  // broke for exact ratios such as 48000/16000 = 3).
  let outLen: number
  if (frac > chunk.length - 1) {
    outLen = 0
  } else {
    outLen = Math.floor((chunk.length - 1 - frac) / ratio) + 1
  }

  const out = new Float32Array(outLen)

  for (let i = 0; i < outLen; i++) {
    const srcPos = frac + i * ratio
    if (srcPos < 0) {
      // Boundary sample: srcPos is in (-ratio, 0).
      // The left neighbour is prevTail (at virtual index −1 of this chunk).
      // lo = floor(srcPos) is -1; t = srcPos − (−1) = srcPos + 1 ∈ (0, 1).
      const t = srcPos + 1   // = srcPos - floor(srcPos) when floor(srcPos) === -1
      out[i] = prevTail * (1 - t) + (chunk[0] ?? 0) * t
    } else {
      const lo = Math.floor(srcPos)
      // lo <= chunk.length - 1. When lo === chunk.length - 1, srcPos is exactly the last
      // sample, t === 0 and chunk[hi] (undefined -> 0) is multiplied by 0.
      const hi = lo + 1
      const t = srcPos - lo
      out[i] = (chunk[lo] ?? 0) * (1 - t) + (chunk[hi] ?? 0) * t
    }
  }

  // Phase carry: position of next output sample relative to start of NEXT chunk.
  const nextFrac = frac + outLen * ratio - chunk.length
  const tail = chunk[chunk.length - 1] ?? prevTail

  return { out, frac: nextFrac, tail }
}
