/**
 * Routine Guardian and escalation: pure decisions (no clock, no I/O).
 * Stand-in with the exact API of spec 09 (docs/design/routine-guardian.md). When Kiro lands
 * `packages/core/src/guardian/`, import these from '@betaal/core' and delete this file.
 *
 * Times of day are minutes after local midnight (0..1439). Days of week: 0 = Sunday.
 */

export interface Routine {
  id: string;
  /** "Amma's morning cooking". */
  label: string;
  /** Any of these sounds counts (e.g. cooker whistle or kettle). */
  soundIds: string[];
  /** Expected by this time (minutes after midnight). */
  by: number;
  /**
   * Only sounds heard from this time on count (minutes after midnight). Default: 3 hours before
   * `by` (see `windowStart`), so a 3 AM doorbell does not "complete" an evening routine.
   */
  from?: number;
  /** Days it applies to; empty = every day. */
  days: number[];
  on: boolean;
}

export interface Escalation {
  on: boolean;
  /** Minutes without "Got it" before the alert is pushed to the family's phones. */
  afterMin: number;
}

export const DEFAULT_ESCALATION: Escalation = { on: false, afterMin: 5 };

export type RoutineState = 'off' | 'not_today' | 'waiting' | 'done' | 'missed';

export const DEFAULT_WINDOW_MIN = 180;

/** Start of the watch window: `from` if valid and before `by`, else 3 hours before `by`. */
export function windowStart(r: Pick<Routine, 'by' | 'from'>): number {
  const f = r.from;
  if (typeof f === 'number' && Number.isFinite(f) && f >= 0 && f < r.by) return Math.floor(f);
  return Math.max(0, r.by - DEFAULT_WINDOW_MIN);
}

/** Today's hearings that count for this routine: from the window start up to now. */
export function countedHearings(r: Pick<Routine, 'by' | 'from'>, heardToday: number[], nowMin: number): number[] {
  const start = windowStart(r);
  return heardToday.filter((m) => m >= start && m <= nowMin);
}

/**
 * Where a routine stands today.
 * `heardToday` = minutes after midnight of today's detections of any of its sounds; only those
 * inside the watch window (`windowStart` .. now) count.
 */
export function routineState(r: Routine, heardToday: number[], nowMin: number, weekday: number): RoutineState {
  if (!r.on || r.soundIds.length === 0) return 'off';
  if (r.days.length > 0 && !r.days.includes(weekday)) return 'not_today';
  if (countedHearings(r, heardToday, nowMin).length > 0) return 'done';
  return nowMin >= r.by ? 'missed' : 'waiting';
}

/**
 * A deadline from history: the later-typical first time a sound was heard each day, plus a margin,
 * rounded up to 15 minutes. Needs at least `minDays` days. Null when there is too little history.
 * `firstTimes` = minutes after midnight of the FIRST detection on each day (one entry per day).
 */
export function suggestDeadline(firstTimes: number[], marginMin = 45, minDays = 3): number | null {
  const xs = firstTimes.filter((x) => Number.isFinite(x) && x >= 0 && x < 1440).sort((a, b) => a - b);
  if (xs.length < minDays) return null;
  // 75th percentile (nearest rank): usual, but not the very latest day.
  const p75 = xs[Math.min(xs.length - 1, Math.ceil(0.75 * xs.length) - 1)]!;
  const t = Math.ceil((p75 + marginMin) / 15) * 15;
  return Math.min(t, 23 * 60 + 45);
}

/** First detection minute per local day, from event times (ms) and the local UTC offset (minutes). */
export function firstTimesPerDay(tsList: number[], tzOffsetMin: number): number[] {
  const firstByDay = new Map<number, number>();
  for (const ts of tsList) {
    const local = ts + tzOffsetMin * 60_000;
    const day = Math.floor(local / 86_400_000);
    const min = Math.floor((local - day * 86_400_000) / 60_000);
    const cur = firstByDay.get(day);
    if (cur === undefined || min < cur) firstByDay.set(day, min);
  }
  return [...firstByDay.values()];
}

/** Should this unacknowledged alert now be pushed to the family? */
export function escalationDue(
  a: { severity: 'critical' | 'warning' | 'info' | 'success'; ts: number; acknowledged: boolean; escalated: boolean },
  now: number,
  e: Escalation,
): boolean {
  if (!e.on || a.acknowledged || a.escalated) return false;
  if (a.severity !== 'critical' && a.severity !== 'warning') return false;
  return now - a.ts >= Math.max(1, e.afterMin) * 60_000;
}

export function fmtMinutes(m: number, locale?: string): string {
  const d = new Date(2000, 0, 1, Math.floor(m / 60), m % 60);
  return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}
