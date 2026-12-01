import { cosine } from './cosine'

export type BackgroundReason = 'fired' | 'below' | 'margin' | 'cooldown'

/**
 * Evaluate an embedding against a taught prototype, returning detailed diagnostics.
 * Bug 5: exposes margin and reason for the tuning UI.
 *
 * Both conditions must hold to pass:
 *   1. sim(embedding, prototype) >= threshold
 *   2. sim(embedding, prototype) - sim(embedding, background) >= margin
 *
 * Condition 2 suppresses false positives: YAMNet embeddings are non-negative,
 * so cosine similarity between unrelated sounds tends to be high. Requiring
 * the prototype similarity to exceed the background similarity by margin
 * ensures the sound is specifically more like the prototype than ambient audio.
 */
export function evaluate(
  embedding: Float32Array,
  prototypeMean: Float32Array,
  protoThreshold: number,
  backgroundMean: Float32Array,
  margin = 0.05,
): { simProto: number; simBg: number; pass: boolean; reason: BackgroundReason } {
  const simProto = cosine(embedding, prototypeMean)
  const simBg = cosine(embedding, backgroundMean)
  const pass = simProto >= protoThreshold && simProto - simBg >= margin

  let reason: BackgroundReason
  if (simProto < protoThreshold) {
    reason = 'below'
  } else if (simProto - simBg < margin) {
    reason = 'margin'
  } else {
    reason = 'fired'
  }

  return { simProto, simBg, pass, reason }
}

/**
 * Returns true if embedding should fire for a taught sound.
 * Thin wrapper around `evaluate`.
 */
export function shouldFire(
  embedding: Float32Array,
  prototypeMean: Float32Array,
  protoThreshold: number,
  backgroundMean: Float32Array,
  margin = 0.05,
): boolean {
  return evaluate(embedding, prototypeMean, protoThreshold, backgroundMean, margin).pass
}
