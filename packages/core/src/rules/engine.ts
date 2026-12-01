import type {
  Rule,
  DetectorEvent,
  Alert,
  SoundHeardRule,
  SoundCountRule,
  RunningTooLongRule,
  StoppedEarlyRule,
  CycleDoneRule,
} from "./schema"

// ── State shapes ──────────────────────────────────────────────────────────────

export interface SoundCountState {
  currentCount: number
  lastEventTs: number | null
}

export interface MachineRunState {
  isRunning: boolean
  runStartTs: number | null
  // No alreadyFiredTooLong — moved to EngineState.firedThisRun (keyed by ruleId)
}

export interface EngineState {
  lastTs: number
  soundCounts: Record<string, SoundCountState>  // keyed by ruleId
  machineRuns: Record<string, MachineRunState>  // keyed by machineId
  firedThisRun: Record<string, boolean>         // keyed by ruleId — running_too_long once-per-run
}

// ── Initial state ─────────────────────────────────────────────────────────────

export function initialEngineState(): EngineState {
  return { lastTs: 0, soundCounts: {}, machineRuns: {}, firedThisRun: {} }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function defaultMachineRunState(): MachineRunState {
  return { isRunning: false, runStartTs: null }
}

function defaultSoundCountState(): SoundCountState {
  return { currentCount: 0, lastEventTs: null }
}

function roundDurationMinutes(durationMs: number): number {
  return Math.round((durationMs / 60_000) * 10) / 10
}

// ── step ──────────────────────────────────────────────────────────────────────

export function step(
  state: EngineState,
  input: DetectorEvent,
  rules: Rule[],
): { state: EngineState; alerts: Alert[] } {
  // 1. Out-of-order guard — strictly less than; same-ts events ARE processed (E3 fix)
  if (input.ts < state.lastTs) {
    return { state, alerts: [] }
  }

  // 2. Update lastTs (work on mutable copies of each slice)
  let soundCounts = { ...state.soundCounts }
  let machineRuns = { ...state.machineRuns }
  let firedThisRun = { ...state.firedThisRun }
  const lastTs = input.ts

  const alerts: Alert[] = []
  const enabledRules = rules.filter((r) => r.enabled)

  // ── machine_state event ───────────────────────────────────────────────────
  if (input.kind === "machine_state") {
    const machineId = input.machineId
    const prevRun: MachineRunState = machineRuns[machineId] ?? defaultMachineRunState()

    if (input.state === "RUNNING") {
      // E2 fix: ignore duplicate RUNNING (keep original start)
      if (prevRun.isRunning) {
        // Already running — skip
      } else {
        machineRuns = { ...machineRuns, [machineId]: { isRunning: true, runStartTs: input.ts } }

        // E1 fix: clear firedThisRun for all running_too_long rules on this machine
        const updatedFired = { ...firedThisRun }
        for (const rule of enabledRules) {
          if (rule.kind === "running_too_long" && rule.machineId === machineId) {
            updatedFired[rule.id] = false
          }
        }
        firedThisRun = updatedFired
      }
    } else {
      // IDLE
      // E2 fix: ignore spurious IDLE when not running
      if (!prevRun.isRunning || prevRun.runStartTs === null) {
        // Not running — ignore
      } else {
        const durationMs = input.ts - prevRun.runStartTs

        // E5 fix: check running_too_long BEFORE clearing the run
        for (const rule of enabledRules) {
          if (rule.kind !== "running_too_long" || rule.machineId !== machineId) continue
          if (durationMs > rule.maxMinutes * 60_000 && !firedThisRun[rule.id]) {
            alerts.push({
              ruleId: rule.id,
              kind: "running_too_long",
              severity: rule.severity,
              ts: input.ts,
              data: {
                durationMinutes: roundDurationMinutes(durationMs),
                maxMinutes: rule.maxMinutes,
              },
            })
            firedThisRun = { ...firedThisRun, [rule.id]: true }
          }
        }

        // Check stopped_early
        for (const rule of enabledRules) {
          if (rule.kind !== "stopped_early" || rule.machineId !== machineId) continue
          const threshold = rule.expectedMinutes * (1 - rule.tolerancePercent / 100) * 60_000
          if (durationMs < threshold) {
            alerts.push({
              ruleId: rule.id,
              kind: "stopped_early",
              severity: rule.severity,
              ts: input.ts,
              data: {
                // E4 fix: round to 1 decimal
                durationMinutes: roundDurationMinutes(durationMs),
                expectedMinutes: rule.expectedMinutes,
              },
            })
          }
        }

        // Check cycle_done
        for (const rule of enabledRules) {
          if (rule.kind !== "cycle_done" || rule.machineId !== machineId) continue
          if (durationMs >= rule.minRunMinutes * 60_000) {
            alerts.push({
              ruleId: rule.id,
              kind: "cycle_done",
              severity: rule.severity,
              ts: input.ts,
              data: {
                // E4 fix: round to 1 decimal
                durationMinutes: roundDurationMinutes(durationMs),
              },
            })
          }
        }

        // Clear the run
        machineRuns = { ...machineRuns, [machineId]: { isRunning: false, runStartTs: null } }
      }
    }
  }

  // ── sound event ───────────────────────────────────────────────────────────
  if (input.kind === "sound") {
    for (const rule of enabledRules) {
      // sound_heard
      if (rule.kind === "sound_heard" && rule.soundId === input.soundId) {
        alerts.push({
          ruleId: rule.id,
          kind: "sound_heard",
          severity: rule.severity,
          ts: input.ts,
          data: {},
        })
      }

      // sound_count
      if (rule.kind === "sound_count" && rule.soundId === input.soundId) {
        const sc: SoundCountState = soundCounts[rule.id] ?? defaultSoundCountState()

        let currentCount = sc.currentCount
        const lastEventTs = sc.lastEventTs

        // Session reset check
        if (lastEventTs !== null && input.ts - lastEventTs > rule.resetAfterMinutes * 60_000) {
          currentCount = 0
        }

        currentCount += 1

        if (currentCount >= rule.count) {
          alerts.push({
            ruleId: rule.id,
            kind: "sound_count",
            severity: rule.severity,
            ts: input.ts,
            data: { count: rule.count },
          })
          currentCount = 0
        }

        soundCounts = { ...soundCounts, [rule.id]: { currentCount, lastEventTs: input.ts } }
      }
    }
  }

  // ── tick event ────────────────────────────────────────────────────────────
  if (input.kind === "tick") {
    // sound_count session expiry (no alerts — just reset count)
    for (const rule of enabledRules) {
      if (rule.kind !== "sound_count") continue
      const sc: SoundCountState = soundCounts[rule.id] ?? defaultSoundCountState()
      if (
        sc.lastEventTs !== null &&
        input.ts - sc.lastEventTs > rule.resetAfterMinutes * 60_000
      ) {
        soundCounts = {
          ...soundCounts,
          [rule.id]: { currentCount: 0, lastEventTs: sc.lastEventTs },
        }
      }
    }

    // running_too_long for all running machines
    for (const rule of enabledRules) {
      if (rule.kind !== "running_too_long") continue
      const run: MachineRunState = machineRuns[rule.machineId] ?? defaultMachineRunState()
      if (!run.isRunning || run.runStartTs === null) continue

      const durationMs = input.ts - run.runStartTs
      // E1 fix: check firedThisRun[rule.id] (not per-machine flag)
      if (durationMs > rule.maxMinutes * 60_000 && !firedThisRun[rule.id]) {
        alerts.push({
          ruleId: rule.id,
          kind: "running_too_long",
          severity: rule.severity,
          ts: input.ts,
          data: {
            // E4 fix: round to 1 decimal
            durationMinutes: roundDurationMinutes(durationMs),
            maxMinutes: rule.maxMinutes,
          },
        })
        firedThisRun = { ...firedThisRun, [rule.id]: true }
      }
    }
  }

  return {
    state: { lastTs, soundCounts, machineRuns, firedThisRun },
    alerts,
  }
}

// ── Rule type guards (used in tests) ─────────────────────────────────────────
export type {
  SoundHeardRule,
  SoundCountRule,
  RunningTooLongRule,
  StoppedEarlyRule,
  CycleDoneRule,
}
