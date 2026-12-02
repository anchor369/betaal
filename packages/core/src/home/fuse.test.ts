import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import {
  FUSE_WINDOW_MS,
  FUSE_PRUNE_MS,
  fuse,
  initialFusionState,
  type Cluster,
  type Detection,
  type FusionState,
  type LogicalEvent,
} from "./fuse"

// ── helpers ──────────────────────────────────────────────────────────────────

function det(deviceId: string, ts: number, confidence = 0.5, soundId = "s"): Detection {
  return { soundId, deviceId, confidence, ts }
}

interface Run {
  state: FusionState
  events: LogicalEvent[]
  clusters: Cluster[]
}

function run(ds: Detection[], start: FusionState = initialFusionState()): Run {
  let state = start
  const events: LogicalEvent[] = []
  const clusters: Cluster[] = []
  for (const d of ds) {
    const r = fuse(state, d)
    state = r.state
    if (r.event) events.push(r.event)
    clusters.push(r.cluster)
  }
  return { state, events, clusters }
}

function deepFreeze<T>(o: T): T {
  if (o !== null && typeof o === "object") {
    Object.freeze(o)
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v)
  }
  return o
}

// ── generators ───────────────────────────────────────────────────────────────

const specialIds = ["constructor", "__proto__", "toString"]
const idArb = fc.oneof(
  fc.constantFrom(...specialIds),
  fc.string({ minLength: 1, maxLength: 4 }).filter((s) => !s.includes(":")),
)
const confArb = fc.integer({ min: 0, max: 100 }).map((n) => n / 100)
const tsArb = fc.integer({ min: 0, max: 1_000_000 })

/** Detections whose ts all lie in a narrow band, so clusters form often. */
const nearDetArb = fc.record({
  soundId: fc.constantFrom("a", "b", "constructor"),
  deviceId: fc.constantFrom("d1", "d2", "d3", "__proto__", "toString"),
  confidence: confArb,
  ts: fc.integer({ min: 1000, max: 1000 + FUSE_PRUNE_MS - 1 }),
})
const nearSeqArb = fc.array(nearDetArb, { maxLength: 25 })

const wideDetArb = fc.record({
  soundId: fc.constantFrom("a", "b", "constructor"),
  deviceId: fc.constantFrom("d1", "d2", "d3", "__proto__", "toString"),
  confidence: confArb,
  ts: fc.integer({ min: 0, max: 60_000 }),
})
const wideSeqArb = fc.array(wideDetArb, { maxLength: 30 })

const RUNS = { numRuns: 300 }

// ── unit tests ───────────────────────────────────────────────────────────────

describe("fuse – unit tests", () => {
  it("emits an event immediately for the first detection", () => {
    const r = fuse(initialFusionState(), det("k", 5000, 0.9))
    expect(r.event).toEqual({
      id: "s:5000:k",
      soundId: "s",
      ts: 5000,
      deviceId: "k",
      confidence: 0.9,
      heardBy: { k: 0.9 },
      bestDevice: "k",
    })
    expect(r.state.clusters).toHaveLength(1)
    expect(r.state.latestTs).toBe(5000)
    expect(r.event!.heardBy).not.toBe(r.cluster.heardBy)
  })

  it("joins exactly 4000 ms after the first detection", () => {
    const r = run([det("a", 1000), det("b", 1000 + FUSE_WINDOW_MS)])
    expect(r.events).toHaveLength(1)
    expect(r.state.clusters).toHaveLength(1)
  })

  it("joins exactly 4000 ms before the first detection", () => {
    const r = run([det("a", 10_000), det("b", 10_000 - FUSE_WINDOW_MS)])
    expect(r.events).toHaveLength(1)
    expect(r.state.clusters[0].firstTs).toBe(10_000)
  })

  it("opens a new cluster at 4001 ms", () => {
    const r = run([det("a", 1000), det("b", 1000 + FUSE_WINDOW_MS + 1)])
    expect(r.events).toHaveLength(2)
    expect(r.state.clusters).toHaveLength(2)
  })

  it("late arrival with an earlier ts joins and emits no event", () => {
    const r = run([det("a", 5000), det("b", 4000, 0.9)])
    expect(r.events).toHaveLength(1)
    expect(r.state.clusters[0].id).toBe("s:5000:a")
    expect(r.state.clusters[0].firstTs).toBe(5000)
    expect(r.state.clusters[0].bestDevice).toBe("b")
  })

  it("a device already in the matching cluster opens a new cluster", () => {
    const r = run([det("a", 1000), det("a", 2000)])
    expect(r.events).toHaveLength(2)
    expect(r.state.clusters.map((c) => c.id)).toEqual(["s:1000:a", "s:2000:a"])
  })

  it("does not fuse different sounds", () => {
    const r = run([det("a", 1000, 0.5, "x"), det("b", 1000, 0.5, "y")])
    expect(r.events).toHaveLength(2)
  })

  it("joins the nearest cluster", () => {
    // clusters at 0 (dev a) and 3000 (dev a); b at 2000 is nearer to 3000
    const base = run([det("a", 0), det("a", 3000)])
    const r = fuse(base.state, det("b", 2000))
    expect(r.event).toBeNull()
    expect(r.cluster.id).toBe("s:3000:a")
  })

  it("on equal distance joins the cluster with the smaller firstTs", () => {
    const base = run([det("a", 0), det("a", 4000)])
    const r = fuse(base.state, det("b", 2000))
    expect(r.cluster.id).toBe("s:0:a")
  })

  it("on equal distance and firstTs joins the smaller cluster id", () => {
    // two clusters with the same firstTs from different first devices
    const state: FusionState = {
      latestTs: 1000,
      clusters: [
        { id: "s:1000:z", soundId: "s", firstTs: 1000, firstDeviceId: "z", heardBy: { z: 0.5 }, bestDevice: "z", detections: 1 },
        { id: "s:1000:m", soundId: "s", firstTs: 1000, firstDeviceId: "m", heardBy: { m: 0.5 }, bestDevice: "m", detections: 1 },
      ],
    }
    const r = fuse(state, det("q", 1500))
    expect(r.cluster.id).toBe("s:1000:m")
  })

  it("bestDevice ties go to the smallest device id", () => {
    const r = run([det("b", 1000, 0.7), det("a", 1100, 0.7), det("c", 1200, 0.7)])
    expect(r.state.clusters[0].bestDevice).toBe("a")
  })

  it("bestDevice follows the highest confidence", () => {
    const r = run([det("a", 1000, 0.4), det("b", 1100, 0.9), det("c", 1200, 0.6)])
    expect(r.state.clusters[0].bestDevice).toBe("b")
  })

  it("duplicate delivery emits no event and leaves the state unchanged except latestTs", () => {
    const base = run([det("a", 1000), det("b", 1500)])
    const r = fuse(base.state, det("a", 1000))
    expect(r.event).toBeNull()
    expect(r.state.clusters).toEqual(base.state.clusters)
    expect(r.cluster).toBe(base.state.clusters[0])
    expect(r.state.latestTs).toBe(base.state.latestTs)
  })

  it("a duplicate of a first detection does not join a different nearby cluster", () => {
    // cluster X at 1000 (a); cluster Y at 3000 (b). Re-delivering a@1000 must not join Y.
    const base = run([det("a", 1000), det("b", 3000)])
    expect(base.state.clusters).toHaveLength(1) // b joined X, so build Y differently
    const base2 = run([det("a", 1000), det("a", 3000)])
    expect(base2.state.clusters).toHaveLength(2)
    const r = fuse(base2.state, det("a", 1000))
    expect(r.event).toBeNull()
    expect(r.state.clusters).toEqual(base2.state.clusters)
    expect(r.cluster.id).toBe("s:1000:a")
  })

  it("duplicate still advances latestTs only through max", () => {
    const base = run([det("a", 1000)])
    const r = fuse(base.state, det("a", 1000))
    expect(r.state.latestTs).toBe(1000)
  })

  it("compares fields, not id strings: ':' ids are not duplicates", () => {
    const first = fuse(initialFusionState(), det("d", 2, 0.5, "x:1"))
    const second = fuse(first.state, det("2:d", 1, 0.5, "x"))
    expect(first.cluster.id).toBe(second.cluster.id)
    expect(second.event).not.toBeNull()
    expect(second.state.clusters).toHaveLength(2)
  })

  it("chain 0, 3000, 6000 gives 2 clusters in arrival order 0, 3000, 6000", () => {
    const r = run([det("a", 0), det("b", 3000), det("c", 6000)])
    expect(r.state.clusters).toHaveLength(2)
  })

  it("chain 0, 3000, 6000 gives 1 cluster in arrival order 3000, 0, 6000", () => {
    const r = run([det("b", 3000), det("a", 0), det("c", 6000)])
    expect(r.state.clusters).toHaveLength(1)
  })

  it("does not mutate the input state", () => {
    const base = run([det("a", 1000), det("b", 1200)])
    const frozen = deepFreeze(structuredClone(base.state))
    const before = structuredClone(base.state)
    fuse(frozen, det("c", 1300))
    fuse(frozen, det("a", 1000))
    fuse(frozen, det("a", 9000))
    expect(frozen).toEqual(before)
  })

  it.each(specialIds)("works with %s as deviceId and soundId", (id) => {
    const r = run([det(id, 1000, 0.3, id), det("other", 1100, 0.8, id), det(id, 1200, 0.9, id)])
    const c = r.state.clusters[0]
    expect(Object.keys(c.heardBy).sort()).toEqual([id, "other"].sort())
    expect(Object.prototype.hasOwnProperty.call(c.heardBy, id)).toBe(true)
    expect(c.heardBy[id]).toBe(0.3)
    expect(c.bestDevice).toBe("other")
    expect(r.events).toHaveLength(2) // third: device id already in cluster
  })

  it("an ancient detection still returns an event but is not kept", () => {
    const base = run([det("a", 100_000)])
    const r = fuse(base.state, det("b", 100_000 - FUSE_PRUNE_MS - 1))
    expect(r.event).not.toBeNull()
    expect(r.event!.ts).toBe(100_000 - FUSE_PRUNE_MS - 1)
    expect(r.state.clusters.map((c) => c.id)).toEqual(["s:100000:a"])
    expect(r.state.latestTs).toBe(100_000)
  })

  it("prunes clusters older than the prune window", () => {
    const r = run([det("a", 0), det("a", FUSE_PRUNE_MS + 1)])
    expect(r.state.clusters.map((c) => c.firstTs)).toEqual([FUSE_PRUNE_MS + 1])
  })

  it("unbounded shuffle of 3 separated groups can give extra events (documented assumption)", () => {
    // groups at 0, 5000, 10000 (gaps > window). Newest-first arrival prunes the first group's cluster.
    const ordered = run([det("a", 0), det("b", 5000), det("c", 10_000)])
    expect(ordered.events).toHaveLength(3)
    // 10000 arrives first, then 5000, then 0 (10000 - 8000 = 2000 > 0 so 0 is stale);
    // add a second member of group 0 at 1000 arriving after group 2: its cluster is gone.
    const shuffled = run([det("a", 10_000), det("a", 0), det("b", 1000)])
    // group {0, 1000} should be one event but 0 opens a cluster then is pruned? 0 < 10000-8000
    // so cluster for 0 is pruned immediately and 1000 opens a second event.
    expect(shuffled.events).toHaveLength(3)
  })
})

// ── property tests ───────────────────────────────────────────────────────────

describe("fuse – property tests", () => {
  it("Feature: 07-multi-betaal, Property 1: One event per multi-device sound (P1) — Validates: Requirements 1.2, 1.4, 1.5, 1.6, 1.8, 1.15", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(idArb, { minLength: 1, maxLength: 6 }),
        idArb,
        tsArb,
        fc.array(fc.tuple(fc.integer({ min: 0, max: FUSE_WINDOW_MS }), confArb), { minLength: 6, maxLength: 6 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        (devices, soundId, base, extras, seed) => {
          const ds = devices.map((deviceId, i) => ({
            soundId,
            deviceId,
            confidence: extras[i][1],
            ts: base + extras[i][0],
          }))
          // deterministic shuffle from seed
          const order = ds
            .map((d, i) => ({ d, k: (seed * 2654435761 + i * 40503) % 9973 }))
            .sort((x, y) => x.k - y.k)
            .map((x) => x.d)
          const r = run(order)
          expect(r.events).toHaveLength(1)
          expect(r.state.clusters).toHaveLength(1)
          expect(Object.keys(r.state.clusters[0].heardBy)).toHaveLength(devices.length)
        },
      ),
      RUNS,
    )
  })

  it("Feature: 07-multi-betaal, Property 2: Single-device detections are never merged (P2) — Validates: Requirements 1.3, 1.16", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 100_000 }), { maxLength: 30 }),
        idArb,
        idArb,
        (tss, soundId, deviceId) => {
          const r = run(tss.map((ts) => ({ soundId, deviceId, confidence: 0.5, ts })))
          expect(r.events).toHaveLength(tss.length)
        },
      ),
      RUNS,
    )
  })

  it("Feature: 07-multi-betaal, Property 3: Events never exceed detections and each detection has one cluster (P3) — Validates: Requirements 1.5, 1.6, 1.17, 1.20, 1.21", () => {
    fc.assert(
      fc.property(nearSeqArb, fc.array(fc.nat(), { maxLength: 8 }), (seq, resendIdx) => {
        // insert re-deliveries of earlier detections at random positions
        const all: Detection[] = [...seq]
        for (const i of resendIdx) {
          if (seq.length === 0) break
          all.splice(i % (all.length + 1), 0, seq[i % seq.length])
        }
        let state = initialFusionState()
        const events: LogicalEvent[] = []
        let dupCount = 0
        for (const d of all) {
          const isDup = state.clusters.some(
            (c) => c.soundId === d.soundId && c.firstTs === d.ts && c.firstDeviceId === d.deviceId,
          )
          const before = state
          const r = fuse(state, d)
          if (isDup) {
            dupCount++
            expect(r.event).toBeNull()
            expect(r.state.clusters).toEqual(before.clusters)
          }
          if (r.event) events.push(r.event)
          // returned cluster id is the id of an emitted event
          expect(events.some((e) => e.id === r.cluster.id)).toBe(true)
          state = r.state
          const ids = state.clusters.map((c) => c.id)
          // ids are unique only when ':' free ids produce distinct fields; fields are ':'-free except none here
          expect(new Set(ids).size).toBe(ids.length)
        }
        expect(events.length).toBeLessThanOrEqual(all.length)
        const sum = state.clusters.reduce((n, c) => n + c.detections, 0)
        expect(sum + dupCount).toBe(all.length)
      }),
      RUNS,
    )
  })

  it("Feature: 07-multi-betaal, Property 4: Separated groups are counted independently of arrival order (P4) — Validates: Requirements 1.2, 1.4, 1.9, 1.18", () => {
    const groupsArb = (maxGroups: number) =>
      fc.array(
        fc.record({
          gap: fc.integer({ min: FUSE_WINDOW_MS + 1, max: FUSE_WINDOW_MS + 3000 }),
          members: fc.uniqueArray(fc.integer({ min: 0, max: 5 }), { minLength: 1, maxLength: 4 }),
          offsets: fc.array(fc.integer({ min: 0, max: FUSE_WINDOW_MS }), { minLength: 4, maxLength: 4 }),
        }),
        { minLength: 1, maxLength: maxGroups },
      )

    function build(groups: { gap: number; members: number[]; offsets: number[] }[]): Detection[][] {
      let cursor = 10_000
      return groups.map((g) => {
        const base = cursor
        const out = g.members.map((m, i) => det(`dev${m}`, base + g.offsets[i], 0.5))
        const maxOff = Math.max(...out.map((x) => x.ts - base))
        cursor = base + maxOff + g.gap
        return out
      })
    }

    // (a) full shuffles, total span <= FUSE_PRUNE_MS: at most 2 groups
    let multi = 0
    fc.assert(
      fc.property(groupsArb(2), fc.array(fc.nat(), { minLength: 40, maxLength: 40 }), (groups, keys) => {
        const gs = build(groups)
        const all = gs.flat()
        const span = Math.max(...all.map((d) => d.ts)) - Math.min(...all.map((d) => d.ts))
        fc.pre(span <= FUSE_PRUNE_MS)
        if (gs.length >= 2) multi++
        const order = all.map((d, i) => ({ d, k: keys[i] })).sort((x, y) => x.k - y.k).map((x) => x.d)
        expect(run(order).events).toHaveLength(gs.length)
      }),
      RUNS,
    )
    expect(multi).toBeGreaterThan(0)

    // (b) any number of groups, bounded lateness: sort by ts + jitter in [0, WINDOW/2]
    let threePlus = 0
    fc.assert(
      fc.property(groupsArb(5), fc.array(fc.integer({ min: 0, max: FUSE_WINDOW_MS / 2 }), { minLength: 40, maxLength: 40 }), (groups, jitter) => {
        const gs = build(groups)
        if (gs.length >= 3) threePlus++
        const all = gs.flat()
        const order = all.map((d, i) => ({ d, k: d.ts + jitter[i] })).sort((x, y) => x.k - y.k).map((x) => x.d)
        expect(run(order).events).toHaveLength(gs.length)
      }),
      RUNS,
    )
    expect(threePlus).toBeGreaterThan(0)
  })

  it("Feature: 07-multi-betaal, Property 5: Best device and heardBy are correct — Validates: Requirements 1.7, 1.10", () => {
    fc.assert(
      fc.property(nearSeqArb, (seq) => {
        let state = initialFusionState()
        const seenIds = new Map<string, number>() // id -> firstTs
        for (const d of seq) {
          const r = fuse(state, d)
          state = r.state
        }
        // replay tracking id stability and joined detections
        state = initialFusionState()
        const joined = new Map<string, Detection[]>() // cluster id -> detections joined (by fields)
        for (const d of seq) {
          const r = fuse(state, d)
          const key = r.cluster.id
          const isDup = r.event === null && r.cluster.firstTs === d.ts && r.cluster.firstDeviceId === d.deviceId && r.cluster.soundId === d.soundId
          if (!isDup) joined.set(key, [...(joined.get(key) ?? []), d])
          state = r.state
          for (const c of state.clusters) {
            if (seenIds.has(c.id)) expect(c.firstTs).toBe(seenIds.get(c.id))
            seenIds.set(c.id, c.firstTs)
          }
        }
        for (const c of state.clusters) {
          expect(c.id).toBe(`${c.soundId}:${c.firstTs}:${c.firstDeviceId}`)
          const keys = Object.keys(c.heardBy)
          const ds = joined.get(c.id) ?? []
          expect(c.detections).toBe(ds.length)
          expect(new Set(keys)).toEqual(new Set(ds.map((x) => x.deviceId)))
          expect(keys.length).toBe(ds.length)
          let best = keys[0]
          for (const k of keys) {
            if (c.heardBy[k] > c.heardBy[best] || (c.heardBy[k] === c.heardBy[best] && k < best)) best = k
          }
          expect(c.bestDevice).toBe(best)
        }
      }),
      RUNS,
    )
  })

  it("Feature: 07-multi-betaal, Property 6: Fusion state round-trip and purity — Validates: Requirements 1.11, 1.12", () => {
    fc.assert(
      fc.property(wideSeqArb, fc.nat({ max: 30 }), (seq, cut) => {
        let state = initialFusionState()
        for (const d of seq) {
          const snapshot = structuredClone(state)
          const r = fuse(state, d)
          expect(state).toEqual(snapshot)
          expect(JSON.parse(JSON.stringify(r.state))).toEqual(r.state)
          state = r.state
        }
        // continue from original vs round-tripped state
        const k = Math.min(cut, seq.length)
        let a = initialFusionState()
        for (const d of seq.slice(0, k)) a = fuse(a, d).state
        let b: FusionState = JSON.parse(JSON.stringify(a))
        for (const d of seq.slice(k)) {
          const ra = fuse(a, d)
          const rb = fuse(b, d)
          expect(rb).toEqual(ra)
          a = ra.state
          b = rb.state
        }
      }),
      RUNS,
    )
  })

  it("Feature: 07-multi-betaal, Property 7: Pruning bounds the state — Validates: Requirements 1.13", () => {
    fc.assert(
      fc.property(wideSeqArb, (seq) => {
        let state = initialFusionState()
        let max = Number.MIN_SAFE_INTEGER
        for (const d of seq) {
          state = fuse(state, d).state
          max = Math.max(max, d.ts)
          expect(state.latestTs).toBe(max)
          for (const c of state.clusters) {
            expect(c.firstTs).toBeGreaterThanOrEqual(state.latestTs - FUSE_PRUNE_MS)
          }
        }
      }),
      RUNS,
    )
  })
})
