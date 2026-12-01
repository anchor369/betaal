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
  alreadyFiredTooLong: boolean
}

export interface EngineState {
  lastTs: number
  soundCounts: Record<string, SoundCountState>
  machineRuns: Record<string, MachineRunState>
}

// ── Initial state ─────────────────────────────────────────────────────────────

export function initialEngineState(): EngineState {
  return { lastTs: 0, soundCounts: {}, machineRuns: {} }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function defaultMachineRunState(): MachineRunState {
  return { isRunning: false, runStartTs: null, alreadyFiredTooLong: false }
}

function defaultSoundCountState(): SoundCountState {
  return { currentCount: 0, lastEventTs: null }
}

// ── step ──────────────────────────────────────────────────────────────────────

export function step(
  state: EngineState,
  input: DetectorEvent,
  rules: Rule[],
): { state: EngineState; alerts: Alert[] } {
  // 1. Out-of-order guard
  if (input.ts <= state.lastTs) {
    return { state, alerts: [] }
  }

  // 2. Update lastTs (work on a copy)
  let nextState: EngineState = {
    lastTs: input.ts,
    soundCounts: { ...state.soundCounts },
    machineRuns: { ...state.machineRuns },
  }

  const alerts: Alert[] = []
  const enabledRules = rules.filter((r) => r.enabled)

  // ── machine_state event ───────────────────────────────────────────────────
  if (input.kind === "machine_state") {
    const machineId = input.machineId

    // For IDLE: read runStartTs BEFORE updating machine state
    const prevRun: MachineRunState =
      nextState.machineRuns[machineId] ?? defaultMachineRunState()

    if (input.state === "RUNNING") {
      // 3a. Update machine run tracking for RUNNING
      nextState = {
        ...nextState,
        machineRuns: {
          ...nextState.machineRuns,
          [machineId]: { isRunning: true, runStartTs: input.ts, alreadyFiredTooLong: false },
        },
      }

      // 5a. running_too_long (duration=0 here, never fires per schema min=1)
      for (const rule of enabledRules) {
        if (rule.kind !== "running_too_long" || rule.machineId !== machineId) continue
        const run = nextState.machineRuns[machineId]!
        const durationMs = input.ts - run.runStartTs!
        if (durationMs > rule.maxMinutes * 60_000 && !run.alreadyFiredTooLong) {
          alerts.push({
            ruleId: rule.id,
            kind: "running_too_long",
            severity: rule.severity,
            ts: input.ts,
            data: { durationMinutes: durationMs / 60_000, maxMinutes: rule.maxMinutes },
          })
          nextState = {
            ...nextState,
            machineRuns: {
              ...nextState.machineRuns,
              [machineId]: { ...nextState.machineRuns[machineId]!, alreadyFiredTooLong: true },
            },
          }
        }
      }
    } else {
      // IDLE: fire stopped_early / cycle_done using OLD runStartTs, then update
      if (prevRun.isRunning && prevRun.runStartTs !== null) {
        const durationMs = input.ts - prevRun.runStartTs

        for (const rule of enabledRules) {
          if (rule.kind === "stopped_early" && rule.machineId === machineId) {
            const threshold = rule.expectedMinutes * (1 - rule.tolerancePercent / 100) * 60_000
            if (durationMs < threshold) {
              alerts.push({
                ruleId: rule.id,
                kind: "stopped_early",
                severity: rule.severity,
                ts: input.ts,
                data: { durationMinutes: durationMs / 60_000, expectedMinutes: rule.expectedMinutes },
              })
            }
          }

          if (rule.kind === "cycle_done" && rule.machineId === machineId) {
            if (durationMs >= rule.minRunMinutes * 60_000) {
              alerts.push({
                ruleId: rule.id,
                kind: "cycle_done",
                severity: rule.severity,
                ts: input.ts,
                data: { durationMinutes: durationMs / 60_000 },
              })
            }
          }
        }
      }

      // 3b. Update machine run tracking for IDLE
      nextState = {
        ...nextState,
        machineRuns: {
          ...nextState.machineRuns,
          [machineId]: { isRunning: false, runStartTs: null, alreadyFiredTooLong: false },
        },
      }
    }
  }

  // ── sound event ───────────────────────────────────────────────────────────
  if (input.kind === "sound") {
    for (const rule of enabledRules) {
      // 4a. sound_heard
      if (rule.kind === "sound_heard" && rule.soundId === input.soundId) {
        alerts.push({
          ruleId: rule.id,
          kind: "sound_heard",
          severity: rule.severity,
          ts: input.ts,
          data: {},
        })
      }

      // 4b. sound_count
      if (rule.kind === "sound_count" && rule.soundId === input.soundId) {
        const sc: SoundCountState =
          nextState.soundCounts[rule.id] ?? defaultSoundCountState()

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

        nextState = {
          ...nextState,
          soundCounts: {
            ...nextState.soundCounts,
            [rule.id]: { currentCount, lastEventTs: input.ts },
          },
        }
      }
    }
  }

  // ── tick event ────────────────────────────────────────────────────────────
  if (input.kind === "tick") {
    // sound_count session expiry (no alerts)
    for (const rule of enabledRules) {
      if (rule.kind === "sound_count") {
        const sc: SoundCountState =
          nextState.soundCounts[rule.id] ?? defaultSoundCountState()
        if (
          sc.lastEventTs !== null &&
          input.ts - sc.lastEventTs > rule.resetAfterMinutes * 60_000
        ) {
          nextState = {
            ...nextState,
            soundCounts: {
              ...nextState.soundCounts,
              [rule.id]: { currentCount: 0, lastEventTs: sc.lastEventTs },
            },
          }
        }
      }
    }

    // running_too_long for all running machines
    for (const rule of enabledRules) {
      if (rule.kind !== "running_too_long") continue
      const run: MachineRunState =
        nextState.machineRuns[rule.machineId] ?? defaultMachineRunState()
      if (!run.isRunning || run.runStartTs === null) continue

      const durationMs = input.ts - run.runStartTs
      if (durationMs > rule.maxMinutes * 60_000 && !run.alreadyFiredTooLong) {
        alerts.push({
          ruleId: rule.id,
          kind: "running_too_long",
          severity: rule.severity,
          ts: input.ts,
          data: { durationMinutes: durationMs / 60_000, maxMinutes: rule.maxMinutes },
        })
        nextState = {
          ...nextState,
          machineRuns: {
            ...nextState.machineRuns,
            [rule.machineId]: { ...run, alreadyFiredTooLong: true },
          },
        }
      }
    }
  }

  return { state: nextState, alerts }
}

// ── Rule type guards (used in tests) ─────────────────────────────────────────
export type {
  SoundHeardRule,
  SoundCountRule,
  RunningTooLongRule,
  StoppedEarlyRule,
  CycleDoneRule,
}
