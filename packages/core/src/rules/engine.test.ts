import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import { step, initialEngineState } from "./engine"
import type { EngineState } from "./engine"
import type { Rule, DetectorEvent } from "./schema"

// ── Helpers ───────────────────────────────────────────────────────────────────

function soundHeardRule(overrides: Partial<Rule> = {}): Rule {
  return {
    id: "r-sh",
    name: "Heard",
    enabled: true,
    severity: "info",
    kind: "sound_heard",
    soundId: "s1",
    ...overrides,
  } as Rule
}

function soundCountRule(count = 3, overrides: Partial<Rule> = {}): Rule {
  return {
    id: "r-sc",
    name: "Count",
    enabled: true,
    severity: "warning",
    kind: "sound_count",
    soundId: "s1",
    count,
    resetAfterMinutes: 20,
    ...overrides,
  } as Rule
}

function runningTooLongRule(maxMinutes = 10, overrides: Partial<Rule> = {}): Rule {
  return {
    id: "r-rl",
    name: "Too long",
    enabled: true,
    severity: "warning",
    kind: "running_too_long",
    machineId: "m1",
    maxMinutes,
    ...overrides,
  } as Rule
}

function stoppedEarlyRule(expectedMinutes = 60, tolerancePercent = 15, overrides: Partial<Rule> = {}): Rule {
  return {
    id: "r-se",
    name: "Stopped early",
    enabled: true,
    severity: "warning",
    kind: "stopped_early",
    machineId: "m1",
    expectedMinutes,
    tolerancePercent,
    ...overrides,
  } as Rule
}

function cycleDoneRule(minRunMinutes = 2, overrides: Partial<Rule> = {}): Rule {
  return {
    id: "r-cd",
    name: "Cycle done",
    enabled: true,
    severity: "info",
    kind: "cycle_done",
    machineId: "m1",
    minRunMinutes,
    ...overrides,
  } as Rule
}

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
    const { allAlerts } = runAll([soundEvent("s1", 1000)], [soundHeardRule()])
    expect(allAlerts).toHaveLength(1)
    expect(allAlerts[0]!.kind).toBe("sound_heard")
    expect(allAlerts[0]!.ruleId).toBe("r-sh")
  })

  it("non-matching soundId emits no alert", () => {
    const { allAlerts } = runAll([soundEvent("s2", 1000)], [soundHeardRule()])
    expect(allAlerts).toHaveLength(0)
  })

  it("disabled rule emits no alert", () => {
    const { allAlerts } = runAll(
      [soundEvent("s1", 1000)],
      [soundHeardRule({ enabled: false } as Partial<Rule>)],
    )
    expect(allAlerts).toHaveLength(0)
  })
})

// ── Unit tests: sound_count ───────────────────────────────────────────────────

describe("sound_count", () => {
  it("fires after exactly N events", () => {
    const events = [1000, 2000, 3000].map((ts) => soundEvent("s1", ts))
    const { allAlerts } = runAll(events, [soundCountRule(3)])
    expect(allAlerts.filter((a) => a.kind === "sound_count")).toHaveLength(1)
  })

  it("does not fire before N events", () => {
    const events = [1000, 2000].map((ts) => soundEvent("s1", ts))
    const { allAlerts } = runAll(events, [soundCountRule(3)])
    expect(allAlerts.filter((a) => a.kind === "sound_count")).toHaveLength(0)
  })

  it("session reset works (gap > resetAfterMinutes)", () => {
    // 2 events, then gap > 20 min, then 2 more events — should NOT fire (count=3)
    const reset = 20 * 60_000 + 1
    const events = [
      soundEvent("s1", 1000),
      soundEvent("s1", 2000),
      soundEvent("s1", 2000 + reset),
      soundEvent("s1", 2000 + reset + 1000),
    ]
    const { allAlerts } = runAll(events, [soundCountRule(3)])
    expect(allAlerts.filter((a) => a.kind === "sound_count")).toHaveLength(0)
  })

  it("session reset fires correctly after reset + fresh count", () => {
    // 3 events all within session => fire once; gap resets; 3 more => fire again
    const reset = 20 * 60_000 + 1
    const events = [
      soundEvent("s1", 1000),
      soundEvent("s1", 2000),
      soundEvent("s1", 3000), // 3rd — fires
      soundEvent("s1", 3000 + reset),
      soundEvent("s1", 3000 + reset + 1000),
      soundEvent("s1", 3000 + reset + 2000), // 3rd after reset — fires again
    ]
    const { allAlerts } = runAll(events, [soundCountRule(3)])
    expect(allAlerts.filter((a) => a.kind === "sound_count")).toHaveLength(2)
  })

  it("tick resets stale session (count stays at 0 after tick)", () => {
    const reset = 20 * 60_000 + 1
    // 2 events, then tick after gap — count should reset to 0
    const { finalState } = runAll(
      [
        soundEvent("s1", 1000),
        soundEvent("s1", 2000),
        tickEvent(2000 + reset),
      ],
      [soundCountRule(3)],
    )
    expect(finalState.soundCounts["r-sc"]?.currentCount).toBe(0)
  })
})

// ── Unit tests: running_too_long ──────────────────────────────────────────────

describe("running_too_long", () => {
  const TEN_MIN = 10 * 60_000

  it("fires when duration exceeded on tick", () => {
    const { allAlerts } = runAll(
      [
        runningEvent("m1", 1000),
        tickEvent(1000 + TEN_MIN + 1),
      ],
      [runningTooLongRule(10)],
    )
    expect(allAlerts.filter((a) => a.kind === "running_too_long")).toHaveLength(1)
  })

  it("does not fire before duration exceeded", () => {
    const { allAlerts } = runAll(
      [
        runningEvent("m1", 1000),
        tickEvent(1000 + TEN_MIN - 1),
      ],
      [runningTooLongRule(10)],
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
      [runningTooLongRule(10)],
    )
    expect(allAlerts.filter((a) => a.kind === "running_too_long")).toHaveLength(1)
  })
})

// ── Unit tests: stopped_early ─────────────────────────────────────────────────

describe("stopped_early", () => {
  it("fires when duration < threshold", () => {
    // expectedMinutes=60, tolerancePercent=15 → threshold = 51 min
    // run for 30 min → fires
    const { allAlerts } = runAll(
      [
        runningEvent("m1", 1000),
        idleEvent("m1", 1000 + 30 * 60_000),
      ],
      [stoppedEarlyRule(60, 15)],
    )
    expect(allAlerts.filter((a) => a.kind === "stopped_early")).toHaveLength(1)
  })

  it("does not fire when duration >= threshold", () => {
    // run for 55 min > threshold of 51 min → no alert
    const { allAlerts } = runAll(
      [
        runningEvent("m1", 1000),
        idleEvent("m1", 1000 + 55 * 60_000),
      ],
      [stoppedEarlyRule(60, 15)],
    )
    expect(allAlerts.filter((a) => a.kind === "stopped_early")).toHaveLength(0)
  })
})

// ── Unit tests: cycle_done ────────────────────────────────────────────────────

describe("cycle_done", () => {
  it("fires when run duration >= minRunMinutes", () => {
    const { allAlerts } = runAll(
      [
        runningEvent("m1", 1000),
        idleEvent("m1", 1000 + 5 * 60_000),
      ],
      [cycleDoneRule(2)],
    )
    expect(allAlerts.filter((a) => a.kind === "cycle_done")).toHaveLength(1)
  })

  it("does not fire when run duration < minRunMinutes", () => {
    const { allAlerts } = runAll(
      [
        runningEvent("m1", 1000),
        idleEvent("m1", 1000 + 1 * 60_000),
      ],
      [cycleDoneRule(2)],
    )
    expect(allAlerts.filter((a) => a.kind === "cycle_done")).toHaveLength(0)
  })
})

// ── Unit tests: out-of-order guard ────────────────────────────────────────────

describe("out-of-order guard", () => {
  it("event with same ts as lastTs is ignored", () => {
    const state = initialEngineState()
    const { state: s1 } = step(state, soundEvent("s1", 1000), [soundHeardRule()])
    const { state: s2, alerts } = step(s1, soundEvent("s1", 1000), [soundHeardRule()])
    expect(alerts).toHaveLength(0)
    expect(s2).toBe(s1) // same reference — no mutation
  })

  it("event with earlier ts is ignored", () => {
    const state = initialEngineState()
    const { state: s1 } = step(state, soundEvent("s1", 2000), [soundHeardRule()])
    const { state: s2, alerts } = step(s1, soundEvent("s1", 1000), [soundHeardRule()])
    expect(alerts).toHaveLength(0)
    expect(s2).toBe(s1)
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

// Generate a valid DetectorEvent with ts in range [base, base + range]
function makeEventArb(base: number, range: number): fc.Arbitrary<DetectorEvent> {
  return fc.oneof(
    fc.record({ ts: fc.integer({ min: base + 1, max: base + range }) }).map((r) => ({
      kind: "sound" as const,
      soundId: "s1",
      confidence: 0.9,
      ts: r.ts,
      deviceId: "d1",
    })),
    fc.record({ ts: fc.integer({ min: base + 1, max: base + range }) }).map((r) => ({
      kind: "machine_state" as const,
      machineId: "m1",
      state: "RUNNING" as const,
      ts: r.ts,
      deviceId: "d1",
    })),
    fc.record({ ts: fc.integer({ min: base + 1, max: base + range }) }).map((r) => ({
      kind: "machine_state" as const,
      machineId: "m1",
      state: "IDLE" as const,
      ts: r.ts,
      deviceId: "d1",
    })),
    fc.record({ ts: fc.integer({ min: base + 1, max: base + range }) }).map((r) => ({
      kind: "tick" as const,
      ts: r.ts,
    })),
  )
}

// Generate a strictly-increasing sequence of events
function sortedEventsArb(n: { min: number; max: number }): fc.Arbitrary<DetectorEvent[]> {
  return fc
    .array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: n.min, maxLength: n.max })
    .map((tsList) => {
      // deduplicate and sort
      const sorted = [...new Set(tsList)].sort((a, b) => a - b)
      return sorted.map((ts) => ({ kind: "tick" as const, ts }))
    })
}

// ── Property test 1: disabled rules never produce alerts ──────────────────────
// Validates: Requirements 2.1

describe("Property test 1: disabled rules never produce alerts", () => {
  it("all disabled rules => zero alerts for any event sequence", () => {
    fc.assert(
      fc.property(
        fc.array(anyRule, { minLength: 1, maxLength: 10 }).map((rules) =>
          rules.map((r) => ({ ...r, enabled: false })),
        ),
        sortedEventsArb({ min: 1, max: 20 }),
        (rules, events) => {
          const { allAlerts } = runAll(events, rules as Rule[])
          expect(allAlerts).toHaveLength(0)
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
          const rule = soundHeardRule()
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
        fc.integer({ min: 1, max: 20 }),    // rule.count
        fc.integer({ min: 0, max: 60 }),    // N events
        (count, N) => {
          // Space events 1 second apart — well within 20-minute session
          const events = Array.from({ length: N }, (_, i) => soundEvent("s1", (i + 1) * 1000))
          const rule = soundCountRule(count)
          const { allAlerts, finalState } = runAll(events, [rule])
          const fired = allAlerts.filter((a) => a.kind === "sound_count" && a.ruleId === rule.id)
          expect(fired).toHaveLength(Math.floor(N / count))
          expect(finalState.soundCounts[rule.id]?.currentCount ?? 0).toBe(N % count)
        },
      ),
      { numRuns: 300 },
    )
  })
})

// ── Property test 4: running_too_long fires at most once per run ──────────────
// Validates: Requirements 2.4

describe("Property test 4: running_too_long fires at most once per run", () => {
  it("fires 0 or 1 times regardless of tick count", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 60 }),                         // maxMinutes
        fc.integer({ min: 0, max: 120 }),                        // run duration in minutes
        fc.array(fc.float({ min: Math.fround(0), max: Math.fround(1), noNaN: true }), { minLength: 0, maxLength: 20 }), // tick positions (fraction of run)
        (maxMinutes, runDurationMinutes, tickPositions) => {
          const runStartTs = 1_000_000
          const runDurationMs = runDurationMinutes * 60_000
          const idleTs = runStartTs + runDurationMs + 1

          // Generate strictly-increasing ticks within the run
          const tickTimes = tickPositions
            .map((f) => runStartTs + Math.floor(f * runDurationMs) + 1)
            .filter((t) => t < idleTs && t > runStartTs)
          const uniqueTicks = [...new Set(tickTimes)].sort((a, b) => a - b)

          const events: DetectorEvent[] = [
            runningEvent("m1", runStartTs),
            ...uniqueTicks.map((ts) => tickEvent(ts)),
            idleEvent("m1", idleTs),
          ]

          const rule = runningTooLongRule(maxMinutes)
          const { allAlerts } = runAll(events, [rule])
          const fired = allAlerts.filter((a) => a.kind === "running_too_long" && a.ruleId === rule.id)
          expect(fired.length).toBeLessThanOrEqual(1)
        },
      ),
      { numRuns: 300 },
    )
  })
})

// ── Property test 5: stopped_early and cycle_done each fire at most once ───────
// Validates: Requirements 2.5

describe("Property test 5: stopped_early and cycle_done each fire at most once per run", () => {
  it("each fires 0 or 1 times for a single RUNNING→IDLE cycle", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 600 }),     // expectedMinutes
        fc.float({ min: Math.fround(0), max: Math.fround(50), noNaN: true }), // tolerancePercent
        fc.integer({ min: 1, max: 600 }),     // minRunMinutes (for cycle_done)
        fc.integer({ min: 0, max: 1200 }),    // run duration in minutes
        (expectedMinutes, tolerancePercent, minRunMinutes, runDurationMinutes) => {
          const runStartTs = 1_000_000
          const idleTs = runStartTs + runDurationMinutes * 60_000 + 1

          const events: DetectorEvent[] = [
            runningEvent("m1", runStartTs),
            idleEvent("m1", idleTs),
          ]

          const rules: Rule[] = [
            stoppedEarlyRule(expectedMinutes, tolerancePercent),
            cycleDoneRule(minRunMinutes),
          ]

          const { allAlerts } = runAll(events, rules)
          const seCount = allAlerts.filter((a) => a.kind === "stopped_early").length
          const cdCount = allAlerts.filter((a) => a.kind === "cycle_done").length

          expect(seCount).toBeLessThanOrEqual(1)
          expect(cdCount).toBeLessThanOrEqual(1)
        },
      ),
      { numRuns: 300 },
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

// ── Property test 7: out-of-order events produce no state change ───────────────
// Validates: Requirements 2.7

describe("Property test 7: out-of-order events produce no state change", () => {
  it("step returns same state and empty alerts for ts <= lastTs", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),  // lastTs
        makeEventArb(1, 500_000),                 // event (ts will be forced to <= lastTs)
        fc.array(anyRule, { minLength: 0, maxLength: 5 }),
        (lastTs, event, rules) => {
          // Force event.ts to be <= lastTs
          const oooEvent: DetectorEvent = { ...event, ts: Math.min(event.ts, lastTs) }

          const state: EngineState = {
            lastTs,
            soundCounts: {},
            machineRuns: {},
          }

          const { state: nextState, alerts } = step(state, oooEvent, rules as Rule[])
          expect(alerts).toHaveLength(0)
          expect(nextState).toBe(state) // exact same reference
        },
      ),
      { numRuns: 300 },
    )
  })
})
