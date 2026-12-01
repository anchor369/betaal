import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import {
  RuleSchema,
  DetectorEventSchema,
  AlertSchema,
  type Rule,
  type DetectorEvent,
} from "./schema"

// ── Helpers ───────────────────────────────────────────────────────────────────

function baseRule(overrides: Partial<Rule> = {}): Record<string, unknown> {
  return {
    id:       "r1",
    name:     "Test rule",
    enabled:  true,
    severity: "info",
    ...overrides,
  }
}

// ── Unit tests: valid rules ───────────────────────────────────────────────────

describe("RuleSchema – valid rules", () => {
  it("parses sound_heard", () => {
    const r = RuleSchema.parse({ ...baseRule(), kind: "sound_heard", soundId: "s1" })
    expect(r.kind).toBe("sound_heard")
  })

  it("parses sound_count with defaults", () => {
    const r = RuleSchema.parse({ ...baseRule(), kind: "sound_count", soundId: "s1", count: 3 })
    expect(r.kind).toBe("sound_count")
    if (r.kind === "sound_count") {
      expect(r.resetAfterMinutes).toBe(20)
    }
  })

  it("parses sound_count with explicit resetAfterMinutes", () => {
    const r = RuleSchema.parse({ ...baseRule(), kind: "sound_count", soundId: "s1", count: 5, resetAfterMinutes: 10 })
    if (r.kind === "sound_count") expect(r.resetAfterMinutes).toBe(10)
  })

  it("parses running_too_long", () => {
    const r = RuleSchema.parse({ ...baseRule(), kind: "running_too_long", machineId: "m1", maxMinutes: 15 })
    expect(r.kind).toBe("running_too_long")
  })

  it("parses stopped_early with defaults", () => {
    const r = RuleSchema.parse({ ...baseRule(), kind: "stopped_early", machineId: "m1", expectedMinutes: 70 })
    expect(r.kind).toBe("stopped_early")
    if (r.kind === "stopped_early") expect(r.tolerancePercent).toBe(15)
  })

  it("parses cycle_done with defaults", () => {
    const r = RuleSchema.parse({ ...baseRule(), kind: "cycle_done", machineId: "m1" })
    expect(r.kind).toBe("cycle_done")
    if (r.kind === "cycle_done") expect(r.minRunMinutes).toBe(2)
  })
})

// ── Unit tests: invalid rules ─────────────────────────────────────────────────

describe("RuleSchema – invalid rules", () => {
  it("rejects unknown kind", () => {
    expect(() => RuleSchema.parse({ ...baseRule(), kind: "magic" })).toThrow()
  })

  it("rejects sound_count.count = 0", () => {
    expect(() =>
      RuleSchema.parse({ ...baseRule(), kind: "sound_count", soundId: "s1", count: 0 })
    ).toThrow()
  })

  it("rejects sound_count.count = 21", () => {
    expect(() =>
      RuleSchema.parse({ ...baseRule(), kind: "sound_count", soundId: "s1", count: 21 })
    ).toThrow()
  })

  it("rejects running_too_long.maxMinutes = 0", () => {
    expect(() =>
      RuleSchema.parse({ ...baseRule(), kind: "running_too_long", machineId: "m1", maxMinutes: 0 })
    ).toThrow()
  })

  it("rejects running_too_long.maxMinutes = 601", () => {
    expect(() =>
      RuleSchema.parse({ ...baseRule(), kind: "running_too_long", machineId: "m1", maxMinutes: 601 })
    ).toThrow()
  })

  it("rejects stopped_early.expectedMinutes = 601", () => {
    expect(() =>
      RuleSchema.parse({ ...baseRule(), kind: "stopped_early", machineId: "m1", expectedMinutes: 601 })
    ).toThrow()
  })

  it("rejects rule with empty id", () => {
    expect(() =>
      RuleSchema.parse({ ...baseRule({ id: "" }), kind: "sound_heard", soundId: "s1" })
    ).toThrow()
  })

  it("rejects invalid severity", () => {
    expect(() =>
      RuleSchema.parse({ ...baseRule({ severity: "urgent" as never }), kind: "sound_heard", soundId: "s1" })
    ).toThrow()
  })
})

// ── Unit tests: DetectorEventSchema ──────────────────────────────────────────

describe("DetectorEventSchema", () => {
  it("parses a sound event", () => {
    const e: DetectorEvent = DetectorEventSchema.parse({
      kind: "sound", soundId: "s1", confidence: 0.9, ts: 1_000_000, deviceId: "d1",
    })
    expect(e.kind).toBe("sound")
  })

  it("parses a machine_state event", () => {
    const e = DetectorEventSchema.parse({
      kind: "machine_state", machineId: "m1", state: "RUNNING", ts: 1_000_001, deviceId: "d1",
    })
    expect(e.kind).toBe("machine_state")
  })

  it("parses a tick", () => {
    const e = DetectorEventSchema.parse({ kind: "tick", ts: 1_000_002 })
    expect(e.kind).toBe("tick")
  })

  it("rejects negative ts", () => {
    expect(() =>
      DetectorEventSchema.parse({ kind: "tick", ts: -1 })
    ).toThrow()
  })

  it("rejects confidence > 1", () => {
    expect(() =>
      DetectorEventSchema.parse({ kind: "sound", soundId: "s1", confidence: 1.5, ts: 1_000_000, deviceId: "d1" })
    ).toThrow()
  })
})

// ── Unit tests: AlertSchema ───────────────────────────────────────────────────

describe("AlertSchema", () => {
  it("parses a valid alert", () => {
    const a = AlertSchema.parse({
      ruleId: "r1", kind: "sound_heard", severity: "info", ts: 1_000_000, data: {},
    })
    expect(a.ruleId).toBe("r1")
  })

  it("rejects unknown kind", () => {
    expect(() =>
      AlertSchema.parse({ ruleId: "r1", kind: "unknown", severity: "info", ts: 1_000_000, data: {} })
    ).toThrow()
  })
})

// ── Property test 8: RuleSchema roundtrip ─────────────────────────────────────
// Validates: Req 1.1, 1.2
// Property: for any rule that passes parse, re-serialising to JSON and
// re-parsing produces an equal result (zod output is stable under JSON roundtrip).

describe("RuleSchema – property test 8: JSON roundtrip", () => {
  // Arbitrary generators for each kind
  const severities = ["info", "warning", "critical"] as const
  const anyBase = fc.record({
    id:       fc.string({ minLength: 1, maxLength: 36 }),
    name:     fc.string({ minLength: 1, maxLength: 80 }),
    enabled:  fc.boolean(),
    severity: fc.constantFrom(...severities),
  })

  const soundId   = fc.string({ minLength: 1, maxLength: 36 })
  const machineId = fc.string({ minLength: 1, maxLength: 36 })

  const anySoundHeard = anyBase.chain((base) =>
    fc.record({ soundId }).map((f) => ({ ...base, kind: "sound_heard" as const, ...f }))
  )

  const anySoundCount = anyBase.chain((base) =>
    fc.record({
      soundId,
      count:             fc.integer({ min: 1, max: 20 }),
      resetAfterMinutes: fc.float({ min: Math.fround(0.1), max: Math.fround(1440), noNaN: true }),
    }).map((f) => ({ ...base, kind: "sound_count" as const, ...f }))
  )

  const anyRunningTooLong = anyBase.chain((base) =>
    fc.record({ machineId, maxMinutes: fc.integer({ min: 1, max: 600 }) })
      .map((f) => ({ ...base, kind: "running_too_long" as const, ...f }))
  )

  const anyStoppedEarly = anyBase.chain((base) =>
    fc.record({
      machineId,
      expectedMinutes:  fc.integer({ min: 1, max: 600 }),
      tolerancePercent: fc.float({ min: Math.fround(0), max: Math.fround(100), noNaN: true }),
    }).map((f) => ({ ...base, kind: "stopped_early" as const, ...f }))
  )

  const anyCycleDone = anyBase.chain((base) =>
    fc.record({ machineId, minRunMinutes: fc.float({ min: Math.fround(0.1), max: Math.fround(600), noNaN: true }) })
      .map((f) => ({ ...base, kind: "cycle_done" as const, ...f }))
  )

  const anyRule = fc.oneof(
    anySoundHeard,
    anySoundCount,
    anyRunningTooLong,
    anyStoppedEarly,
    anyCycleDone,
  )

  it("parsed rules survive JSON roundtrip", () => {
    fc.assert(
      fc.property(anyRule, (raw) => {
        const result = RuleSchema.safeParse(raw)
        if (!result.success) return true  // skip invalid inputs

        const json    = JSON.stringify(result.data)
        const result2 = RuleSchema.safeParse(JSON.parse(json))
        if (!result2.success) return false

        expect(result2.data).toEqual(result.data)
        return true
      }),
      { numRuns: 500 },
    )
  })
})
