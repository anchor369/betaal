/**
 * Cosine similarity between two vectors.
 * Returns a value in [-1, 1].
 * Returns 0 if either vector has zero magnitude.
 */
export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let magA = 0;
  let magB = 0;

  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }

  magA = Math.sqrt(magA);
  magB = Math.sqrt(magB);

  if (magA === 0 || magB === 0) return 0;

  // Clamp to [-1, 1] to guard against floating-point drift
  return Math.max(-1, Math.min(1, dot / (magA * magB)));
}
