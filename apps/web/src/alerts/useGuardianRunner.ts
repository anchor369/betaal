import { useEffect, useRef } from 'react';
import { alertId } from '@betaal/core';
import { useI18n } from '../i18n';
import { claimEscalation, insertAlertOnce, listAlerts, listEventsSince, startOfToday, type HomeRow, type SoundRow } from '../lib/data';
import { DEFAULT_ESCALATION, escalationDue, fmtMinutes, routineState } from '../lib/guardian';
import { useAlerts } from './AlertProvider';
import { sendNtfy } from './ntfy';

const EVERY_MS = 60_000;

/**
 * Runs Routine Guardian and escalation for the home, once a minute, on ONE device:
 * the home brain Betaal, or an open dashboard when no Betaal is online.
 *  - A routine whose sounds have not been heard by its time raises one warning per day
 *    (deterministic id `alertId('routine:<id>', <date>)`, so several runners still make one).
 *  - A warning or critical alert nobody acknowledged for `afterMin` minutes is pushed to the
 *    family's phones (ntfy, top priority), once (claimed in the row's data).
 */
export function useGuardianRunner(opts: { active: boolean; homeId: string | null; home: HomeRow | null; sounds: SoundRow[]; names: Record<string, string>; serverNow?: () => number }) {
  const { t, lang } = useI18n();
  const { raise } = useAlerts();
  const ref = useRef(opts);
  ref.current = opts;
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (!opts.active || !opts.homeId) return;
    let stopped = false;
    const run = async () => {
      const { homeId, home, names } = ref.current;
      if (!homeId || !home || stopped) return;
      const now = ref.current.serverNow?.() ?? Date.now();
      const tt = tRef.current;
      const topic = home.ntfy_topic ?? '';

      // ── Routines ──
      const routines = (home.prefs?.routines ?? []).filter((r) => r.on);
      if (routines.length) {
        try {
          const events = await listEventsSince(homeId, startOfToday());
          const d = new Date(now);
          const nowMin = d.getHours() * 60 + d.getMinutes();
          const dayKey = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
          for (const r of routines) {
            const heard = events
              .filter((e) => e.type === 'sound' && r.soundIds.includes(e.ref_id))
              .map((e) => {
                const x = new Date(e.ts);
                return x.getHours() * 60 + x.getMinutes();
              });
            if (routineState(r, heard, nowMin, d.getDay()) !== 'missed') continue;
            const what = r.soundIds.map((id) => names[id] ?? '?').join(' / ');
            const message = tt('routineMissedMsg', { label: r.label, what, time: fmtMinutes(r.by) });
            const id = alertId(`routine:${r.id}`, dayKey);
            const inserted = await insertAlertOnce({ id, home_id: homeId, rule_id: null, device_id: null, kind: 'routine_missed', severity: 'warning', message, data: { routineId: r.id }, ts: new Date(now).toISOString() });
            if (inserted) {
              raise({ id, severity: 'warning', message, subject: r.label, createdAt: now, speak: false, group: `routine:${r.id}` });
              if (topic) void sendNtfy(topic, 'critical', message);
            }
          }
        } catch {
          /* offline: try again next minute */
        }
      }

      // ── Escalation ──
      const esc = home.prefs?.escalate ?? DEFAULT_ESCALATION;
      if (esc.on && topic) {
        try {
          const alerts = await listAlerts(homeId, 30);
          for (const a of alerts) {
            const due = escalationDue({ severity: a.severity, ts: Date.parse(a.ts), acknowledged: !!a.acknowledged_at, escalated: !!a.data?.['escalated_at'] }, now, esc);
            if (!due) continue;
            if (await claimEscalation(a, now)) void sendNtfy(topic, 'critical', tt('escalationMsg', { min: esc.afterMin, message: a.message }));
          }
        } catch {
          /* try again next minute */
        }
      }
    };
    const first = window.setTimeout(() => void run(), 5_000);
    const id = window.setInterval(() => void run(), EVERY_MS);
    return () => {
      stopped = true;
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [opts.active, opts.homeId, raise, lang]);
}
