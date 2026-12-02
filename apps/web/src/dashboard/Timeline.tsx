import { useMemo, useState } from 'react';
import type { Rule } from '@betaal/core';
import { useI18n, type Key } from '../i18n';
import { alertText } from '../lib/alertText';
import type { AlertRow, FullEventRow } from '../lib/data';

type Entry = { id: string; ts: number; itemId: string | null; text: string; tone: 'event' | 'alert'; severity?: AlertRow['severity'] };

const TONE: Record<AlertRow['severity'], string> = {
  critical: 'border-sindoor',
  warning: 'border-diya',
  info: 'border-jade',
  success: 'border-jade',
};

/** Today's events and alerts, newest first, grouped by hour, filterable by item. */
export function Timeline({
  events,
  alerts,
  names,
  rules,
  freshId,
}: {
  events: FullEventRow[];
  alerts: AlertRow[];
  names: Record<string, string>;
  rules: Map<string, Rule>;
  freshId: string | null;
}) {
  const { t, lang } = useI18n();
  const [filter, setFilter] = useState('all');

  const entries = useMemo(() => {
    const out: Entry[] = [];
    for (const e of events) {
      const name = names[e.ref_id] ?? '?';
      const key: Key = e.type === 'test' ? 'ev_test' : e.type === 'sound' ? 'ev_heard' : e.state === 'RUNNING' ? 'ev_started' : 'ev_stopped';
      out.push({ id: e.id, ts: Date.parse(e.ts), itemId: e.type === 'test' ? null : e.ref_id, text: t(key, { name }), tone: 'event' });
    }
    for (const a of alerts) {
      const rule = a.rule_id ? rules.get(a.rule_id) : undefined;
      const itemId = rule ? ('soundId' in rule ? rule.soundId : rule.machineId) : null;
      out.push({ id: a.id, ts: Date.parse(a.ts), itemId, text: alertText(a, rules, names, lang).message, tone: 'alert', severity: a.severity });
    }
    return out.filter((e) => filter === 'all' || e.itemId === filter).sort((a, b) => b.ts - a.ts);
  }, [events, alerts, names, rules, filter, t, lang]);

  const groups = useMemo(() => {
    const g: { hour: string; items: Entry[] }[] = [];
    for (const e of entries) {
      const d = new Date(e.ts);
      const hour = `${String(d.getHours()).padStart(2, '0')}:00`;
      const last = g[g.length - 1];
      if (last?.hour === hour) last.items.push(e);
      else g.push({ hour, items: [e] });
    }
    return g;
  }, [entries]);

  const itemOptions = Object.entries(names);

  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-dusk p-5" aria-labelledby="tl-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="tl-h" className="text-xl font-bold">
          {t('timelineTitle')}
        </h2>
        {itemOptions.length > 0 && (
          <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={t('allItems')} className="h-11 rounded-lg bg-night px-3 text-mist">
            <option value="all">{t('allItems')}</option>
            {itemOptions.map(([id, n]) => (
              <option key={id} value={id}>
                {n}
              </option>
            ))}
          </select>
        )}
      </div>
      {groups.length === 0 && <p className="text-ash">{t('timelineEmpty')}</p>}
      <ol className="flex max-h-[28rem] flex-col gap-3 overflow-y-auto pr-1">
        {groups.map((g) => (
          <li key={g.hour}>
            <p className="mb-1 text-sm font-bold text-ash">{g.hour}</p>
            <ul className="flex flex-col gap-1">
              {g.items.map((e) => (
                <li
                  key={e.id}
                  className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2 transition-colors duration-700 ${
                    e.tone === 'alert' ? `border-l-4 bg-night font-bold ${TONE[e.severity!]}` : e.id === freshId ? 'bg-ghost/25' : 'bg-night'
                  }`}
                >
                  <span>
                    {e.tone === 'alert' && <span className="mr-1">⚠ {t('alertWord')}:</span>}
                    {e.text}
                  </span>
                  <span className="whitespace-nowrap text-sm text-ash">{new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}
