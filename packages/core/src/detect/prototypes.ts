import { cosine } from './cosine';

/**
 * Computes a prototype from a set of sample embeddings.
 *
 * - `mean`: element-wise average of all samples
 * - `threshold`: minimum pairwise cosine similarity among the samples minus
 *   0.05, clamped to [0.5, 0.95]
 */
export function makePrototype(
  samples: Float32Array[],
): { mean: Float32Array; threshold: number } {
  if (samples.length === 0) {
    throw new Error('makePrototype requires at least one sample');
  }

  const dim = samples[0].length;

  // --- mean embedding ---
  const mean = new Float32Array(dim);
  for (const s of samples) {
    for (let i = 0; i < dim; i++) {
      mean[i] += s[i];
    }
  }
  for (let i = 0; i < dim; i++) {
    mean[i] /= samples.length;
  }

  // --- threshold: min pairwise cosine - 0.05, clamped to [0.5, 0.95] ---
  let minSim = Infinity;

  if (samples.length < 2) {
    // Only one sample — no pairs; use a sensible default before clamping
    minSim = 1.0;
  } else {
    for (let i = 0; i < samples.length; i++) {
      for (let j = i + 1; j < samples.length; j++) {
        const sim = cosine(samples[i], samples[j]);
        if (sim < minSim) minSim = sim;
      }
    }
  }

  const raw = minSim - 0.05;
  const threshold = Math.max(0.5, Math.min(0.95, raw));

  return { mean, threshold };
}
