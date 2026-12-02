import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import { MAX_LAG_MS, toEngineInput } from "./order"
import { step, initialEngineState } from "../rules/engine"
import { RuleSchema } from "../rules/schema"
import type { Rule, SoundEvent } from "../rules/schema"

function deepFreeze<T>(obj: T): T {
  if (obj !== null && typeof obj === "object" && !Object.isFrozen(obj)) {
    Object.freeze(obj)
    for (const key of Object.getOwnPropertyNames(obj)) {
      deepFreeze((obj as Record<string, unknown>)[key])
    }
  }
  return obj
}

// ── unit tests ───────────────────────────────────────────────────────────────

describe("toEngineInput – unit tests", () => {
  const LAST = 100_000

  it("MAX_LAG_MS is 10000 and is the default maxLagMs", () => {
    expect(MAX_LAG_MS).toBe(10_000)
    for (const ts of [LAST - 10_001, LAST - 10_000, LAST - 1, LAST, LAST + 5]) {
      const e = { ts, tag: "x" }
      expect(toEngineInput(e, LAST)).toEqual(toEngineInput(e, LAST, MAX_LAG_MS))
    }
  })

  it("treats exactly maxLagMs late as not stale and clamps it", () => {
    const r = toEngineInput({ ts: LAST - 10_000 }, LAST)
    expect(r).not.toBeNull()
    expect(r?.ts).toBe(LAST)
  })

  it("returns null one ms beyond maxLagMs", () => {
    expect(toEngineInput({ ts: LAST - 10_001 }, LAST)).toBeNull()
  })

  it("honours a custom maxLagMs", () => {
    expect(toEngineInput({ ts: LAST - 1 }, LAST, 0)).toBeNull()
    expect(toEngineInput({ ts: LAST }, LAST, 0)?.ts).toBe(LAST)
    expect(toEngineInput({ ts: LAST + 1 }, LAST, 0)?.ts).toBe(LAST + 1)
    expect(toEngineInput({ ts: LAST - 500 }, LAST, 500)?.ts).toBe(LAST)
    expect(toEngineInput({ ts: LAST - 501 }, LAST, 500)).toBeNull()
  })

  it("returns a new object with ts unchanged for in-order events", () => {
    for (const ts of [LAST, LAST + 1]) {
      const e = { ts, a: 1 }
      const r = toEngineInput(e, LAST)
      expect(r).toEqual(e)
      expect(r).not.toBe(e)
    }
  })

  it("clamps a late but fresh event to engineLastTs", () => {
    expect(toEngineInput({ ts: LAST - 3_000 }, LAST)?.ts).toBe(LAST)
  })

  it("lets events through unchanged when engineLastTs is 0", () => {
    expect(toEngineInput({ ts: 1 }, 0)?.ts).toBe(1)
    expect(toEngineInput({ ts: 0 }, 0)?.ts).toBe(0)
    expect(toEngineInput({ ts: -MAX_LAG_MS }, 0)?.ts).toBe(0)
    expect(toEngineInput({ ts: -MAX_LAG_MS - 1 }, 0)).toBeNull()
  })

  it("preserves other fields, nested objects and an own __proto__ key", () => {
    const nested = { deep: [1, 2, 3] }
    const e = { ts: 5, name: "n", nested }
    const r = toEngineInput(e, 10)
    expect(r?.nested).toBe(nested)
    expect(r?.name).toBe("n")

    const withProto = JSON.parse('{"ts":5,"__proto__":{"x":1}}') as { ts: number }
    expect(Object.prototype.hasOwnProperty.call(withProto, "__proto__")).toBe(true)
    const copy = toEngineInput(withProto, 10)
    expect(copy).not.toBeNull()
    expect(Object.prototype.hasOwnProperty.call(copy, "__proto__")).toBe(true)
    expect(Object.getOwnPropertyDescriptor(copy, "__proto__")?.value).toEqual({ x: 1 })
    expect(copy?.ts).toBe(10)
  })

  it("does not mutate a deep-frozen input", () => {
    const e = { ts: 95_000, nested: { list: [1, 2] } }
    const snapshot = structuredClone(e)
    deepFreeze(e)
    expect(toEngineInput(e, LAST)?.ts).toBe(LAST)
    expect(toEngineInput(e, 200_000)).toBeNull()
    expect(e).toEqual(snapshot)
  })
})

describe("toEngineInput – with the real engine", () => {
  const rules: Rule[] = [
    RuleSchema.parse({ id: "r-heard", name: "heard", enabled: true, severity: "info", kind: "sound_heard", soundId: "bell" }),
    RuleSchema.parse({ id: "r-count", name: "count", enabled: true, severity: "warning", kind: "sound_count", soundId: "bell", count: 3 }),
  ]
  const snd = (ts: number): SoundEvent => ({ kind: "sound", soundId: "bell", confidence: 0.9, ts, deviceId: "dev-hall" })

  it("a slightly late remote event is ignored raw but counted after toEngineInput; a stale one is dropped", () => {
    const s1 = step(initialEngineState(), snd(100_000), rules).state
    expect(s1.lastTs).toBe(100_000)

    const late = snd(95_000)
    const raw = step(s1, late, rules)
    expect(raw.alerts).toEqual([])
    expect(raw.state).toEqual(s1)

    const clamped = toEngineInput(late, s1.lastTs)
    expect(clamped).not.toBeNull()
    if (clamped === null) return
    const fixed = step(s1, clamped, rules)
    expect(fixed.alerts.length).toBeGreaterThan(0)
    for (const a of fixed.alerts) expect(a.ts).toBe(100_000)
    expect(fixed.alerts.some((a) => a.ruleId === "r-heard")).toBe(true)

    expect(toEngineInput(snd(80_000), s1.lastTs)).toBeNull()
  })

  it("sound_count: out-of-order events count only after toEngineInput", () => {
    const countRules = rules.filter((r) => r.kind === "sound_count")
    const arrivals = [snd(100_000), snd(99_000), snd(98_000)]

    // raw: only the first counts
    let raw = initialEngineState()
    const rawAlerts = []
    for (const e of arrivals) {
      const out = step(raw, e, countRules)
      raw = out.state
      rawAlerts.push(...out.alerts)
    }
    expect(rawAlerts).toEqual([])
    expect(raw.soundCounts["r-count"]?.currentCount).toBe(1)

    // via toEngineInput: all three count, alert on the third
    let state = initialEngineState()
    const perEvent: number[] = []
    for (const e of arrivals) {
      const input = toEngineInput(e, state.lastTs)
      expect(input).not.toBeNull()
      if (input === null) return
      const out = step(state, input, countRules)
      state = out.state
      perEvent.push(out.alerts.length)
    }
    expect(perEvent).toEqual([0, 0, 1])
  })
})

// ── property tests ───────────────────────────────────────────────────────────

interface TestEvent {
  ts: number
  name: string
  n: number
  nested: { a: string[] }
  constructor?: string
}

const extraArb = fc.record(
  {
    name: fc.string(),
    n: fc.integer(),
    nested: fc.record({ a: fc.array(fc.string(), { maxLength: 3 }) }),
    constructor: fc.string(),
  },
  { requiredKeys: ["name", "n", "nested"] },
)

const lastTsArb = fc.oneof(
  fc.constant(0),
  fc.integer({ min: 0, max: 1_000_000 }),
  fc.integer({ min: 1_700_000_000_000, max: 1_800_000_000_000 }),
)

const maxLagArb = fc.oneof(fc.constant(MAX_LAG_MS), fc.integer({ min: 0, max: 60_000 }))

interface Case {
  event: TestEvent
  last: number
  lag: number
}

const caseArb: fc.Arbitrary<Case> = fc
  .tuple(
    lastTsArb,
    maxLagArb,
    fc.integer({ min: 0, max: 7 }),
    fc.integer({ min: -120_000, max: 120_000 }),
    extraArb,
  )
  .map(([last, lag, kind, rnd, extra]) => {
    const offsets = [-lag, -lag - 1, -lag + 1, 0, 1, rnd, -Math.abs(rnd), Math.abs(rnd)]
    return { event: { ...extra, ts: last + offsets[kind] } as TestEvent, last, lag }
  })

describe("toEngineInput – property tests", () => {
  it("Feature: 07-multi-betaal, Property 20: Late-event admission — Validates: Requirements 4.10, 12.2, 12.3, 12.4, 12.7", () => {
    fc.assert(
      fc.property(caseArb, ({ event, last, lag }) => {
        const r = toEngineInput(event, last, lag)
        const stale = event.ts < last - lag
        expect(r === null).toBe(stale)
        if (r !== null) {
          expect(r.ts).toBeGreaterThanOrEqual(last)
          if (event.ts >= last) expect(r.ts).toBe(event.ts)
          else expect(r.ts).toBe(last)
        }
        // default maxLagMs
        const d = toEngineInput(event, last)
        expect(d === null).toBe(event.ts < last - MAX_LAG_MS)
      }),
      { numRuns: 1000 },
    )
  })

  it("Feature: 07-multi-betaal, Property 21: toEngineInput is a pure copy — Validates: Requirements 12.5, 12.8", () => {
    fc.assert(
      fc.property(caseArb, ({ event, last, lag }) => {
        const snapshot = structuredClone(event)
        deepFreeze(event)
        const r = toEngineInput(event, last, lag)
        expect(event).toEqual(snapshot)
        if (r !== null) {
          expect(r).not.toBe(event)
          const { ts: _a, ...restResult } = r
          const { ts: _b, ...restInput } = snapshot
          void _a
          void _b
          expect(restResult).toEqual(restInput)
        }
      }),
      { numRuns: 1000 },
    )
  })
})
