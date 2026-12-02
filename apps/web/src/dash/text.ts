import type { Rule } from '@betaal/core';
import type { Key } from '../i18n';
import type { AlertRow, FullEventRow, MachineRow, StoredRule } from '../lib/data';
import { machineUsage } from '../dashboard/usage';

type T = (key: Key, vars?: Record<string, string | number>) => string;

export function eventText(e: FullEventRow, names: Record<string, string>, t: T): string {
  const name = names[e.ref_id] ?? '?';
  if (e.type === 'test') return t('ev_test');
  if (e.type === 'sound') return t('ev_heard', { name });
  return e.state === 'RUNNING' ? t('ev_started', { name }) : t('ev_stopped', { name });
}

/**
 * The one sentence at the top of Home, most important first:
 * an unacknowledged alert › a whistle count in progress › a running machine › the last thing heard › all quiet.
 */
export function statusLine(
  args: { alerts: AlertRow[]; rules: StoredRule[]; today: FullEventRow[]; monthMachine: FullEventRow[]; machines: MachineRow[]; names: Record<string, string>; now: number },
  t: T,
): { text: string; tone: 'alarm' | 'busy' | 'calm' } {
  const { alerts, rules, today, monthMachine, machines, names, now } = args;
  const open = alerts.filter((a) => !a.acknowledged_at && now - Date.parse(a.ts) < 6 * 3_600_000);
  if (open.length === 1) return { text: t('statusOneAlert'), tone: 'alarm' };
  if (open.length > 1) return { text: t('statusAlerts', { n: open.length }), tone: 'alarm' };

  for (const { rule } of rules) {
    if (!rule.enabled || rule.kind !== 'sound_count') continue;
    const lastAlert = alerts.find((a) => a.rule_id === rule.id);
    const since = Math.max(lastAlert ? Date.parse(lastAlert.ts) : 0, now - rule.resetAfterMinutes * 60_000);
    const n = today.filter((e) => e.type === 'sound' && e.ref_id === rule.soundId && Date.parse(e.ts) > since).length;
    if (n > 0 && n < rule.count) return { text: t('statusCounting', { name: names[rule.soundId] ?? '?', n, of: rule.count }), tone: 'busy' };
  }

  const tz = -new Date(now).getTimezoneOffset();
  for (const m of machines) {
    const u = machineUsage(monthMachine, m.id, now, tz);
    if (u.state === 'RUNNING' && u.since) return { text: t('statusRunning', { name: m.name, min: Math.max(1, Math.round((now - u.since) / 60_000)) }), tone: 'busy' };
  }

  const last = [...today].reverse().find((e) => e.type === 'sound');
  if (last && now - Date.parse(last.ts) < 15 * 60_000) {
    return { text: t('statusLastHeard', { name: names[last.ref_id] ?? '?', min: Math.max(1, Math.round((now - Date.parse(last.ts)) / 60_000)) }), tone: 'calm' };
  }
  return { text: t('statusQuiet'), tone: 'calm' };
}

export function soundIdOfRule(rule: Rule | undefined): string | null {
  return rule && 'soundId' in rule ? rule.soundId : null;
}

/** Local YYYY-MM-DD for a time. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
