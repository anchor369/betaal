/**
 * Audio utility functions for pure frame analysis.
 * Bug 7: use frameRms (true RMS of a PCM frame) instead of embedding L2
 * energy to pick the best sample during teach flow.
 */

/**
 * Compute the RMS (root mean square) of a PCM audio frame.
 * Returns 0 for an empty frame.
 */
export function frameRms(frame: Float32Array): number {
  if (frame.length === 0) return 0
  let sum = 0
  for (let i = 0; i < frame.length; i++) {
    sum += frame[i] * frame[i]
  }
  return Math.sqrt(sum / frame.length)
}
