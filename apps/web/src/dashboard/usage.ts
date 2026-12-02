import { estimateCost, runsFromEvents, runtimePerDay, type MachineStateEvent } from '@betaal/core';
import type { FullEventRow } from '../lib/data';

export interface MachineUsage {
  state: 'RUNNING' | 'IDLE';
  /** When the current state began (ms), if known. */
  since: number | null;
  runsToday: number;
  minutesToday: number;
  minutesMonth: number;
}

function localDay(ms: number, tz: number): string {
  return new Date(ms + tz * 60_000).toISOString().slice(0, 10);
}

/**
 * Usage of one machine from its RUNNING/IDLE events (oldest first), using the
 * spec 02 stats helpers. A run still going counts up to `now`.
 */
export function machineUsage(events: FullEventRow[], machineId: string, now: number, tzOffsetMinutes: number): MachineUsage {
  const mine: MachineStateEvent[] = events
    .filter((e) => e.type === 'machine' && e.ref_id === machineId && (e.state === 'RUNNING' || e.state === 'IDLE'))
    .map((e) => ({ kind: 'machine_state', machineId, state: e.state as 'RUNNING' | 'IDLE', ts: Date.parse(e.ts), deviceId: e.device_id ?? 'unknown' }));

  // Same rules as the engine: a repeated RUNNING or a stray IDLE is ignored.
  let openStart: number | null = null;
  let lastChange: number | null = null;
  for (const e of [...mine].sort((a, b) => a.ts - b.ts)) {
    if (e.state === 'RUNNING' && openStart === null) {
      openStart = e.ts;
      lastChange = e.ts;
    } else if (e.state === 'IDLE' && openStart !== null) {
      openStart = null;
      lastChange = e.ts;
    }
  }

  const runs = runsFromEvents(mine);
  if (openStart !== null && now > openStart) {
    runs.push({ machineId, startTs: openStart, endTs: now, minutes: Math.round(((now - openStart) / 60_000) * 10) / 10 });
  }
  const perDay = runtimePerDay(runs, tzOffsetMinutes);
  const today = localDay(now, tzOffsetMinutes);
  const month = today.slice(0, 7);
  let minutesMonth = 0;
  for (const [day, byMachine] of Object.entries(perDay)) {
    if (day.startsWith(month)) minutesMonth += byMachine[machineId] ?? 0;
  }
  const runsToday = runs.filter((r) => localDay(r.endTs, tzOffsetMinutes) === today || localDay(r.startTs, tzOffsetMinutes) === today).length;

  return {
    state: openStart !== null ? 'RUNNING' : 'IDLE',
    since: lastChange,
    runsToday,
    minutesToday: Math.round((perDay[today]?.[machineId] ?? 0) * 10) / 10,
    minutesMonth: Math.round(minutesMonth * 10) / 10,
  };
}

export function costOf(minutes: number, watts: number | null, tariff: number): { rupees: number; kwh: number } | null {
  if (!watts || watts <= 0) return null;
  return { rupees: estimateCost(minutes, watts, tariff), kwh: Math.round(((watts * minutes) / 60_000) * 100) / 100 };
}

/** Common Indian appliances (spec 05). */
export const WATT_PRESETS = [
  { key: 'preset_washer', watts: 500 },
  { key: 'preset_mixer', watts: 750 },
  { key: 'preset_pump', watts: 750 },
  { key: 'preset_grinder', watts: 150 },
] as const;
