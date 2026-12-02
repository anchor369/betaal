import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import type { AlertSeverity } from "../alerts/patterns"
import {
  SPEAK_MIN_GAP_MS,
  acknowledgeAll,
  acknowledgeCard,
  compareCards,
  enqueueAlert,
  initialAlertQueue,
  moreCount,
  topCard,
  urgencyRank,
  type AlertQueueState,
  type IncomingAlert,
  type QueueCard,
} from "./alertQueue"

function alert(id: string, ruleId: string, severity: AlertSeverity, createdAt: number, extra: Partial<IncomingAlert> = {}): IncomingAlert {
  return { id, ruleId, severity, message: `m-${id}`, createdAt, ...extra }
}

function run(alerts: IncomingAlert[], now = 0): AlertQueueState {
  let s = initialAlertQueue()
  for (const a of alerts) s = enqueueAlert(s, a, now).state
  return s
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o)
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v)
  }
  return o
}

// ── unit tests ───────────────────────────────────────────────────────────────

describe("alertQueue – unit tests", () => {
  it("merge keeps card id and createdAt, updates fields, raises severity and re-sorts", () => {
    let s = run([
      alert("a1", "r1", "info", 100, { subject: "S1", source: "Kitchen" }),
      alert("b1", "r2", "warning", 50),
    ])
    expect(s.cards.map((c) => c.id)).toEqual(["b1", "a1"])
    const r = enqueueAlert(s, alert("a2", "r1", "critical", 200, { message: "new", subject: "S2", source: "Hall" }), 0)
    expect(r.merged).toBe(true)
    s = r.state
    expect(s.cards.map((c) => c.id)).toEqual(["a1", "b1"])
    expect(s.cards[0]).toEqual({
      id: "a1",
      alertIds: ["a1", "a2"],
      ruleId: "r1",
      severity: "critical",
      message: "new",
      subject: "S2",
      source: "Hall",
      createdAt: 100,
      lastAt: 200,
      count: 2,
    })
  })

  it("a late alert with an older createdAt merges without overwriting message or lowering lastAt", () => {
    const s = run([alert("a1", "r1", "info", 100)])
    const r = enqueueAlert(s, alert("a0", "r1", "info", 40, { message: "old" }), 0)
    expect(r.merged).toBe(true)
    expect(r.state.cards[0].count).toBe(2)
    expect(r.state.cards[0].alertIds).toEqual(["a1", "a0"])
    expect(r.state.cards[0].message).toBe("m-a1")
    expect(r.state.cards[0].lastAt).toBe(100)
  })

  it("equal urgency rank keeps the card's severity", () => {
    const s = run([alert("a1", "r1", "info", 1)])
    expect(enqueueAlert(s, alert("a2", "r1", "success", 2), 0).state.cards[0].severity).toBe("info")
  })

  it("does not store undefined subject/source keys", () => {
    const s = run([alert("a1", "r1", "info", 1), alert("a2", "r1", "info", 2)])
    expect("subject" in s.cards[0]).toBe(false)
    expect("source" in s.cards[0]).toBe(false)
  })

  it("orders critical > warning > info = success, then older first, then smaller id", () => {
    expect(urgencyRank("info")).toBe(urgencyRank("success"))
    const s = run([
      alert("i", "r1", "info", 5),
      alert("w", "r2", "warning", 9),
      alert("c", "r3", "critical", 9),
      alert("s", "r4", "success", 5),
      alert("h", "r5", "info", 5),
      alert("o", "r6", "info", 1),
    ])
    expect(s.cards.map((c) => c.id)).toEqual(["c", "w", "o", "h", "i", "s"])
  })

  it("speak: false never speaks and does not set lastSpokenAt", () => {
    const r1 = enqueueAlert(initialAlertQueue(), alert("a1", "r", "info", 1, { speak: false }), 1000)
    expect(r1.speak).toBe(false)
    expect(r1.state.lastSpokenAt).toEqual({})
    const r2 = enqueueAlert(r1.state, alert("a2", "r", "info", 2), 1001)
    expect(r2.speak).toBe(true)
    expect(r2.state.lastSpokenAt).toEqual({ r: 1001 })
  })

  it("speech gap boundary: 29 999 ms no, 30 000 ms yes; merged alerts are throttled too", () => {
    const r1 = enqueueAlert(initialAlertQueue(), alert("a1", "r", "info", 1), 1000)
    expect(r1.speak).toBe(true)
    const r2 = enqueueAlert(r1.state, alert("a2", "r", "info", 2), 1000 + SPEAK_MIN_GAP_MS - 1)
    expect(r2.merged).toBe(true)
    expect(r2.speak).toBe(false)
    const r3 = enqueueAlert(r2.state, alert("a3", "r", "info", 3), 1000 + SPEAK_MIN_GAP_MS)
    expect(r3.speak).toBe(true)
    expect(r3.state.lastSpokenAt.r).toBe(1000 + SPEAK_MIN_GAP_MS)
  })

  it("speech throttle is per rule", () => {
    const r1 = enqueueAlert(initialAlertQueue(), alert("a1", "r1", "info", 1), 0)
    const r2 = enqueueAlert(r1.state, alert("a2", "r2", "info", 1), 1)
    expect(r2.speak).toBe(true)
  })

  it("the same alert id twice is a no-op", () => {
    const a = alert("a1", "r", "info", 1)
    const s = enqueueAlert(initialAlertQueue(), a, 0).state
    const r = enqueueAlert(s, a, 100_000)
    expect(r).toEqual({ state: s, speak: false, merged: false })
    // also for an id that is only an underlying id of a coalesced card
    const s2 = enqueueAlert(s, alert("a2", "r", "info", 2), 0).state
    expect(enqueueAlert(s2, alert("a2", "r", "info", 2), 0).state).toEqual(s2)
  })

  it("acknowledgeCard by card id and by an underlying alert id returns all alertIds", () => {
    const s = run([alert("a1", "r1", "info", 1), alert("a2", "r1", "info", 2), alert("b1", "r2", "info", 3)])
    const byCard = acknowledgeCard(s, "a1")
    expect(byCard.removedIds).toEqual(["a1", "a2"])
    expect(byCard.state.cards.map((c) => c.id)).toEqual(["b1"])
    const byAlert = acknowledgeCard(s, "a2")
    expect(byAlert.removedIds).toEqual(["a1", "a2"])
    expect(byAlert.state.cards.map((c) => c.id)).toEqual(["b1"])
  })

  it("acknowledgeCard with an unknown id is a no-op", () => {
    const s = run([alert("a1", "r1", "info", 1)])
    expect(acknowledgeCard(s, "zzz")).toEqual({ state: s, removedIds: [] })
  })

  it("acknowledgeAll returns all ids in order, empties the queue, keeps lastSpokenAt", () => {
    const s = enqueueAlert(run([alert("a1", "r1", "info", 1), alert("a2", "r1", "info", 2)]), alert("c1", "r3", "critical", 9), 500).state
    const r = acknowledgeAll(s)
    expect(r.removedIds).toEqual(["c1", "a1", "a2"])
    expect(r.state.cards).toEqual([])
    expect(r.state.lastSpokenAt).toEqual(s.lastSpokenAt)
  })

  it("topCard and moreCount", () => {
    const e = initialAlertQueue()
    expect(topCard(e)).toBeNull()
    expect(moreCount(e)).toBe(0)
    const one = run([alert("a", "r1", "info", 1)])
    expect(topCard(one)?.id).toBe("a")
    expect(moreCount(one)).toBe(0)
    const three = run([alert("a", "r1", "info", 1), alert("b", "r2", "info", 2), alert("c", "r3", "info", 3)])
    expect(moreCount(three)).toBe(2)
  })

  it("prototype-like ids work as rule ids and alert ids", () => {
    for (const k of ["__proto__", "constructor", "toString"]) {
      const r1 = enqueueAlert(initialAlertQueue(), alert(k, k, "info", 1), 0)
      expect(r1.speak).toBe(true)
      const r2 = enqueueAlert(r1.state, alert(`${k}2`, k, "info", 2), 10)
      expect(r2.merged).toBe(true)
      expect(r2.speak).toBe(false)
      expect(r2.state.cards).toHaveLength(1)
      expect(Object.prototype.hasOwnProperty.call(r2.state.lastSpokenAt, k)).toBe(true)
      expect(acknowledgeCard(r2.state, k).removedIds).toEqual([k, `${k}2`])
    }
  })

  it("does not mutate the input state, cards or alertIds", () => {
    const s = run([alert("a1", "r1", "info", 1), alert("a2", "r1", "info", 2), alert("b1", "r2", "warning", 3)], 0)
    const withSpoken = enqueueAlert(s, alert("c1", "r3", "info", 4), 7).state
    const before = structuredClone(withSpoken)
    deepFreeze(withSpoken)
    enqueueAlert(withSpoken, alert("n1", "r4", "critical", 5), 100_000)
    enqueueAlert(withSpoken, alert("a3", "r1", "critical", 5), 100_000)
    enqueueAlert(withSpoken, alert("a1", "r1", "info", 1), 100_000)
    acknowledgeCard(withSpoken, "a2")
    acknowledgeCard(withSpoken, "nope")
    acknowledgeAll(withSpoken)
    topCard(withSpoken)
    moreCount(withSpoken)
    expect(withSpoken).toEqual(before)
  })
})

// ── generators ───────────────────────────────────────────────────────────────

const RUNS = { numRuns: 300 }
const ruleArb = fc.constantFrom("r1", "r2", "r3", "__proto__", "constructor", "toString")
const sevArb = fc.constantFrom<AlertSeverity>("critical", "warning", "info", "success")
const createdArb = fc.integer({ min: 0, max: 6 })

interface Spec {
  ruleId: string
  severity: AlertSeverity
  createdAt: number
  speak: boolean
}
const specArb: fc.Arbitrary<Spec> = fc.record({
  ruleId: ruleArb,
  severity: sevArb,
  createdAt: createdArb,
  speak: fc.boolean(),
})

/** Alerts with unique ids "a0", "a1", ... */
const alertsArb = fc.array(specArb, { maxLength: 12 }).map((specs) =>
  specs.map((s, i): IncomingAlert => ({ id: `a${i}`, ruleId: s.ruleId, severity: s.severity, message: `m${i}`, createdAt: s.createdAt, speak: s.speak })),
)

/** Alerts plus identical re-deliveries, each with a non-decreasing now. */
const deliveriesArb = alertsArb.chain((alerts) =>
  fc
    .array(
      fc.tuple(
        fc.nat({ max: Math.max(0, alerts.length - 1) }),
        fc.constantFrom(0, 1, 29_999, 30_000, 30_001, 60_000),
      ),
      { maxLength: 8 },
    )
    .map((extra) => {
      const picks: IncomingAlert[] = [...alerts]
      if (alerts.length > 0) for (const [i] of extra) picks.push(alerts[i])
      return picks
    })
    .chain((picks) =>
      fc
        .array(fc.constantFrom(0, 1, 100, 29_999, 30_000, 30_001, 60_000), { minLength: picks.length, maxLength: picks.length })
        .map((deltas) => {
          let t = 1_000
          return picks.map((a, i) => {
            t += deltas[i]
            return { alert: a, now: t }
          })
        }),
    ),
)

function play(deliveries: { alert: IncomingAlert; now: number }[]) {
  let s = initialAlertQueue()
  const spoken: { ruleId: string; now: number; alert: IncomingAlert }[] = []
  for (const d of deliveries) {
    const r = enqueueAlert(s, d.alert, d.now)
    if (r.speak) spoken.push({ ruleId: d.alert.ruleId, now: d.now, alert: d.alert })
    s = r.state
  }
  return { state: s, spoken }
}

const cardArb: fc.Arbitrary<QueueCard> = fc.record({
  id: fc.constantFrom("a", "b", "c", "__proto__"),
  alertIds: fc.constant<string[]>([]),
  ruleId: ruleArb,
  severity: sevArb,
  message: fc.constant("m"),
  createdAt: createdArb,
  lastAt: createdArb,
  count: fc.constant(1),
})

// ── property tests ───────────────────────────────────────────────────────────

describe("alertQueue – property tests", () => {
  it("Feature: 07-multi-betaal, Property 14: Queue order is a total order (Q1) — Validates: Requirements 7.1, 7.11", () => {
    fc.assert(
      fc.property(cardArb, cardArb, cardArb, (a, b, c) => {
        const ab = compareCards(a, b)
        const ba = compareCards(b, a)
        expect(Number.isNaN(ab)).toBe(false)
        expect(Math.sign(ab)).toBe(-Math.sign(ba) || 0)
        expect(compareCards(a, a)).toBe(0)
        if (ab === 0) expect(a.id).toBe(b.id)
        if (compareCards(a, b) <= 0 && compareCards(b, c) <= 0) expect(compareCards(a, c)).toBeLessThanOrEqual(0)
        if (compareCards(a, b) < 0 && compareCards(b, c) < 0) expect(compareCards(a, c)).toBeLessThan(0)
      }),
      RUNS,
    )
    fc.assert(
      fc.property(deliveriesArb, (deliveries) => {
        const { state } = play(deliveries)
        for (let i = 1; i < state.cards.length; i++) {
          expect(compareCards(state.cards[i - 1], state.cards[i])).toBeLessThan(0)
        }
      }),
      RUNS,
    )
    fc.assert(
      fc.property(
        alertsArb.map((as) => as.map((a, i) => ({ ...a, ruleId: `rule${i}` }))).chain((as) =>
          fc.record({ as: fc.constant(as), keys: fc.array(fc.nat(), { minLength: as.length, maxLength: as.length }) }),
        ),
        ({ as, keys }) => {
          const shuffled = as
            .map((a, i) => ({ a, k: keys[i] }))
            .sort((x, y) => x.k - y.k)
            .map((x) => x.a)
          expect(run(shuffled).cards).toEqual(run(as).cards)
        },
      ),
      RUNS,
    )
  })

  it("Feature: 07-multi-betaal, Property 15: Coalescing never loses an alert (Q2) — Validates: Requirements 7.3, 7.4, 7.10", () => {
    fc.assert(
      fc.property(deliveriesArb, (deliveries) => {
        const { state } = play(deliveries)
        const ids = new Set(deliveries.map((d) => d.alert.id))
        const rules = new Set(deliveries.map((d) => d.alert.ruleId))
        const all = state.cards.flatMap((c) => c.alertIds)
        expect(all).toHaveLength(ids.size)
        expect(new Set(all)).toEqual(ids)
        expect(state.cards).toHaveLength(rules.size)
        expect(new Set(state.cards.map((c) => c.ruleId))).toEqual(rules)
        for (const c of state.cards) expect(c.count).toBe(c.alertIds.length)
      }),
      RUNS,
    )
  })

  it("Feature: 07-multi-betaal, Property 16: Acknowledging removes exactly what it should (Q3) — Validates: Requirements 7.5, 7.8, 7.9", () => {
    fc.assert(
      fc.property(deliveriesArb, fc.nat(), (deliveries, pick) => {
        const { state } = play(deliveries)
        const all = state.cards.flatMap((c) => c.alertIds)
        if (all.length > 0) {
          const id = all[pick % all.length]
          const card = state.cards.find((c) => c.alertIds.includes(id))!
          const r = acknowledgeCard(state, id)
          expect(r.removedIds).toEqual(card.alertIds)
          expect(r.state.cards).toEqual(state.cards.filter((c) => c !== card))
          expect(r.state.lastSpokenAt).toEqual(state.lastSpokenAt)
        }
        const unknown = acknowledgeCard(state, "unknown-id")
        expect(unknown.state).toEqual(state)
        expect(unknown.removedIds).toEqual([])
        const allR = acknowledgeAll(state)
        expect(allR.state.cards).toEqual([])
        expect([...allR.removedIds].sort()).toEqual([...all].sort())
        expect(allR.state.lastSpokenAt).toEqual(state.lastSpokenAt)
      }),
      RUNS,
    )
  })

  it("Feature: 07-multi-betaal, Property 17: Speech is throttled per rule (Q4) — Validates: Requirements 7.7", () => {
    fc.assert(
      fc.property(deliveriesArb, (deliveries) => {
        const { spoken } = play(deliveries)
        const byRule = new Map<string, number[]>()
        for (const s of spoken) {
          expect(s.alert.speak).not.toBe(false)
          byRule.set(s.ruleId, [...(byRule.get(s.ruleId) ?? []), s.now])
        }
        for (const times of byRule.values()) {
          for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(SPEAK_MIN_GAP_MS)
        }
      }),
      RUNS,
    )
  })

  it("Feature: 07-multi-betaal, Property 18: Enqueue is idempotent (Q5) — Validates: Requirements 7.6", () => {
    fc.assert(
      fc.property(
        deliveriesArb,
        specArb,
        fc.integer({ min: 0, max: 200_000 }),
        (deliveries, spec, now) => {
          const { state } = play(deliveries)
          const a: IncomingAlert = { id: "fresh", ruleId: spec.ruleId, severity: spec.severity, message: "x", createdAt: spec.createdAt, speak: spec.speak }
          const once = enqueueAlert(state, a, now)
          const twice = enqueueAlert(once.state, a, now)
          expect(twice.state).toEqual(once.state)
          expect(twice.speak).toBe(false)
          expect(twice.merged).toBe(false)
        },
      ),
      RUNS,
    )
  })
})
