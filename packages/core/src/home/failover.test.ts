import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import { step, initialEngineState } from "../rules/engine"
import type { EngineState } from "../rules/engine"
import { RuleSchema } from "../rules/schema"
import type { Alert, DetectorEvent, Rule } from "../rules/schema"
import { fuse, initialFusionState } from "./fuse"
import type { Detection, FusionState, LogicalEvent } from "./fuse"
import { toEngineInput } from "./order"

// ── brain loop model (test code only; mirrors the runtime in design.md) ──────

type Home = { engine: EngineState; fusion: FusionState }

type Input =
  | { t: "detection"; d: Detection }
  | { t: "machine"; machineId: string; state: "RUNNING" | "IDLE"; ts: number; deviceId: string }
  | { t: "tick"; ts: number }

interface Stats {
  runs: number
  runsWithAlertsBeforeCut: number
  runsWithAlertsAfterCut: number
  runsNonEmptyRestore: number
  joins: number
  clamped: number
  stale: number
}
const newStats = (): Stats => ({
  runs: 0,
  runsWithAlertsBeforeCut: 0,
  runsWithAlertsAfterCut: 0,
  runsNonEmptyRestore: 0,
  joins: 0,
  clamped: 0,
  stale: 0,
})
const stats: Stats = newStats()

function feed(home: Home, ev: DetectorEvent, rules: Rule[]): { home: Home; alerts: Alert[] } {
  const inp = toEngineInput(ev, home.engine.lastTs)
  if (inp === null) {
    stats.stale += 1
    return { home, alerts: [] } // timeline only
  }
  if (inp.ts !== ev.ts) stats.clamped += 1
  const r = step(home.engine, inp, rules)
  return { home: { engine: r.state, fusion: home.fusion }, alerts: r.alerts }
}

function brainStep(
  home: Home,
  input: Input,
  rules: Rule[],
): { home: Home; alerts: Alert[]; events: LogicalEvent[] } {
  if (input.t === "detection") {
    const f = fuse(home.fusion, input.d)
    if (f.event === null && f.cluster.detections > 1) stats.joins += 1
    const next: Home = { engine: home.engine, fusion: f.state }
    if (f.event === null) return { home: next, alerts: [], events: [] }
    const ev: DetectorEvent = {
      kind: "sound",
      soundId: f.event.soundId,
      confidence: f.event.confidence,
      ts: f.event.ts,
      deviceId: f.event.deviceId,
    }
    const r = feed(next, ev, rules)
    return { home: r.home, alerts: r.alerts, events: [f.event] }
  }
  const ev: DetectorEvent =
    input.t === "machine"
      ? { kind: "machine_state", machineId: input.machineId, state: input.state, ts: input.ts, deviceId: input.deviceId }
      : { kind: "tick", ts: input.ts }
  const r = feed(home, ev, rules)
  return { home: r.home, alerts: r.alerts, events: [] }
}

function runAll(home: Home, inputs: Input[], rules: Rule[]) {
  let h = home
  const alerts: Alert[] = []
  const events: LogicalEvent[] = []
  for (const i of inputs) {
    const r = brainStep(h, i, rules)
    h = r.home
    alerts.push(...r.alerts)
    events.push(...r.events)
  }
  return { home: h, alerts, events }
}

const roundTrip = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T
const freshHome = (): Home => ({ engine: initialEngineState(), fusion: initialFusionState() })

// ── generators ───────────────────────────────────────────────────────────────

const START_TS = 1_700_000_000_000
const SOUNDS = ["snd-a", "snd-b"]
const MACHINES = ["mac-a", "mac-b"]
const DEVICES = ["kitchen", "hall", "washer", "constructor", "__proto__", "toString"]

const sevArb = fc.constantFrom("info", "warning", "critical")
const soundIdArb = fc.constantFrom(...SOUNDS)
const machineIdArb = fc.constantFrom(...MACHINES)

const ruleSpecArb = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("sound_heard" as const),
      soundId: soundIdArb,
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("sound_count" as const),
      soundId: soundIdArb,
      count: fc.oneof(
        { weight: 4, arbitrary: fc.integer({ min: 1, max: 2 }) },
        { weight: 1, arbitrary: fc.integer({ min: 3, max: 4 }) },
      ),
      resetAfterMinutes: fc.option(fc.integer({ min: 1, max: 5 }), { nil: undefined }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("running_too_long" as const),
      machineId: machineIdArb,
      maxMinutes: fc.integer({ min: 1, max: 3 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("stopped_early" as const),
      machineId: machineIdArb,
      expectedMinutes: fc.integer({ min: 1, max: 3 }),
      tolerancePercent: fc.option(fc.integer({ min: 0, max: 50 }), { nil: undefined }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("cycle_done" as const),
      machineId: machineIdArb,
      minRunMinutes: fc.option(fc.constantFrom(0.5, 1, 2), { nil: undefined }),
    }),
  },
)

// Rules are built only through RuleSchema.parse; ids r-0, r-1, ... are unique.
const rulesFromSpecsArb: fc.Arbitrary<Rule[]> = fc
  .array(
    fc.record({
      spec: ruleSpecArb,
      enabledRoll: fc.integer({ min: 0, max: 9 }),
      severity: sevArb,
    }),
    { minLength: 1, maxLength: 6 },
  )
  .map((items) =>
    items.map((it, idx) => {
      const clean = Object.fromEntries(Object.entries(it.spec).filter(([, v]) => v !== undefined))
      return RuleSchema.parse({
        id: `r-${idx}`,
        name: `rule ${idx}`,
        enabled: it.enabledRoll < 8,
        severity: it.severity,
        ...clean,
      })
    }),
  )

type StepSpec = {
  gapKind: "small" | "medium" | "back" | "late"
  gap: number
  kind: "detection" | "machine" | "tick"
  device: string
  sound: string
  machineId: string
  running: boolean
  conf: number
}

const stepSpecArb: fc.Arbitrary<StepSpec> = fc.record({
  gapKind: fc.oneof(
    { weight: 5, arbitrary: fc.constant("small" as const) },
    { weight: 3, arbitrary: fc.constant("medium" as const) },
    { weight: 2, arbitrary: fc.constant("back" as const) },
    { weight: 1, arbitrary: fc.constant("late" as const) },
  ),
  gap: fc.integer({ min: 1, max: 120_000 }),
  kind: fc.oneof(
    { weight: 6, arbitrary: fc.constant("detection" as const) },
    { weight: 3, arbitrary: fc.constant("machine" as const) },
    { weight: 1, arbitrary: fc.constant("tick" as const) },
  ),
  device: fc.constantFrom(...DEVICES),
  sound: fc.oneof(
    { weight: 8, arbitrary: soundIdArb },
    { weight: 1, arbitrary: fc.constantFrom("constructor", "toString") },
  ),
  machineId: machineIdArb,
  running: fc.boolean(),
  conf: fc.integer({ min: 0, max: 100 }),
})

function toInputs(specs: StepSpec[]): Input[] {
  let maxTs = START_TS
  const out: Input[] = []
  for (const s of specs) {
    let ts: number
    if (s.gapKind === "small") ts = maxTs + 1 + ((s.gap - 1) % 5000)
    else if (s.gapKind === "medium") ts = maxTs + s.gap
    else if (s.gapKind === "back") ts = maxTs - 1 - ((s.gap - 1) % 5000)
    else ts = maxTs - 10_001 - (s.gap % 50_000)
    maxTs = Math.max(maxTs, ts)
    if (s.kind === "detection") {
      out.push({
        t: "detection",
        d: { soundId: s.sound, deviceId: s.device, confidence: s.conf / 100, ts },
      })
    } else if (s.kind === "machine") {
      out.push({
        t: "machine",
        machineId: s.machineId,
        state: s.running ? "RUNNING" : "IDLE",
        ts,
        deviceId: s.device,
      })
    } else {
      out.push({ t: "tick", ts })
    }
  }
  return out
}

const engineNonEmpty = (e: EngineState): boolean =>
  Object.values(e.soundCounts).some((s) => s.currentCount > 0) ||
  Object.values(e.machineRuns).some((m) => m.isRunning)

// ── unit tests ───────────────────────────────────────────────────────────────

describe("failover: home runtime state (unit)", () => {
  it("sound_count survives save/restore with two-device fusion", () => {
    const rule = RuleSchema.parse({
      id: "r-1",
      name: "whistles",
      enabled: true,
      severity: "warning",
      kind: "sound_count",
      soundId: "snd-a",
      count: 3,
    })
    const rules = [rule]
    const whistle = (ts: number): Input[] => [
      { t: "detection", d: { soundId: "snd-a", deviceId: "kitchen", confidence: 0.9, ts } },
      { t: "detection", d: { soundId: "snd-a", deviceId: "hall", confidence: 0.6, ts: ts + 500 } },
    ]
    const first = runAll(freshHome(), [...whistle(START_TS), ...whistle(START_TS + 10_000)], rules)
    expect(first.events).toHaveLength(2)
    expect(first.alerts).toHaveLength(0)
    expect(first.home.engine.soundCounts["r-1"].currentCount).toBe(2)

    const restored = roundTrip(first.home)
    expect(restored).toEqual(first.home)
    expect(restored.engine.soundCounts["r-1"].currentCount).toBe(2)

    const third = runAll(restored, whistle(START_TS + 20_000), rules)
    expect(third.events).toHaveLength(1)
    expect(third.alerts).toHaveLength(1)
    expect(third.alerts[0].ruleId).toBe("r-1")
    expect(third.home.engine.soundCounts["r-1"].currentCount).toBe(0)
  })

  it("running_too_long fires once and the firedThisRun flag survives restore", () => {
    const rule = RuleSchema.parse({
      id: "r-1",
      name: "pump",
      enabled: true,
      severity: "critical",
      kind: "running_too_long",
      machineId: "mac-a",
      maxMinutes: 2,
    })
    const rules = [rule]
    const started = runAll(
      freshHome(),
      [{ t: "machine", machineId: "mac-a", state: "RUNNING", ts: START_TS, deviceId: "washer" }],
      rules,
    )
    const restored1 = roundTrip(started.home)
    const t1 = runAll(restored1, [{ t: "tick", ts: START_TS + 3 * 60_000 }], rules)
    expect(t1.alerts).toHaveLength(1)

    const restored2 = roundTrip(t1.home)
    expect(restored2.engine.firedThisRun["r-1"]).toBe(START_TS)
    const t2 = runAll(restored2, [{ t: "tick", ts: START_TS + 3 * 60_000 + 15_000 }], rules)
    expect(t2.alerts).toHaveLength(0)
  })
})

// ── property test ────────────────────────────────────────────────────────────

describe("failover: home runtime state (property)", () => {
  it("Feature: 07-multi-betaal, Property 19: Home runtime state round-trip (failover) — Validates: Requirements 1.12, 1.19", () => {
    Object.assign(stats, newStats())

    fc.assert(
      fc.property(
        rulesFromSpecsArb,
        fc.array(stepSpecArb, { minLength: 4, maxLength: 40 }),
        fc.oneof(
          { weight: 3, arbitrary: fc.integer({ min: 0, max: 12 }) },
          { weight: 1, arbitrary: fc.integer({ min: 0, max: 40 }) },
        ),
        (rules, specs, cutRaw) => {
          stats.runs += 1
          const inputs = toInputs(specs)
          const k = Math.min(cutRaw, inputs.length)

          // (a) round trip after every step
          let home = freshHome()
          let alertsBefore = 0
          for (const i of inputs.slice(0, k)) {
            const r = brainStep(home, i, rules)
            home = r.home
            alertsBefore += r.alerts.length
            expect(roundTrip(home)).toEqual(home)
          }
          if (alertsBefore > 0) stats.runsWithAlertsBeforeCut += 1

          // (b) restore at the cut point and continue
          const rest = inputs.slice(k)
          const before = structuredClone(home)
          const restored = roundTrip(home)
          if (engineNonEmpty(restored.engine)) stats.runsNonEmptyRestore += 1
          const restoredBefore = structuredClone(restored)

          const fromOriginal = runAll(home, rest, rules)
          const fromRestored = runAll(restored, rest, rules)
          if (fromOriginal.alerts.length > 0) stats.runsWithAlertsAfterCut += 1

          expect(fromRestored.alerts).toEqual(fromOriginal.alerts)
          expect(fromRestored.events).toEqual(fromOriginal.events)
          expect(fromRestored.home).toEqual(fromOriginal.home)
          expect(roundTrip(fromOriginal.home)).toEqual(fromOriginal.home)

          // (c) no mutation, and restored can be reused
          expect(home).toEqual(before)
          expect(restored).toEqual(restoredBefore)
          const again = runAll(restored, rest, rules)
          expect(again.alerts).toEqual(fromRestored.alerts)
          expect(again.events).toEqual(fromRestored.events)
          expect(again.home).toEqual(fromRestored.home)
        },
      ),
      { numRuns: 400 },
    )

    // coverage guards
    if (process.env.FAILOVER_DEBUG) {
      const ratios = {
        afterCut: stats.runsWithAlertsAfterCut / stats.runs,
        nonEmptyRestore: stats.runsNonEmptyRestore / stats.runs,
      }
      process.stderr.write(`failover coverage ${JSON.stringify({ ...stats, ...ratios })}\n`)
    }
    expect(stats.runsWithAlertsAfterCut / stats.runs).toBeGreaterThanOrEqual(0.3)
    expect(stats.runsNonEmptyRestore / stats.runs).toBeGreaterThanOrEqual(0.3)
    expect(stats.joins).toBeGreaterThan(0)
    expect(stats.clamped).toBeGreaterThan(0)
    expect(stats.stale).toBeGreaterThan(0)
  })
})
