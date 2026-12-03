import type { FullEventRow } from '../lib/data';

/** Machine runs and time ranges for History, Money and chat answers. All times are ms. */

export interface Run {
  machineId: string;
  start: number;
  end: number;
  open: boolean;
}

/** Pair RUNNING → IDLE events per machine (same rules as the engine: repeats and stray IDLEs are ignored). */
export function runsOf(events: FullEventRow[], now: number): Run[] {
  const open = new Map<string, number>();
  const runs: Run[] = [];
  const sorted = events.filter((e) => e.type === 'machine').sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  for (const e of sorted) {
    const ts = Date.parse(e.ts);
    if (e.state === 'RUNNING' && !open.has(e.ref_id)) open.set(e.ref_id, ts);
    else if (e.state === 'IDLE' && open.has(e.ref_id)) {
      runs.push({ machineId: e.ref_id, start: open.get(e.ref_id)!, end: ts, open: false });
      open.delete(e.ref_id);
    }
  }
  for (const [machineId, start] of open) if (now > start) runs.push({ machineId, start, end: now, open: true });
  return runs;
}

/** Minutes of `runs` (optionally one machine) inside [from, to). */
export function minutesIn(runs: Run[], from: number, to: number, machineId?: string): number {
  let ms = 0;
  for (const r of runs) {
    if (machineId && r.machineId !== machineId) continue;
    const a = Math.max(r.start, from);
    const b = Math.min(r.end, to);
    if (b > a) ms += b - a;
  }
  return ms / 60_000;
}

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function addDays(ms: number, n: number): number {
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

export type Period = 'today' | 'yesterday' | 'week' | 'month';

export function periodRange(p: Period, now: number): { from: number; to: number } {
  const today = startOfDay(now);
  if (p === 'yesterday') return { from: addDays(today, -1), to: today };
  if (p === 'week') return { from: addDays(today, -6), to: now };
  if (p === 'month') {
    const d = new Date(now);
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return { from: d.getTime(), to: now };
  }
  return { from: today, to: now };
}

/** Rupees for `minutes` at `watts` and ₹/kWh. */
export function rupees(minutes: number, watts: number | null | undefined, tariff: number): number {
  if (!watts || watts <= 0) return 0;
  return ((watts / 1000) * (minutes / 60)) * tariff;
}

/** One CSV text for events (History export). */
export function eventsCsv(events: FullEventRow[], names: Record<string, string>, deviceNames: Record<string, string>): string {
  // Quote cells with commas/quotes/newlines, and defuse spreadsheet formulas (a sound named
  // "=HYPERLINK(...)" must not run in Excel/Sheets): prefix = + - @ tab CR with an apostrophe.
  const esc = (raw: string) => {
    const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = ['time,what,item,state,betaal,confidence'];
  for (const e of events) {
    lines.push([new Date(e.ts).toLocaleString(), e.type, names[e.ref_id] ?? e.ref_id, e.state ?? '', e.device_id ? (deviceNames[e.device_id] ?? '') : '', e.confidence?.toFixed(2) ?? ''].map((v) => esc(String(v))).join(','));
  }
  return lines.join('\n');
}

export function downloadText(filename: string, text: string, type = 'text/csv'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/**
 * Two Betaals that both hear the same doorbell write two events. Until spec 07's fusion runs
 * in the home brain, screens show them as one: same sound within `windowMs` = one event,
 * remembering every Betaal that heard it (first one first).
 */
export function fuseSoundEvents<T extends FullEventRow>(events: T[], windowMs = 4_000): (T & { heardBy?: string[] })[] {
  const out: (T & { heardBy?: string[] })[] = [];
  const lastBySound = new Map<string, T & { heardBy?: string[] }>();
  for (const e of [...events].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))) {
    if (e.type !== 'sound') {
      out.push(e);
      continue;
    }
    const prev = lastBySound.get(e.ref_id);
    if (prev && Date.parse(e.ts) - Date.parse(prev.ts) <= windowMs && prev.device_id !== e.device_id) {
      const by = prev.heardBy ?? (prev.device_id ? [prev.device_id] : []);
      if (e.device_id && !by.includes(e.device_id)) by.push(e.device_id);
      prev.heardBy = by;
      continue;
    }
    const copy = { ...e, heardBy: e.device_id ? [e.device_id] : [] };
    lastBySound.set(e.ref_id, copy);
    out.push(copy);
  }
  return out;
}
