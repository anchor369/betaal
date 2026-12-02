import { describe, it, expect } from "vitest"
import * as core from "../index"
import * as home from "./index"

const EXPECTED_RUNTIME_EXPORTS = [
  "FUSE_WINDOW_MS",
  "FUSE_PRUNE_MS",
  "initialFusionState",
  "fuse",
  "BRAIN_ONLINE_MS",
  "electBrain",
  "alertId",
  "machineTriggerKey",
  "SPEAK_MIN_GAP_MS",
  "initialAlertQueue",
  "urgencyRank",
  "compareCards",
  "enqueueAlert",
  "acknowledgeCard",
  "acknowledgeAll",
  "topCard",
  "moreCount",
  "MAX_LAG_MS",
  "toEngineInput",
]

describe("home exports on the package index", () => {
  it("exposes the task symbols as functions", () => {
    for (const name of [
      "compareCards",
      "fuse",
      "electBrain",
      "alertId",
      "enqueueAlert",
      "toEngineInput",
    ] as const) {
      expect(typeof core[name]).toBe("function")
    }
  })

  it("re-exports every home runtime export with the same reference", () => {
    for (const key of Object.keys(home) as (keyof typeof home)[]) {
      expect(core[key]).toBe(home[key])
    }
  })

  it("has exactly the expected runtime export names", () => {
    expect(Object.keys(home).sort()).toEqual([...EXPECTED_RUNTIME_EXPORTS].sort())
  })

  it("has the right constant values", () => {
    expect(core.FUSE_WINDOW_MS).toBe(4000)
    expect(core.FUSE_PRUNE_MS).toBe(8000)
    expect(core.BRAIN_ONLINE_MS).toBe(45000)
    expect(core.SPEAK_MIN_GAP_MS).toBe(30000)
    expect(core.MAX_LAG_MS).toBe(10000)
  })

  it("keeps existing exports after the new line", () => {
    expect(typeof core.step).toBe("function")
    expect(typeof core.initialEngineState).toBe("function")
    expect(typeof core.cosine).toBe("function")
    expect(core.RuleSchema).toBeDefined()
    expect(typeof core.describeRule).toBe("function")
    expect(typeof core.alertMessage).toBe("function")
    expect(typeof core.makePrototype).toBe("function")
  })

  it("works end to end through the package index (types and values)", () => {
    const d: core.Detection = { soundId: "cooker", deviceId: "a", confidence: 0.9, ts: 1000 }
    const fs: core.FusionState = core.initialFusionState()
    const res = core.fuse(fs, d)
    const cluster: core.Cluster = res.cluster
    const ev: core.LogicalEvent | null = res.event
    expect(ev).not.toBeNull()
    expect(cluster.soundId).toBe("cooker")

    const devices: core.BrainCandidate[] = [
      { id: "a", kind: "sensor", lastSeen: 1000, createdAt: 1 },
    ]
    expect(core.electBrain(devices, 2000)).toBe("a")

    const id = core.alertId("rule-1", core.machineTriggerKey("m", 1000))
    const incoming: core.IncomingAlert = {
      id,
      ruleId: "rule-1",
      severity: "warning",
      message: "Cooker whistle",
      createdAt: 1000,
    }
    const q: core.AlertQueueState = core.initialAlertQueue()
    const out = core.enqueueAlert(q, incoming, 1000)
    const card: core.QueueCard | null = core.topCard(out.state)
    expect(card?.id).toBe(id)
    expect(out.speak).toBe(true)

    const input = core.toEngineInput({ ts: 900, label: "cooker" }, 1000)
    expect(input).toEqual({ ts: 1000, label: "cooker" })
  })
})
