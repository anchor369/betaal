import { cosine } from '@betaal/core';

/**
 * Wrong-alert learning (docs/design/feedback-learning.md), same API as spec 08's
 * `packages/core/src/detect/negatives.ts`. This is a stand-in so the app works today;
 * once Kiro's spec 08 lands, import these three from '@betaal/core' and delete this file.
 */

export interface Negative {
  embedding: Float32Array;
  addedAt: number;
}

const finite = (v: number) => Number.isFinite(v);

export function matchWithNegatives(
  emb: Float32Array,
  mean: Float32Array,
  threshold: number,
  negatives: Negative[],
  base: boolean,
  margin = 0.02,
): { fire: boolean; reason: 'base' | 'negative' | 'ok'; nearestNegative: number | null } {
  if (!base) return { fire: false, reason: 'base', nearestNegative: null };
  let nearest: number | null = null;
  for (const n of negatives) {
    if (n.embedding.length !== emb.length) continue;
    const c = cosine(emb, n.embedding);
    if (finite(c) && (nearest === null || c > nearest)) nearest = c;
  }
  if (nearest === null) return { fire: true, reason: 'ok', nearestNegative: null };
  const sim = emb.length === mean.length ? cosine(emb, mean) : Number.NaN;
  void threshold;
  if (finite(sim) && nearest >= sim - margin) return { fire: false, reason: 'negative', nearestNegative: nearest };
  return { fire: true, reason: 'ok', nearestNegative: nearest };
}

export function raiseThreshold(threshold: number, step = 0.02, max = 0.95): number {
  if (!finite(threshold)) return max;
  return Math.min(max, Math.max(threshold, threshold + Math.abs(step)));
}

export function addNegative(list: Negative[], next: Negative, max = 20): Negative[] {
  const kept = list.filter((n) => !(n.embedding.length === next.embedding.length && cosine(n.embedding, next.embedding) >= 0.98));
  if (kept.length !== list.length) return list; // a near-duplicate is already kept
  const out = [...list, next].sort((a, b) => a.addedAt - b.addedAt);
  return out.slice(Math.max(0, out.length - max));
}
