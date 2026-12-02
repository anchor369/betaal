import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import { BRAIN_ONLINE_MS, electBrain, type BrainCandidate } from "./brain"

const NOW = 1_700_000_000_000

function sensor(id: string, createdAt: number, lastSeen = NOW): BrainCandidate {
  return { id, kind: "sensor", lastSeen, createdAt }
}
function dash(id: string, createdAt: number, lastSeen = NOW): BrainCandidate {
  return { id, kind: "dashboard", lastSeen, createdAt }
}

// ── unit tests ───────────────────────────────────────────────────────────────

describe("electBrain – unit tests", () => {
  it("ties on createdAt go to the smallest id", () => {
    expect(electBrain([sensor("c", 100), sensor("a", 100), sensor("b", 100)], NOW)).toBe("a")
  })

  it("earliest createdAt wins even with a larger id", () => {
    expect(electBrain([sensor("a", 200), sensor("z", 100)], NOW)).toBe("z")
  })

  it("returns null for an empty list", () => {
    expect(electBrain([], NOW)).toBeNull()
  })

  it("returns null when every sensor is offline", () => {
    expect(electBrain([sensor("a", 1, NOW - BRAIN_ONLINE_MS - 1), sensor("b", 2, 0)], NOW)).toBeNull()
  })

  it("returns null when there are only dashboards", () => {
    expect(electBrain([dash("a", 1), dash("b", 2)], NOW)).toBeNull()
  })

  it("ignores dashboards even when older and online", () => {
    expect(electBrain([dash("a", 1), sensor("s", 500)], NOW)).toBe("s")
  })

  it("counts a future lastSeen as online", () => {
    expect(electBrain([sensor("a", 1, NOW + 60_000)], NOW)).toBe("a")
  })

  it("treats exactly 45 000 ms as online and 45 001 ms as offline", () => {
    expect(electBrain([sensor("a", 1, NOW - BRAIN_ONLINE_MS)], NOW)).toBe("a")
    expect(electBrain([sensor("a", 1, NOW - BRAIN_ONLINE_MS - 1)], NOW)).toBeNull()
  })

  it("treats a non-finite lastSeen as offline", () => {
    expect(electBrain([sensor("a", 1, NaN), sensor("b", 2, -Infinity)], NOW)).toBeNull()
    expect(electBrain([sensor("a", 1, Infinity)], NOW)).toBeNull()
    expect(electBrain([sensor("a", 1, NaN), sensor("b", 2)], NOW)).toBe("b")
  })

  it("sorts a non-finite createdAt after every finite one, in any list order", () => {
    const list = [sensor("a", NaN), sensor("b", 5_000_000_000_000), sensor("c", NaN)]
    expect(electBrain(list, NOW)).toBe("b")
    expect(electBrain([...list].reverse(), NOW)).toBe("b")
    const onlyNaN = [sensor("z", NaN), sensor("m", NaN)]
    expect(electBrain(onlyNaN, NOW)).toBe("m")
    expect(electBrain([...onlyNaN].reverse(), NOW)).toBe("m")
  })

  it("compares ids with plain < (code-unit order, not locale)", () => {
    expect("B" < "a").toBe(true)
    expect(electBrain([sensor("a", 1), sensor("B", 1)], NOW)).toBe("B")
  })

  it("does not mutate the input list or its objects", () => {
    const list = [sensor("c", 3), dash("d", 0), sensor("a", 1, 0), sensor("b", 1)]
    const before = structuredClone(list)
    const refs = [...list]
    electBrain(list, NOW)
    expect(list).toEqual(before)
    list.forEach((d, i) => expect(d).toBe(refs[i]))
  })

  it("a single online sensor among many offline ones wins", () => {
    const list = [
      sensor("a", 1, 0),
      sensor("b", 2, 0),
      sensor("c", 3, NOW - 1000),
      sensor("d", 4, 0),
      dash("e", 0),
    ]
    expect(electBrain(list, NOW)).toBe("c")
  })
})

// ── generators ───────────────────────────────────────────────────────────────

const idArb = fc.oneof(
  fc.constantFrom("constructor", "__proto__", "toString"),
  fc.string({ minLength: 1, maxLength: 3 }),
)
const nowArb = fc.integer({ min: 1_699_000_000_000, max: 1_701_000_000_000 })
// Offsets on both sides of the boundary, exactly at it, and negative (future).
const offsetArb = fc.oneof(
  fc.constantFrom(0, BRAIN_ONLINE_MS - 1, BRAIN_ONLINE_MS, BRAIN_ONLINE_MS + 1, -1, -BRAIN_ONLINE_MS),
  fc.integer({ min: -100_000, max: 100_000 }),
)
const kindArb = fc.constantFrom<"sensor" | "dashboard">("sensor", "sensor", "dashboard")
const createdArb = fc.integer({ min: 0, max: 5 }) // small range so ties happen

function candArb(now: number): fc.Arbitrary<BrainCandidate> {
  return fc.record({
    id: idArb,
    kind: kindArb,
    lastSeen: offsetArb.map((o) => now - o),
    createdAt: createdArb,
  })
}
const scenarioArb = nowArb.chain((now) =>
  fc.record({ now: fc.constant(now), devices: fc.array(candArb(now), { maxLength: 10 }) }),
)

const RUNS = { numRuns: 400 }
const online = (d: BrainCandidate, now: number) => d.kind === "sensor" && now - d.lastSeen <= BRAIN_ONLINE_MS

// ── property tests ───────────────────────────────────────────────────────────

describe("electBrain – property tests", () => {
  it("Feature: 07-multi-betaal, Property 8: Election returns an online sensor or null (B1) — Validates: Requirements 3.3, 3.4, 3.7", () => {
    fc.assert(
      fc.property(scenarioArb, ({ now, devices }) => {
        const r = electBrain(devices, now)
        const anyOnline = devices.some((d) => online(d, now))
        if (r === null) {
          expect(anyOnline).toBe(false)
        } else {
          expect(anyOnline).toBe(true)
          expect(devices.some((d) => d.id === r && online(d, now))).toBe(true)
        }
      }),
      RUNS,
    )
  })

  it("Feature: 07-multi-betaal, Property 9: Election is order-independent (B2) — Validates: Requirements 3.5, 3.8", () => {
    // Duplicate ids are allowed: devices with identical (createdAt, id) are interchangeable
    // because only the id is returned, so the result still cannot depend on list order.
    fc.assert(
      fc.property(scenarioArb, fc.array(fc.nat(), { minLength: 10, maxLength: 10 }), ({ now, devices }, keys) => {
        const snapshot = structuredClone(devices)
        const base = electBrain(devices, now)
        expect(devices).toEqual(snapshot)
        const permuted = devices
          .map((d, i) => ({ d, k: keys[i] }))
          .sort((x, y) => x.k - y.k)
          .map((x) => x.d)
        expect(electBrain(permuted, now)).toBe(base)
        expect(electBrain([...devices].reverse(), now)).toBe(base)
        expect(devices).toEqual(snapshot)
      }),
      RUNS,
    )
  })

  it("Feature: 07-multi-betaal, Property 10: Offline devices and dashboards never change the result (B3) — Validates: Requirements 3.4, 3.6", () => {
    const extraArb = (now: number) =>
      candArb(now).filter((d) => !online(d, now))
    fc.assert(
      fc.property(
        scenarioArb.chain((s) =>
          fc.record({
            s: fc.constant(s),
            extras: fc.array(
              fc.tuple(
                extraArb(s.now),
                fc.nat(),
              ),
              { minLength: 1, maxLength: 4 },
            ),
          }),
        ),
        ({ s: { now, devices }, extras }) => {
          const base = electBrain(devices, now)
          let list = [...devices]
          for (const [extra, pos] of extras) {
            list.splice(pos % (list.length + 1), 0, extra)
          }
          expect(electBrain(list, now)).toBe(base)
          // Also an online dashboard (earliest possible createdAt) changes nothing.
          list = [{ id: "", kind: "dashboard", lastSeen: now, createdAt: -1 }, ...list]
          expect(electBrain(list, now)).toBe(base)
        },
      ),
      RUNS,
    )
  })

  it("Feature: 07-multi-betaal, Property 11: No online sensor precedes the winner (B4) — Validates: Requirements 3.1, 3.2", () => {
    fc.assert(
      fc.property(scenarioArb, ({ now, devices }) => {
        const r = electBrain(devices, now)
        fc.pre(r !== null)
        const winners = devices.filter((d) => online(d, now) && d.id === r)
        expect(winners.length).toBeGreaterThan(0)
        const w = winners.reduce((a, b) => (b.createdAt < a.createdAt ? b : a))
        for (const d of devices) {
          if (!online(d, now)) continue
          expect(d.createdAt < w.createdAt || (d.createdAt === w.createdAt && d.id < w.id)).toBe(false)
        }
      }),
      RUNS,
    )
  })
})
