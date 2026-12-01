import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import { step, initialEngineState } from "./engine"
import type { EngineState } from "./engine"
import { RuleSchema } from "./schema"
import type { Rule, DetectorEvent } from "./schema"

// ── Event helpers ─────────────────────────────────────────────────────────────

function soundEvent(soundId: string, ts: number): DetectorEvent {
  return { kind: "sound", soundId, confidence: 0.9, ts, deviceId: "d1" }
}

function runningEvent(machineId: string, ts: number): DetectorEvent {
  return { kind: "machine_state", machineId, state: "RUNNING", ts, deviceId: "d1" }
}

function idleEvent(machineId: string, ts: number): DetectorEvent {
  return { kind: "machine_state", machineId, state: "IDLE", ts, deviceId: "d1" }
}

function tickEvent(ts: number): DetectorEvent {
  return { kind: "tick", ts }
}

// Run a sequence of events through the engine and collect all alerts
function runAll(
  events: DetectorEvent[],
  rules: Rule[],
  initState?: EngineState,
): { finalState: EngineState; allAlerts: ReturnType<typeof step>["alerts"] } {
  let state = initState ?? initialEngineState()
  const allAlerts: ReturnType<typeof step>["alerts"] = []
  for (const ev of events) {
    const result = step(state, ev, rules)
    state = result.state
    allAlerts.push(...result.alerts)
  }
  return { finalState: state, allAlerts }
}

// ── Unit tests: sound_heard ───────────────────────────────────────────────────

describe("sound_heard", () => {
  it("single matching event emits one alert", () => {
    const rule = RuleSchema.parse({ id: "r-sh", name: "Heard", enabled: true, severity: "info", kind: "sound_heard", soundId: "s1" })
    const { allAlerts } = runAll([soundEvent("s1", 1000)], [rule])
    expect(allAlerts).toHaveLength(1)
    expect(allAlerts[0]!.kind).toBe("sound_heard")
    expect(allAlerts[0]!.ruleId).toBe("r-sh")
  })

  it("non-matching soundId emits no alert", () => {
    const rule = RuleSchema.parse({ id: "r-sh", name: "Heard", enabled: true, severity: "info", kind: "sound_heard", soundId: "s1" })
    const { allAlerts } = runAll([soundEvent("s2", 1000)], [rule])
    expect(allAlerts).toHaveLength(0)
  })

  it("disabled rule emits no alert", () => {
    const rule = RuleSchema.parse({ id: "r-sh", name: "Heard", enabled: false, severity: "info", kind: "sound_heard", soundId: "s1" })
    const { allAlerts } = runAll([soundEvent("s1", 1000)], [rule])
    expect(allAlerts).toHaveLength(0)
  })
})

// ── Unit tests: sound_count ───────────────────────────────────────────────────

describe("sound_count", () => {
  const makeRule = (count = 3) =>
    RuleSchema.parse({ id: "r-sc", name: "Count", enabled: true, severity: "warning", kind: "sound_count", soundId: "s1", count, resetAfterMinutes: 20 })

  it("fires after exactly N events", () => {
    const events = [1000, 2000, 3000].map((ts) => soundEvent("s1", ts))
    const { allAlerts } = runAll(events, [makeRule(3)])
    expect(allAlerts.filter((a) => a.kind === "sound_count")).toHaveLength(1)
  })

  it("does not fire before N events", () => {
    const events = [1000, 2000].map((ts) => soundEvent("s1", ts))
    const { allAlerts } = runAll(events, [makeRule(3)])
    expect(allAlerts.filter((a) => a.kind === "sound_count")).toHaveLength(0)
  })

  it("session reset works (gap > resetAfterMinutes)", () => {
    const reset = 20 * 60_000 + 1
    const events = [
      soundEvent("s1", 1000),
      soundEvent("s1", 2000),
      soundEvent("s1", 2000 + reset),
      soundEvent("s1", 2000 + reset + 1000),
    ]
    const { allAlerts } = runAll(events, [makeRule(3)])
    expect(allAlerts.filter((a) => a.kind === "sound_count")).toHaveLength(0)
  })

  it("session reset fires correctly after reset + fresh count", () => {
    const reset = 20 * 60_000 + 1
    const events = [
      soundEvent("s1", 1000),
      soundEvent("s1", 2000),
      soundEvent("s1", 3000), // 3rd — fires
      soundEvent("s1", 3000 + reset),
      soundEvent("s1", 3000 + reset + 1000),
      soundEvent("s1", 3000 + reset + 2000), // 3rd after reset — fires again
    ]
    const { allAlerts } = runAll(events, [makeRule(3)])
    expect(allAlerts.filter((a) => a.kind === "sound_count")).toHaveLength(2)
  })

  it("tick resets stale session (count stays at 0 after tick)", () => {
    const reset = 20 * 60_000 + 1
    const { finalState } = runAll(
      [soundEvent("s1", 1000), soundEvent("s1", 2000), tickEvent(2000 + reset)],
      [makeRule(3)],
    )
    expect(finalState.soundCounts["r-sc"]?.currentCount).toBe(0)
  })
})

// ── Unit tests: running_too_long ──────────────────────────────────────────────

describe("running_too_long", () => {
  const TEN_MIN = 10 * 60_000
  const makeRule = (id = "r-rl", maxMinutes = 10) =>
    RuleSchema.parse({ id, name: "Too long", enabled: true, severity: "warning", kind: "running_too_long", machineId: "m1", maxMinutes })

  it("fires when duration exceeded on tick", () => {
    const { allAlerts } = runAll(
      [runningEvent("m1", 1000), tickEvent(1000 + TEN_MIN + 1)],
      [makeRule()],
    )
    expect(allAlerts.filter((a) => a.kind === "running_too_long")).toHaveLength(1)
  })

  it("does not fire before duration exceeded", () => {
    const { allAlerts } = runAll(
      [runningEvent("m1", 1000), tickEvent(1000 + TEN_MIN - 1)],
      [makeRule()],
    )
    expect(allAlerts.filter((a) => a.kind === "running_too_long")).toHaveLength(0)
  })

  it("fires at most once per run (second tick after threshold)", () => {
    const { allAlerts } = runAll(
      [
        runningEvent("m1", 1000),
        tickEvent(1000 + TEN_MIN + 1),
        tickEvent(1000 + TEN_MIN + 2000),
        tickEvent(1000 + TEN_MIN + 4000),
      ],
      [makeRule()],
    )
    expect(allAlerts.filter((a) => a.kind === "running_too_long")).toHaveLength(1)
  })

  // Bug E1: two running_too_long rules on one machine must both fire
  it("two running_too_long rules on one machine both fire", () => {
    const rule15 = RuleSchema.parse({ id: "r15", name: "15m", enabled: true, severity: "warning", kind: "running_too_long", machineId: "m1", maxMinutes: 15 })
    const rule30 = RuleSchema.parse({ id: "r30", name: "30m", enabled: true, severity: "warning", kind: "running_too_long", machineId: "m1", maxMinutes: 30 })
    const { allAlerts } = runAll([
      runningEvent("m1", 0),
      tickEvent(16 * 60_000),  // past 15 min
      tickEvent(31 * 60_000),  // past 30 min
    ], [rule15, rule30])
    const fired = allAlerts.filter((a) => a.kind === "running_too_long")
    expect(fired).toHaveLength(2)
    expect(fired.map((a) => a.ruleId).sort()).toEqual(["r15", "r30"])
  })

  // Bug E2: duplicate RUNNING must be ignored
  it("RUNNING when already running is ignored (keeps original start)", () => {
    const rule = RuleSchema.parse({ id: "r1", name: "r", enabled: true, severity: "warning", kind: "running_too_long", machineId: "m1", maxMinutes: 10 })
    // Start at t=0, second RUNNING at t=5min, tick at t=11min
    // If the second RUNNING resets start to 5min, 10-min threshold isn't reached by t=11min
    // If correctly ignored, the run started at t=0 so t=11min > 10min → fires
    const { allAlerts } = runAll([
      runningEvent("m1", 0),
      runningEvent("m1", 5 * 60_000),
      tickEvent(11 * 60_000),
    ], [rule])
    expect(allAlerts.filter((a) => a.kind === "running_too_long")).toHaveLength(1)
  })

  // Bug E5: running_too_long must fire on IDLE event when duration exceeded
  it("running_too_long fires on IDLE event when duration exceeded", () => {
    const rule = RuleSchema.parse({ id: "r1", name: "r", enabled: true, severity: "warning", kind: "running_too_long", machineId: "m1", maxMinutes: 10 })
    // No ticks — only RUNNING then IDLE after 15 min
    const { allAlerts } = runAll([
      runningEvent("m1", 0),
      idleEvent("m1", 15 * 60_000),
    ], [rule])
    expect(allAlerts.filter((a) => a.kind === "running_too_long")).toHaveLength(1)
  })
})

// ── Unit tests: stopped_early ─────────────────────────────────────────────────

describe("stopped_early", () => {
  const makeRule = (expectedMinutes = 60, tolerancePercent = 15) =>
    RuleSchema.parse({ id: "r-se", name: "Stopped early", enabled: true, severity: "warning", kind: "stopped_early", machineId: "m1", expectedMinutes, tolerancePercent })

  it("fires when duration < threshold", () => {
    // expectedMinutes=60, tolerancePercent=15 → threshold = 51 min
    // run for 30 min → fires
    const { allAlerts } = runAll(
      [runningEvent("m1", 1000), idleEvent("m1", 1000 + 30 * 60_000)],
      [makeRule(60, 15)],
    )
    expect(allAlerts.filter((a) => a.kind === "stopped_early")).toHaveLength(1)
  })

  it("does not fire when duration >= threshold", () => {
    // run for 55 min > threshold of 51 min → no alert
    const { allAlerts } = runAll(
      [runningEvent("m1", 1000), idleEvent("m1", 1000 + 55 * 60_000)],
      [makeRule(60, 15)],
    )
    expect(allAlerts.filter((a) => a.kind === "stopped_early")).toHaveLength(0)
  })
})

// ── Unit tests: cycle_done ────────────────────────────────────────────────────

describe("cycle_done", () => {
  const makeRule = (minRunMinutes = 2) =>
    RuleSchema.parse({ id: "r-cd", name: "Cycle done", enabled: true, severity: "info", kind: "cycle_done", machineId: "m1", minRunMinutes })

  it("fires when run duration >= minRunMinutes", () => {
    const { allAlerts } = runAll(
      [runningEvent("m1", 1000), idleEvent("m1", 1000 + 5 * 60_000)],
      [makeRule(2)],
    )
    expect(allAlerts.filter((a) => a.kind === "cycle_done")).toHaveLength(1)
  })

  it("does not fire when run duration < minRunMinutes", () => {
    const { allAlerts } = runAll(
      [runningEvent("m1", 1000), idleEvent("m1", 1000 + 1 * 60_000)],
      [makeRule(2)],
    )
    expect(allAlerts.filter((a) => a.kind === "cycle_done")).toHaveLength(0)
  })

  // Bug E2: spurious IDLE when not running
  it("IDLE when not running is ignored", () => {
    const rule = RuleSchema.parse({ id: "r1", name: "r", enabled: true, severity: "info", kind: "cycle_done", machineId: "m1", minRunMinutes: 1 })
    // No RUNNING event, just IDLE — should not fire
    const { allAlerts } = runAll([idleEvent("m1", 60_000)], [rule])
    expect(allAlerts.filter((a) => a.kind === "cycle_done")).toHaveLength(0)
  })
})

// ── Unit tests: out-of-order guard ────────────────────────────────────────────

describe("out-of-order guard", () => {
  const rule = RuleSchema.parse({ id: "r-sh", name: "Heard", enabled: true, severity: "info", kind: "sound_heard", soundId: "s1" })

  it("event with earlier ts is dropped", () => {
    const state = initialEngineState()
    const { state: s1 } = step(state, soundEvent("s1", 2000), [rule])
    const { state: s2, alerts } = step(s1, soundEvent("s1", 1000), [rule])
    expect(alerts).toHaveLength(0)
    expect(s2).toBe(s1) // same reference — no mutation
  })

  // Bug E3: same-ts event must be processed, not dropped
  it("same-ts event IS processed (not dropped)", () => {
    const r = RuleSchema.parse({ id: "r1", name: "r", enabled: true, severity: "info", kind: "sound_heard", soundId: "s1" })
    const state = initialEngineState()
    const { state: s1, alerts: a1 } = step(state, soundEvent("s1", 1000), [r])
    expect(a1).toHaveLength(1)
    // Same ts — should still fire (not dropped)
    const { alerts: a2 } = step(s1, soundEvent("s1", 1000), [r])
    expect(a2).toHaveLength(1)
  })
})

// ── Unit test: durationMinutes rounding (Bug E4) ──────────────────────────────

describe("durationMinutes rounding", () => {
  it("durationMinutes in alert data is rounded to 1 decimal", () => {
    // 65 min 20 sec = 65 * 60000 + 20000 = 3920000 ms => 65.333...min -> rounded = 65.3
    const rule = RuleSchema.parse({ id: "r1", name: "r", enabled: true, severity: "info", kind: "cycle_done", machineId: "m1", minRunMinutes: 1 })
    const { allAlerts } = runAll([
      runningEvent("m1", 0),
      idleEvent("m1", 65 * 60_000 + 20_000),  // 65 min 20 sec = 65.333... min
    ], [rule])
    expect(allAlerts).toHaveLength(1)
    expect((allAlerts[0]!.data as { durationMinutes: number }).durationMinutes).toBe(65.3)
  })

  it("stopped_early durationMinutes is rounded to 1 decimal", () => {
    // 65 min 20 sec = 65.333... min -> rounded = 65.3
    const rule = RuleSchema.parse({ id: "r1", name: "r", enabled: true, severity: "warning", kind: "stopped_early", machineId: "m1", expectedMinutes: 600, tolerancePercent: 0 })
    const { allAlerts } = runAll([
      runningEvent("m1", 0),
      idleEvent("m1", 65 * 60_000 + 20_000),
    ], [rule])
    expect(allAlerts).toHaveLength(1)
    expect((allAlerts[0]!.data as { durationMinutes: number }).durationMinutes).toBe(65.3)
  })

  it("running_too_long durationMinutes is rounded to 1 decimal", () => {
    const rule = RuleSchema.parse({ id: "r1", name: "r", enabled: true, severity: "warning", kind: "running_too_long", machineId: "m1", maxMinutes: 1 })
    const { allAlerts } = runAll([
      runningEvent("m1", 0),
      tickEvent(65 * 60_000 + 20_000),
    ], [rule])
    expect(allAlerts).toHaveLength(1)
    expect((allAlerts[0]!.data as { durationMinutes: number }).durationMinutes).toBe(65.3)
  })
})

// ── Arbitraries ───────────────────────────────────────────────────────────────

const severities = ["info", "warning", "critical"] as const
const anyBase = fc.record({
  id: fc.string({ minLength: 1, maxLength: 20 }),
  name: fc.string({ minLength: 1, maxLength: 40 }),
  enabled: fc.boolean(),
  severity: fc.constantFrom(...severities),
})

const anySoundHeardRule = anyBase.map((base) => ({
  ...base,
  kind: "sound_heard" as const,
  soundId: "s1",
}))

const anySoundCountRule = anyBase.map((base) => ({
  ...base,
  kind: "sound_count" as const,
  soundId: "s1",
  count: 3,
  resetAfterMinutes: 20,
}))

const anyRunningTooLongRule = anyBase.map((base) => ({
  ...base,
  kind: "running_too_long" as const,
  machineId: "m1",
  maxMinutes: 5,
}))

const anyStoppedEarlyRule = anyBase.map((base) => ({
  ...base,
  kind: "stopped_early" as const,
  machineId: "m1",
  expectedMinutes: 60,
  tolerancePercent: 15,
}))

const anyCycleDoneRule = anyBase.map((base) => ({
  ...base,
  kind: "cycle_done" as const,
  machineId: "m1",
  minRunMinutes: 2,
}))

const anyRule: fc.Arbitrary<Rule> = fc.oneof(
  anySoundHeardRule,
  anySoundCountRule,
  anyRunningTooLongRule,
  anyStoppedEarlyRule,
  anyCycleDoneRule,
) as fc.Arbitrary<Rule>

// Generate a strictly-increasing sequence of tick events
function sortedEventsArb(n: { min: number; max: number }): fc.Arbitrary<DetectorEvent[]> {
  return fc
    .array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: n.min, maxLength: n.max })
    .map((tsList) => {
      const sorted = [...new Set(tsList)].sort((a, b) => a - b)
      return sorted.map((ts) => ({ kind: "tick" as const, ts }))
    })
}

// ── Property test 1: Determinism + JSON roundtrip mid-sequence ────────────────
// Validates: Requirements 2.1

describe("Property test 1: same inputs produce identical outputs; state JSON roundtrip is transparent", () => {
  it("same inputs produce identical outputs; state JSON roundtrip is transparent", () => {
    fc.assert(
      fc.property(
        sortedEventsArb({ min: 2, max: 20 }),
        fc.array(anyRule, { minLength: 0, maxLength: 5 }),
        fc.integer({ min: 1, max: 19 }),
        (events, rules, splitRaw) => {
          const split = Math.min(splitRaw, events.length - 1)
          const firstHalf = events.slice(0, split)
          const secondHalf = events.slice(split)

          // Run first half
          const { finalState: midState } = runAll(firstHalf, rules as Rule[])

          // JSON roundtrip the state
          const roundTrippedState = JSON.parse(JSON.stringify(midState)) as EngineState

          // Run second half from both states
          const { allAlerts: alerts1 } = runAll(secondHalf, rules as Rule[], midState)
          const { allAlerts: alerts2 } = runAll(secondHalf, rules as Rule[], roundTrippedState)

          expect(alerts2).toEqual(alerts1)
        },
      ),
      { numRuns: 300 },
    )
  })
})

// ── Property test 2: sound_heard fires exactly once per matching event ─────────
// Validates: Requirements 2.2

describe("Property test 2: sound_heard fires exactly once per matching event", () => {
  it("alerts === number of matching events", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 0, maxLength: 30 })
          .map((tsList) => [...new Set(tsList)].sort((a, b) => a - b))
          .map((tsList) => tsList.map((ts) => soundEvent("s1", ts))),
        (events) => {
          const rule = RuleSchema.parse({ id: "r-sh", name: "Heard", enabled: true, severity: "info", kind: "sound_heard", soundId: "s1" })
          const { allAlerts } = runAll(events, [rule])
          const heard = allAlerts.filter((a) => a.kind === "sound_heard" && a.ruleId === rule.id)
          expect(heard).toHaveLength(events.length)
        },
      ),
      { numRuns: 300 },
    )
  })
})

// ── Property test 3: sound_count alert count ──────────────────────────────────
// Validates: Requirements 2.3

describe("Property test 3: sound_count total alerts = floor(N / count)", () => {
  it("correct number of alerts for N events within session", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),  // rule.count
        fc.integer({ min: 0, max: 60 }),  // N events
        (count, N) => {
          // Space events 1 second apart — well within 20-minute session
          const events = Array.from({ length: N }, (_, i) => soundEvent("s1", (i + 1) * 1000))
          const rule = RuleSchema.parse({ id: "r-sc", name: "Count", enabled: true, severity: "warning", kind: "sound_count", soundId: "s1", count, resetAfterMinutes: 20 })
          const { allAlerts, finalState } = runAll(events, [rule])
          const fired = allAlerts.filter((a) => a.kind === "sound_count" && a.ruleId === rule.id)
          expect(fired).toHaveLength(Math.floor(N / count))
          expect(finalState.soundCounts[rule.id]?.currentCount ?? 0).toBe(N % count)
        },
      ),
      { numRuns: 300 },
    )
  })

  it("if every gap > resetAfterMinutes, a count≥2 rule never fires", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 20 }),    // rule.count (≥ 2)
        fc.integer({ min: 1, max: 20 }),    // resetAfterMinutes
        fc.integer({ min: 2, max: 15 }),    // number of events
        (count, resetAfterMinutes, numEvents) => {
          // Space every event more than resetAfterMinutes apart
          const gapMs = resetAfterMinutes * 60_000 + 1
          const events = Array.from({ length: numEvents }, (_, i) =>
            soundEvent("s1", (i + 1) * gapMs),
          )
          const rule = RuleSchema.parse({
            id: "r-sc", name: "Count", enabled: true, severity: "warning",
            kind: "sound_count", soundId: "s1", count, resetAfterMinutes,
          })
          const { allAlerts } = runAll(events, [rule])
          expect(allAlerts.filter((a) => a.kind === "sound_count")).toHaveLength(0)
        },
      ),
      { numRuns: 300 },
    )
  })
})

// ── Property test 4: running_too_long fires at most once per run per rule ──────
// Validates: Requirements 2.4
// Extended: two rules on same machine, repeated RUNNING events

describe("Property test 4: running_too_long fires at most once per run per rule; repeated RUNNING ignored", () => {
  it("fires 0 or 1 times per rule regardless of tick count", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 60 }),                         // maxMinutes
        fc.integer({ min: 0, max: 120 }),                        // run duration in minutes
        fc.array(fc.float({ min: Math.fround(0), max: Math.fround(1), noNaN: true }), { minLength: 0, maxLength: 20 }),
        (maxMinutes, runDurationMinutes, tickPositions) => {
          const runStartTs = 1_000_000
          const runDurationMs = runDurationMinutes * 60_000
          const idleTs = runStartTs + runDurationMs + 1

          const tickTimes = tickPositions
            .map((f) => runStartTs + Math.floor(f * Math.max(runDurationMs, 1)) + 1)
            .filter((t) => t < idleTs && t > runStartTs)
          const uniqueTicks = [...new Set(tickTimes)].sort((a, b) => a - b)

          const events: DetectorEvent[] = [
            runningEvent("m1", runStartTs),
            ...uniqueTicks.map((ts) => tickEvent(ts)),
            idleEvent("m1", idleTs),
          ]

          const rule = RuleSchema.parse({ id: "r-rl", name: "Too long", enabled: true, severity: "warning", kind: "running_too_long", machineId: "m1", maxMinutes })
          const { allAlerts } = runAll(events, [rule])
          const fired = allAlerts.filter((a) => a.kind === "running_too_long" && a.ruleId === rule.id)
          expect(fired.length).toBeLessThanOrEqual(1)
        },
      ),
      { numRuns: 300 },
    )
  })

  it("two rules on same machine each fire at most once; repeated RUNNING ignored", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 30 }),    // maxMinutes for rule 1
        fc.integer({ min: 1, max: 30 }),    // maxMinutes for rule 2
        fc.integer({ min: 0, max: 60 }),    // run duration in minutes
        fc.array(fc.float({ min: Math.fround(0), max: Math.fround(1), noNaN: true }), { minLength: 0, maxLength: 10 }),  // tick positions
        fc.array(fc.float({ min: Math.fround(0), max: Math.fround(1), noNaN: true }), { minLength: 0, maxLength: 5 }),   // extra RUNNING positions
        (max1, max2, runDurationMinutes, tickPositions, extraRunPositions) => {
          const runStartTs = 1_000_000
          const runDurationMs = runDurationMinutes * 60_000
          const idleTs = runStartTs + runDurationMs + 1

          const ticks = tickPositions
            .map((f) => runStartTs + Math.floor(f * Math.max(runDurationMs, 1)) + 1)
            .filter((t) => t < idleTs)
          const extraRunnings = extraRunPositions
            .map((f) => runStartTs + Math.floor(f * Math.max(runDurationMs, 1)) + 1)
            .filter((t) => t < idleTs)

          const intermediates: DetectorEvent[] = [
            ...ticks.map((ts) => tickEvent(ts)),
            ...extraRunnings.map((ts) => runningEvent("m1", ts)),
          ].sort((a, b) => a.ts - b.ts)

          // Deduplicate by ts (keep first)
          const seen = new Set<number>()
          const dedupedIntermediates = intermediates.filter((e) => {
            if (seen.has(e.ts)) return false
            seen.add(e.ts)
            return true
          })

          const events: DetectorEvent[] = [
            runningEvent("m1", runStartTs),
            ...dedupedIntermediates,
            idleEvent("m1", idleTs),
          ]

          const rule1 = RuleSchema.parse({ id: "r1", name: "r1", enabled: true, severity: "warning", kind: "running_too_long", machineId: "m1", maxMinutes: max1 })
          const rule2 = RuleSchema.parse({ id: "r2", name: "r2", enabled: true, severity: "warning", kind: "running_too_long", machineId: "m1", maxMinutes: max2 })

          const { allAlerts } = runAll(events, [rule1, rule2])
          const fired1 = allAlerts.filter((a) => a.kind === "running_too_long" && a.ruleId === "r1")
          const fired2 = allAlerts.filter((a) => a.kind === "running_too_long" && a.ruleId === "r2")
          expect(fired1.length).toBeLessThanOrEqual(1)
          expect(fired2.length).toBeLessThanOrEqual(1)
        },
      ),
      { numRuns: 300 },
    )
  })
})

// ── Property test 5: exact condition checks ───────────────────────────────────
// Validates: Requirements 2.5
// stopped_early fires iff d < expected×(1−tol); cycle_done fires iff d ≥ minRun

describe("Property test 5: stopped_early fires iff d < expected×(1−tol); cycle_done fires iff d ≥ minRun", () => {
  it("stopped_early and cycle_done fire exactly when expected", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 600 }),    // expectedMinutes
        fc.float({ min: Math.fround(0), max: Math.fround(50), noNaN: true }),  // tolerancePercent
        fc.integer({ min: 1, max: 600 }),    // minRunMinutes
        fc.integer({ min: 0, max: 1200 }),   // run duration in minutes
        (expectedMinutes, tolerancePercent, minRunMinutes, runDurationMinutes) => {
          const runStartTs = 1_000_000
          // Expected values must use the exact run length the engine sees.
          // (An earlier version ended the run 1 ms late, which failed whenever a
          // fractional tolerance put the threshold inside that 1 ms — see E7.)
          const durationMs = runDurationMinutes * 60_000
          const idleTs = runStartTs + durationMs

          const seRule = RuleSchema.parse({
            id: "r-se", name: "SE", enabled: true, severity: "warning",
            kind: "stopped_early", machineId: "m1", expectedMinutes, tolerancePercent,
          })
          const cdRule = RuleSchema.parse({
            id: "r-cd", name: "CD", enabled: true, severity: "info",
            kind: "cycle_done", machineId: "m1", minRunMinutes,
          })

          const { allAlerts } = runAll([
            runningEvent("m1", runStartTs),
            idleEvent("m1", idleTs),
          ], [seRule, cdRule])

          const seThreshold = expectedMinutes * (1 - tolerancePercent / 100) * 60_000
          const expectedSE = durationMs < seThreshold
          const expectedCD = durationMs >= minRunMinutes * 60_000

          const firedSE = allAlerts.some((a) => a.kind === "stopped_early")
          const firedCD = allAlerts.some((a) => a.kind === "cycle_done")

          expect(firedSE).toBe(expectedSE)
          expect(firedCD).toBe(expectedCD)
        },
      ),
      { numRuns: 500 },
    )
  })
})

// ── Property test 6: state is JSON-serialisable ───────────────────────────────
// Validates: Requirements 2.6

describe("Property test 6: state is JSON-serialisable after every step", () => {
  it("JSON roundtrip of state is deep-equal to original", () => {
    fc.assert(
      fc.property(
        sortedEventsArb({ min: 1, max: 15 }),
        fc.array(anyRule, { minLength: 0, maxLength: 5 }),
        (events, rules) => {
          let state = initialEngineState()
          for (const ev of events) {
            const result = step(state, ev, rules as Rule[])
            state = result.state
            const roundTripped = JSON.parse(JSON.stringify(state)) as EngineState
            expect(roundTripped).toEqual(state)
          }
        },
      ),
      { numRuns: 200 },
    )
  })
})

// ── Property test 7: inserting stale events never changes alert list ───────────
// Validates: Requirements 2.7

describe("Property test 7: inserting stale events anywhere never changes the alert list", () => {
  it("inserting stale events after the first event never changes results", () => {
    fc.assert(
      fc.property(
        sortedEventsArb({ min: 2, max: 15 }),
        fc.array(anyRule, { minLength: 0, maxLength: 5 }),
        (events, rules) => {
          if (events.length < 2) return

          // Run clean sequence
          const { allAlerts: cleanAlerts } = runAll(events, rules as Rule[])

          // Create stale event: ts strictly less than events[0].ts
          const firstTs = events[0]!.ts
          if (firstTs <= 1) return  // can't make a stale event
          const staleEvent: DetectorEvent = { kind: "tick", ts: firstTs - 1 }

          // Insert stale event at position 1 (after the first event, so it is always dropped)
          const withStale: DetectorEvent[] = [
            events[0]!,
            staleEvent,
            ...events.slice(1),
          ]

          const { allAlerts: staleAlerts } = runAll(withStale, rules as Rule[])
          expect(staleAlerts).toEqual(cleanAlerts)
        },
      ),
      { numRuns: 300 },
    )
  })
})

// ── Regression E6: once-per-run flag must not go stale across runs ───────────
describe("running_too_long: fired flag is tied to the run (E6)", () => {
  const M = 60_000
  const on = RuleSchema.parse({ id: "t", name: "Pump", enabled: true, severity: "warning", kind: "running_too_long", machineId: "m1", maxMinutes: 15 })
  const off = { ...on, enabled: false } as Rule

  it("fires again in a second run", () => {
    const { allAlerts } = runAll(
      [runningEvent("m1", 1000), tickEvent(1000 + 16 * M), idleEvent("m1", 1000 + 20 * M), runningEvent("m1", 1000 + 30 * M), tickEvent(1000 + 46 * M)],
      [on],
    )
    expect(allAlerts.filter((a) => a.ruleId === "t")).toHaveLength(2)
  })

  it("rule disabled when the next run starts, re-enabled mid-run, still fires once", () => {
    let state = initialEngineState()
    let count = 0
    const steps: [DetectorEvent, Rule[]][] = [
      [runningEvent("m1", 1000), [on]],
      [tickEvent(1000 + 16 * M), [on]],
      [idleEvent("m1", 1000 + 20 * M), [on]],
      [runningEvent("m1", 1000 + 30 * M), [off]],
      [tickEvent(1000 + 46 * M), [on]],
      [tickEvent(1000 + 50 * M), [on]],
    ]
    for (const [ev, rules] of steps) {
      const r = step(state, ev, rules)
      state = r.state
      count += r.alerts.length
    }
    expect(count).toBe(2)
  })
})
