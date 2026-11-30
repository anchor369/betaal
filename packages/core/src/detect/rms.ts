export type AccelSample = { t: number; x: number; y: number; z: number }

/**
 * Compute the RMS of acceleration magnitude over the last `windowMs` milliseconds.
 *
 * Gravity removal: subtract the mean x, y, z of all samples in the window
 * from each sample before computing magnitude. This removes the DC offset
 * (static gravity component), leaving only the dynamic acceleration.
 *
 * Returns 0 if no samples fall within the window.
 */
export function windowRms(samples: AccelSample[], windowMs: number): number {
  if (samples.length === 0) return 0

  // Find the latest timestamp to define the window boundary
  const latest = samples[samples.length - 1].t
  const cutoff = latest - windowMs

  const windowed = samples.filter((s) => s.t > cutoff)
  if (windowed.length === 0) return 0

  // Compute mean of each axis (DC offset / gravity estimate)
  const n = windowed.length
  const meanX = windowed.reduce((sum, s) => sum + s.x, 0) / n
  const meanY = windowed.reduce((sum, s) => sum + s.y, 0) / n
  const meanZ = windowed.reduce((sum, s) => sum + s.z, 0) / n

  // RMS of the gravity-removed magnitude
  const sumSq = windowed.reduce((sum, s) => {
    const dx = s.x - meanX
    const dy = s.y - meanY
    const dz = s.z - meanZ
    return sum + dx * dx + dy * dy + dz * dz
  }, 0)

  return Math.sqrt(sumSq / n)
}
