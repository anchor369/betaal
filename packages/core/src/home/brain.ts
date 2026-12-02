export const BRAIN_ONLINE_MS = 45_000

export interface BrainCandidate {
  id: string
  kind: "sensor" | "dashboard"
  lastSeen: number // ms since epoch
  createdAt: number // ms since epoch
}

function isOnlineSensor(d: BrainCandidate, now: number): boolean {
  // A non-finite lastSeen is offline. A future lastSeen gives a negative age and is online.
  return d.kind === "sensor" && Number.isFinite(d.lastSeen) && now - d.lastSeen <= BRAIN_ONLINE_MS
}

/**
 * True when `a` should win over `b`: earliest createdAt, then smallest id (plain `<`,
 * not locale based). A non-finite createdAt (for example NaN from an invalid date string
 * upstream) sorts after every finite one, which keeps the order total and the result
 * independent of list order.
 */
function beats(a: BrainCandidate, b: BrainCandidate): boolean {
  const aFinite = Number.isFinite(a.createdAt)
  const bFinite = Number.isFinite(b.createdAt)
  if (aFinite !== bFinite) return aFinite
  if (aFinite && a.createdAt !== b.createdAt) return a.createdAt < b.createdAt
  return a.id < b.id
}

/** Pure election: every device computes the same answer from the same list and `now`. */
export function electBrain(devices: BrainCandidate[], now: number): string | null {
  let best: BrainCandidate | null = null
  for (const d of devices) {
    if (!isOnlineSensor(d, now)) continue
    if (best === null || beats(d, best)) best = d
  }
  return best === null ? null : best.id
}
