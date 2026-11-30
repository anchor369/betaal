import { cosine } from './cosine'

/**
 * Returns true if embedding should fire for a taught sound.
 *
 * Both conditions must hold:
 *   1. sim(embedding, prototype) >= threshold
 *   2. sim(embedding, prototype) - sim(embedding, background) >= margin
 *
 * Condition 2 suppresses false positives: YAMNet embeddings are non-negative,
 * so cosine similarity between unrelated sounds tends to be high. Requiring
 * the prototype similarity to exceed the background similarity by margin
 * ensures the sound is specifically more like the prototype than ambient audio.
 */
export function shouldFire(
  embedding: Float32Array,
  prototypeMean: Float32Array,
  protoThreshold: number,
  backgroundMean: Float32Array,
  margin = 0.05,
): boolean {
  const simToProto = cosine(embedding, prototypeMean)
  const simToBg = cosine(embedding, backgroundMean)
  return simToProto >= protoThreshold && simToProto - simToBg >= margin
}