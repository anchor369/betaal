import type { SoundEvent, MachineStateEvent } from "./schema"

function pad2(n: number): string {
  return String(n).padStart(2, "0")
}

function localDayStr(ts: number, tzOffsetMinutes: number): string {
  const localTs = ts + tzOffsetMinutes * 60_000
  const d = new Date(localTs)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

function nextLocalMidnightUtc(dayStr: string, tzOffsetMinutes: number): number {
  const parts = dayStr.split("-")
  const y = Number(parts[0])
  const m = Number(parts[1]) - 1
  const d = Number(parts[2])
  return Date.UTC(y, m, d + 1) - tzOffsetMinutes * 60_000
}

// ── dailyCounts ───────────────────────────────────────────────────────────────

export function dailyCounts(
  events: SoundEvent[],
  tzOffsetMinutes: number,
): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {}
  for (const event of events) {
    const day = localDayStr(event.ts, tzOffsetMinutes)
    result[day] ??= {}
    result[day][event.soundId] = (result[day][event.soundId] ?? 0) + 1
  }
  return result
}

// ── MachineRun + runsFromEvents ───────────────────────────────────────────────

export interface MachineRun {
  machineId: string
  startTs: number
  endTs: number
  minutes: number
}

export function runsFromEvents(events: MachineStateEvent[]): MachineRun[] {
  const sorted = [...events].sort((a, b) => a.ts - b.ts)
  const activeRuns: Record<string, number> = {}
  const result: MachineRun[] = []

  for (const event of sorted) {
    if (event.state === "RUNNING") {
      if (event.machineId in activeRuns) continue // already running, ignore duplicate
      activeRuns[event.machineId] = event.ts
    } else {
      if (!(event.machineId in activeRuns)) continue // not running, ignore spurious IDLE
      const startTs = activeRuns[event.machineId]!
      const durationMs = event.ts - startTs
      result.push({
        machineId: event.machineId,
        startTs,
        endTs: event.ts,
        minutes: Math.round((durationMs / 60_000) * 10) / 10,
      })
      delete activeRuns[event.machineId]
    }
  }

  // Open runs (no IDLE) are silently dropped.
  return result.sort((a, b) => a.startTs - b.startTs)
}

// ── runtimePerDay ─────────────────────────────────────────────────────────────

export function runtimePerDay(
  runs: MachineRun[],
  tzOffsetMinutes: number,
): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {}

  for (const run of runs) {
    let cursor = run.startTs
    while (cursor < run.endTs) {
      const day = localDayStr(cursor, tzOffsetMinutes)
      const segEnd = Math.min(run.endTs, nextLocalMidnightUtc(day, tzOffsetMinutes))
      const segMinutes = Math.round(((segEnd - cursor) / 60_000) * 10) / 10
      result[day] ??= {}
      result[day][run.machineId] = Math.round(
        ((result[day][run.machineId] ?? 0) + segMinutes) * 10,
      ) / 10
      cursor = segEnd
    }
  }

  return result
}

// ── estimateCost ──────────────────────────────────────────────────────────────

export function estimateCost(
  runtimeMinutes: number,
  ratedWatts: number,
  tariffPerKwh: number,
): number {
  if (
    !isFinite(runtimeMinutes) ||
    !isFinite(ratedWatts) ||
    !isFinite(tariffPerKwh)
  )
    return 0
  if (runtimeMinutes < 0 || ratedWatts < 0 || tariffPerKwh < 0) return 0
  const kWh = (ratedWatts * runtimeMinutes) / (1000 * 60)
  return Math.round(kWh * tariffPerKwh * 100) / 100
}
