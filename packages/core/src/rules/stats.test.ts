import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import type { SoundEvent, MachineStateEvent } from "./schema"
import {
  dailyCounts,
  runsFromEvents,
  runtimePerDay,
  estimateCost,
  type MachineRun,
} from "./stats"

// ── Helpers ───────────────────────────────────────────────────────────────────

function sound(soundId: string, ts: number, deviceId = "d1"): SoundEvent {
  return { kind: "sound", soundId, confidence: 1, ts, deviceId }
}

function machineEvent(
  machineId: string,
  state: "RUNNING" | "IDLE",
  ts: number,
  deviceId = "d1",
): MachineStateEvent {
  return { kind: "machine_state", machineId, state, ts, deviceId }
}

// IST is UTC+5:30 → 330 minutes
const IST = 330

// ── dailyCounts ───────────────────────────────────────────────────────────────

describe("dailyCounts", () => {
  it("empty events returns empty object", () => {
    expect(dailyCounts([], IST)).toEqual({})
  })

  it("counts sound events by local day and soundId", () => {
    // ts=0 → local IST time is 1970-01-01T05:30 → day "1970-01-01"
    const result = dailyCounts([sound("whistle", 0)], IST)
    expect(result["1970-01-01"]).toEqual({ whistle: 1 })
  })

  it("event just before local midnight stays on the same day", () => {
    // Local midnight in IST for 1970-01-02 = UTC 1970-01-01T18:30 = 18.5*3600*1000
    const localMidnight = 24 * 3600 * 1000 - IST * 60_000 // UTC ms of IST midnight 1970-01-02
    const justBefore = localMidnight - 1
    const result = dailyCounts([sound("w", justBefore)], IST)
    expect(result["1970-01-01"]).toBeDefined()
    expect(result["1970-01-02"]).toBeUndefined()
  })

  it("event exactly at local midnight falls on the next day", () => {
    const localMidnight = 24 * 3600 * 1000 - IST * 60_000
    const result = dailyCounts([sound("w", localMidnight)], IST)
    expect(result["1970-01-02"]).toBeDefined()
    expect(result["1970-01-01"]).toBeUndefined()
  })

  it("multiple sounds on same day accumulate correctly", () => {
    const ts = 1_000_000
    const result = dailyCounts(
      [sound("whistle", ts), sound("whistle", ts + 1000), sound("bell", ts + 2000)],
      IST,
    )
    const day = Object.keys(result)[0]!
    expect(result[day]!["whistle"]).toBe(2)
    expect(result[day]!["bell"]).toBe(1)
  })

  it("events on different local days are split correctly", () => {
    // UTC offset for IST midnight boundary between 1970-01-01 and 1970-01-02
    const midnightUtc = 24 * 3600 * 1000 - IST * 60_000
    const beforeMidnight = midnightUtc - 1000
    const afterMidnight = midnightUtc + 1000
    const result = dailyCounts(
      [sound("w", beforeMidnight), sound("w", afterMidnight)],
      IST,
    )
    expect(result["1970-01-01"]!["w"]).toBe(1)
    expect(result["1970-01-02"]!["w"]).toBe(1)
  })
})

// ── runsFromEvents ────────────────────────────────────────────────────────────

describe("runsFromEvents", () => {
  it("simple RUNNING→IDLE produces one run", () => {
    const events = [
      machineEvent("pump", "RUNNING", 1000),
      machineEvent("pump", "IDLE", 61_000),
    ]
    const runs = runsFromEvents(events)
    expect(runs).toHaveLength(1)
    expect(runs[0]!.machineId).toBe("pump")
    expect(runs[0]!.startTs).toBe(1000)
    expect(runs[0]!.endTs).toBe(61_000)
    expect(runs[0]!.minutes).toBe(1)
  })

  it("open run (no IDLE) is excluded", () => {
    const events = [machineEvent("pump", "RUNNING", 1000)]
    expect(runsFromEvents(events)).toHaveLength(0)
  })

  it("duplicate RUNNING is ignored — original start time kept", () => {
    const events = [
      machineEvent("pump", "RUNNING", 1000),
      machineEvent("pump", "RUNNING", 5000), // duplicate
      machineEvent("pump", "IDLE", 61_000),
    ]
    const runs = runsFromEvents(events)
    expect(runs).toHaveLength(1)
    expect(runs[0]!.startTs).toBe(1000) // original start
  })

  it("IDLE when not running is ignored", () => {
    const events = [
      machineEvent("pump", "IDLE", 1000), // spurious
      machineEvent("pump", "RUNNING", 2000),
      machineEvent("pump", "IDLE", 62_000),
    ]
    const runs = runsFromEvents(events)
    expect(runs).toHaveLength(1)
    expect(runs[0]!.startTs).toBe(2000)
  })

  it("two machines produce independent runs", () => {
    const events = [
      machineEvent("pump", "RUNNING", 1000),
      machineEvent("washer", "RUNNING", 2000),
      machineEvent("pump", "IDLE", 61_000),
      machineEvent("washer", "IDLE", 122_000),
    ]
    const runs = runsFromEvents(events)
    expect(runs).toHaveLength(2)
    const pump = runs.find((r) => r.machineId === "pump")!
    const washer = runs.find((r) => r.machineId === "washer")!
    expect(pump.minutes).toBe(1)
    expect(washer.minutes).toBe(2)
  })

  it("events out of order are sorted before processing", () => {
    // Provide events in reverse order; result should still be one run
    const events = [
      machineEvent("pump", "IDLE", 61_000),
      machineEvent("pump", "RUNNING", 1000),
    ]
    const runs = runsFromEvents(events)
    expect(runs).toHaveLength(1)
    expect(runs[0]!.startTs).toBe(1000)
    expect(runs[0]!.endTs).toBe(61_000)
  })

  it("minutes are rounded to 1 decimal", () => {
    // 90 500ms = 45 s = 0.75 min
    const events = [
      machineEvent("pump", "RUNNING", 0),
      machineEvent("pump", "IDLE", 45_000), // 45 s = 0.8 min rounded
    ]
    const runs = runsFromEvents(events)
    // 45000ms / 60000 = 0.75 → round to 1 decimal = 0.8
    expect(runs[0]!.minutes).toBe(0.8)
  })

  it("does not mutate the input array order", () => {
    const events: MachineStateEvent[] = [
      machineEvent("pump", "IDLE", 61_000),
      machineEvent("pump", "RUNNING", 1000),
    ]
    const original = events.map((e) => e.ts)
    runsFromEvents(events)
    expect(events.map((e) => e.ts)).toEqual(original)
  })
})

// ── runtimePerDay ─────────────────────────────────────────────────────────────

describe("runtimePerDay", () => {
  it("empty runs returns empty object", () => {
    expect(runtimePerDay([], IST)).toEqual({})
  })

  it("run entirely within one day", () => {
    // Start at UTC 2024-01-01T00:00:00 = 1704067200000
    // With IST+330, local time is 2024-01-01T05:30 — well within the same day
    const start = 1_704_067_200_000
    const end = start + 60 * 60_000 // 60 minutes later
    const run: MachineRun = { machineId: "pump", startTs: start, endTs: end, minutes: 60 }
    const result = runtimePerDay([run], IST)
    const days = Object.keys(result)
    expect(days).toHaveLength(1)
    expect(result[days[0]!]!["pump"]).toBe(60)
  })

  it("run crossing local midnight is split between two days", () => {
    // IST midnight between 2024-01-01 and 2024-01-02:
    // Local midnight = 2024-01-02T00:00 IST = 2024-01-01T18:30 UTC
    const istMidnightUtc = Date.UTC(2024, 0, 1, 18, 30, 0) // 2024-01-01T18:30:00Z
    const start = istMidnightUtc - 30 * 60_000 // 30 min before midnight
    const end = istMidnightUtc + 30 * 60_000   // 30 min after midnight
    const run: MachineRun = { machineId: "pump", startTs: start, endTs: end, minutes: 60 }
    const result = runtimePerDay([run], IST)
    expect(result["2024-01-01"]!["pump"]).toBe(30)
    expect(result["2024-01-02"]!["pump"]).toBe(30)
  })

  it("split minutes sum to run total (within rounding tolerance)", () => {
    const istMidnightUtc = Date.UTC(2024, 0, 1, 18, 30, 0)
    const start = istMidnightUtc - 45 * 60_000
    const end = istMidnightUtc + 75 * 60_000
    const run: MachineRun = { machineId: "pump", startTs: start, endTs: end, minutes: 120 }
    const result = runtimePerDay([run], IST)
    const total = Object.values(result).reduce((s, day) => s + (day["pump"] ?? 0), 0)
    expect(Math.abs(total - 120)).toBeLessThanOrEqual(0.1)
  })
})

// ── estimateCost ──────────────────────────────────────────────────────────────

describe("estimateCost", () => {
  it("correct calculation: 60 min, 500W, ₹8/kWh = ₹4.00", () => {
    expect(estimateCost(60, 500, 8)).toBe(4.0)
  })

  it("returns 0 for negative runtimeMinutes", () => {
    expect(estimateCost(-1, 500, 8)).toBe(0)
  })

  it("returns 0 for negative ratedWatts", () => {
    expect(estimateCost(60, -500, 8)).toBe(0)
  })

  it("returns 0 for negative tariff", () => {
    expect(estimateCost(60, 500, -8)).toBe(0)
  })

  it("returns 0 for Infinity inputs", () => {
    expect(estimateCost(Infinity, 500, 8)).toBe(0)
    expect(estimateCost(60, Infinity, 8)).toBe(0)
    expect(estimateCost(60, 500, Infinity)).toBe(0)
  })

  it("returns 0 for NaN inputs", () => {
    expect(estimateCost(NaN, 500, 8)).toBe(0)
    expect(estimateCost(60, NaN, 8)).toBe(0)
    expect(estimateCost(60, 500, NaN)).toBe(0)
  })

  it("rounds to 2 decimals", () => {
    // 1 min, 100W, ₹7/kWh = 100/60000 kWh * 7 = 0.011666... → ₹0.01
    const result = estimateCost(1, 100, 7)
    expect(result).toBe(Math.round(result * 100) / 100)
  })

  it("zero inputs return 0", () => {
    expect(estimateCost(0, 500, 8)).toBe(0)
    expect(estimateCost(60, 0, 8)).toBe(0)
    expect(estimateCost(60, 500, 0)).toBe(0)
  })
})

// ── Property tests ────────────────────────────────────────────────────────────

describe("estimateCost properties", () => {
  /**
   * Property A: estimateCost is always ≥ 0 for non-negative finite inputs
   * Validates: Requirements 4.1
   */
  it("Property A: result is always ≥ 0 for non-negative inputs", () => {
    fc.assert(
      fc.property(
        fc.float({ min: Math.fround(0), max: Math.fround(10000), noNaN: true }),
        fc.float({ min: Math.fround(0), max: Math.fround(5000), noNaN: true }),
        fc.float({ min: Math.fround(0), max: Math.fround(20), noNaN: true }),
        (minutes, watts, tariff) => {
          expect(estimateCost(minutes, watts, tariff)).toBeGreaterThanOrEqual(0)
        },
      ),
      { numRuns: 500 },
    )
  })

  /**
   * Property B: estimateCost is linear in minutes (within rounding)
   * Validates: Requirements 4.1
   */
  it("Property B: doubling minutes doubles cost (within ±0.02 rounding)", () => {
    fc.assert(
      fc.property(
        fc.float({ min: Math.fround(0), max: Math.fround(5000), noNaN: true }),
        fc.float({ min: Math.fround(0), max: Math.fround(5000), noNaN: true }),
        fc.float({ min: Math.fround(0), max: Math.fround(20), noNaN: true }),
        (minutes, watts, tariff) => {
          const single = estimateCost(minutes, watts, tariff)
          const doubled = estimateCost(minutes * 2, watts, tariff)
          expect(Math.abs(doubled - 2 * single)).toBeLessThanOrEqual(0.02)
        },
      ),
      { numRuns: 500 },
    )
  })
})

describe("runtimePerDay properties", () => {
  /**
   * Property C: per-day split sums equal run.minutes (within cumulative rounding)
   * Validates: Requirements 4.1
   */
  it("Property C: per-day totals sum to run.minutes within rounding tolerance", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 365 }),
        fc.float({ min: Math.fround(0), max: Math.fround(1439), noNaN: true }),
        (runDays, tzOffset) => {
          const tzOffsetMinutes = Math.floor(tzOffset)
          const startTs = 1_000_000_000
          const endTs = startTs + runDays * 24 * 3600 * 1000
          const run: MachineRun = {
            machineId: "m1",
            startTs,
            endTs,
            minutes: Math.round(((endTs - startTs) / 60_000) * 10) / 10,
          }
          const perDay = runtimePerDay([run], tzOffsetMinutes)
          const totalFromDays = Object.values(perDay).reduce(
            (sum, dayRecord) => sum + (dayRecord["m1"] ?? 0),
            0,
          )
          const tolerance = (runDays + 1) * 0.1
          expect(Math.abs(totalFromDays - run.minutes)).toBeLessThanOrEqual(tolerance)
        },
      ),
      { numRuns: 200 },
    )
  })
})

describe("runsFromEvents properties", () => {
  /**
   * Property D: runs for the same machine never overlap
   * Validates: Requirements 4.1
   */
  it("Property D: no overlapping runs for the same machine", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            state: fc.constantFrom("RUNNING" as const, "IDLE" as const),
            ts: fc.integer({ min: 1, max: 1_000_000 }),
          }),
          { minLength: 0, maxLength: 30 },
        ),
        (rawEvents) => {
          const events: MachineStateEvent[] = rawEvents.map((e) => ({
            kind: "machine_state" as const,
            machineId: "m1",
            state: e.state,
            ts: e.ts,
            deviceId: "d1",
          }))
          const runs = runsFromEvents(events)
          for (let i = 0; i < runs.length - 1; i++) {
            expect(runs[i]!.endTs).toBeLessThanOrEqual(runs[i + 1]!.startTs)
          }
        },
      ),
      { numRuns: 500 },
    )
  })
})
