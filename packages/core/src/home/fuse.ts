// Fusion: groups detections of one sound heard by several Betaals into one
// logical event. Pure reducer over a JSON-serialisable state (spec 07, req 1).

export const FUSE_WINDOW_MS = 4000
export const FUSE_PRUNE_MS = 2 * FUSE_WINDOW_MS

export interface Detection {
  soundId: string
  deviceId: string
  confidence: number
  ts: number
}

export interface Cluster {
  id: string
  soundId: string
  firstTs: number
  firstDeviceId: string
  heardBy: Record<string, number>
  bestDevice: string
  detections: number
}

export interface FusionState {
  clusters: Cluster[]
  latestTs: number
}

export interface LogicalEvent {
  id: string
  soundId: string
  // ts, deviceId and confidence are those of the first detection of the cluster
  ts: number
  deviceId: string
  confidence: number
  heardBy: Record<string, number>
  bestDevice: string
}

/**
 * latestTs starts at Number.MIN_SAFE_INTEGER: JSON-safe (unlike -Infinity),
 * and any real ts is larger, so the first detection sets it and nothing is
 * pruned wrongly.
 */
export function initialFusionState(): FusionState {
  return { clusters: [], latestTs: Number.MIN_SAFE_INTEGER }
}

function hasOwn(map: Record<string, number>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(map, key)
}

function bestOf(heardBy: Record<string, number>): string {
  let best = ""
  let bestConf = -Infinity
  let found = false
  for (const id of Object.keys(heardBy)) {
    const conf = heardBy[id]
    if (!found || conf > bestConf || (conf === bestConf && id < best)) {
      best = id
      bestConf = conf
      found = true
    }
  }
  return best
}

function clusterId(soundId: string, firstTs: number, firstDeviceId: string): string {
  return `${soundId}:${firstTs}:${firstDeviceId}`
}

export function fuse(
  state: FusionState,
  d: Detection,
): { state: FusionState; event: LogicalEvent | null; cluster: Cluster } {
  // 1. newest ts seen
  const latestTs = Math.max(state.latestTs, d.ts)

  // 1b. duplicate delivery of a cluster-opening detection (field comparison)
  const dup = state.clusters.find(
    (c) => c.soundId === d.soundId && c.firstTs === d.ts && c.firstDeviceId === d.deviceId,
  )
  if (dup) {
    return { state: { ...state, latestTs }, event: null, cluster: dup }
  }

  // 2. candidate clusters
  let target: Cluster | null = null
  for (const c of state.clusters) {
    if (c.soundId !== d.soundId) continue
    if (Math.abs(d.ts - c.firstTs) > FUSE_WINDOW_MS) continue
    if (hasOwn(c.heardBy, d.deviceId)) continue
    if (target === null) {
      target = c
      continue
    }
    const dc = Math.abs(d.ts - c.firstTs)
    const dt = Math.abs(d.ts - target.firstTs)
    if (
      dc < dt ||
      (dc === dt && (c.firstTs < target.firstTs || (c.firstTs === target.firstTs && c.id < target.id)))
    ) {
      target = c
    }
  }

  let clusters: Cluster[]
  let event: LogicalEvent | null = null
  let cluster: Cluster

  if (target !== null) {
    // 3. join
    const heardBy = { ...target.heardBy, [d.deviceId]: d.confidence }
    const joined: Cluster = {
      ...target,
      heardBy,
      detections: target.detections + 1,
      bestDevice: bestOf(heardBy),
    }
    const old = target
    clusters = state.clusters.map((c) => (c === old ? joined : c))
    cluster = joined
  } else {
    // 4. open a new cluster and emit its event now
    const heardBy = { [d.deviceId]: d.confidence }
    cluster = {
      id: clusterId(d.soundId, d.ts, d.deviceId),
      soundId: d.soundId,
      firstTs: d.ts,
      firstDeviceId: d.deviceId,
      heardBy,
      bestDevice: d.deviceId,
      detections: 1,
    }
    event = {
      id: cluster.id,
      soundId: d.soundId,
      ts: d.ts,
      deviceId: d.deviceId,
      confidence: d.confidence,
      heardBy: { ...heardBy },
      bestDevice: d.deviceId,
    }
    clusters = [...state.clusters, cluster]
  }

  // 5. prune
  clusters = clusters.filter((c) => c.firstTs >= latestTs - FUSE_PRUNE_MS)

  return { state: { clusters, latestTs }, event, cluster }
}
