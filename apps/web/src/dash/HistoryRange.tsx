import { useEffect, useMemo, useState } from 'react';
import { useDuration, useI18n } from '../i18n';
import { listAlertsBetween, listEventsBetween, type AlertRow, type FullEventRow } from '../lib/data';
import { Button, Icon, inputClass } from '../ui';
import { useHome } from './HomeData';
import { Section } from './Shell';
import { addDays, downloadText, eventsCsv, fuseSoundEvents, minutesIn, rupees, runsOf, startOfDay } from './stats';
import { dayKey } from './text';

type Preset = '7d' | '30d' | 'month' | 'lastMonth';
const MAX_DAYS = 92;

const fromKey = (k: string): number | null => {
  const [y, m, d] = k.split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d).getTime() : null;
};

/** History over a date range: totals, a bar per day, and a table of days (tap a day to open it). */
export function HistoryRange({ onOpenDay }: { onOpenDay: (day: number) => void }) {
  const { t, lang } = useI18n();
  const dur = useDuration();
  const h = useHome();
  const today = startOfDay(h.now);
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [events, setEvents] = useState<FullEventRow[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [loading, setLoading] = useState(true);

  const preset = (p: Preset) => {
    const d = new Date(today);
    if (p === '7d') return (setFrom(addDays(today, -6)), setTo(today));
    if (p === '30d') return (setFrom(addDays(today, -29)), setTo(today));
    if (p === 'month') return (setFrom(new Date(d.getFullYear(), d.getMonth(), 1).getTime()), setTo(today));
    setFrom(new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime());
    setTo(new Date(d.getFullYear(), d.getMonth(), 0).getTime());
  };

  // Keep the range valid: from <= to, at most MAX_DAYS, not in the future.
  const a = Math.min(from, to);
  const b = Math.min(Math.max(from, to), today);
  const start = Math.max(a, addDays(b, -(MAX_DAYS - 1)));
  const end = addDays(b, 1);
  const clipped = start !== a;

  useEffect(() => {
    if (!h.homeId) return;
    setLoading(true);
    // Machine runs can start before the range: fetch a day earlier to pair them.
    Promise.all([listEventsBetween(h.homeId, addDays(start, -1), end), listAlertsBetween(h.homeId, start, end)])
      .then(([e, al]) => {
        setEvents(fuseSoundEvents(e));
        setAlerts(al);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [h.homeId, start, end]);

  const tariff = h.home?.tariff_per_kwh ?? 7;
  const rows = useMemo(() => {
    const runs = runsOf(events, Math.min(end, h.now));
    const out: { day: number; heard: number; min: number; cost: number; alerts: number; top: string }[] = [];
    for (let d = start; d < end; d = addDays(d, 1)) {
      const e = addDays(d, 1);
      const heard = events.filter((x) => x.type === 'sound' && Date.parse(x.ts) >= d && Date.parse(x.ts) < e);
      const by = new Map<string, number>();
      for (const x of heard) by.set(x.ref_id, (by.get(x.ref_id) ?? 0) + 1);
      const topId = [...by].sort((p, q) => q[1] - p[1])[0];
      const until = Math.min(e, h.now);
      out.push({
        day: d,
        heard: heard.length,
        min: minutesIn(runs, d, until),
        cost: h.machines.reduce((s, m) => s + rupees(minutesIn(runs, d, until, m.id), m.rated_watts, tariff), 0),
        alerts: alerts.filter((x) => Date.parse(x.ts) >= d && Date.parse(x.ts) < e).length,
        top: topId ? `${h.names[topId[0]] ?? '?'} ×${topId[1]}` : '',
      });
    }
    return out.reverse();
  }, [events, alerts, start, end, h.now, h.machines, h.names, tariff]);

  const totals = rows.reduce((s, r) => ({ heard: s.heard + r.heard, min: s.min + r.min, cost: s.cost + r.cost, alerts: s.alerts + r.alerts }), { heard: 0, min: 0, cost: 0, alerts: 0 });
  const maxHeard = Math.max(1, ...rows.map((r) => r.heard));
  const fmt = (d: number, o: Intl.DateTimeFormatOptions) => new Date(d).toLocaleDateString(lang === 'en' ? 'en-IN' : lang === 'hi' ? 'hi-IN' : 'kn-IN', o);
  const nDays = rows.length;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-semibold text-haze">{t('rangeFrom')}</span>
          <input type="date" value={dayKey(from)} max={dayKey(today)} onChange={(e) => fromKey(e.target.value) !== null && setFrom(fromKey(e.target.value)!)} className={`${inputClass} w-auto`} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-semibold text-haze">{t('rangeTo')}</span>
          <input type="date" value={dayKey(to)} max={dayKey(today)} onChange={(e) => fromKey(e.target.value) !== null && setTo(fromKey(e.target.value)!)} className={`${inputClass} w-auto`} />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['7d', t('last7')],
            ['30d', t('last30')],
            ['month', t('thisMonth')],
            ['lastMonth', t('lastMonth')],
          ] as const
        ).map(([p, label]) => (
          <Button key={p} size="sm" variant="secondary" onClick={() => preset(p)}>
            {label}
          </Button>
        ))}
      </div>
      <p className="text-lg font-bold">
        {fmt(start, { day: 'numeric', month: 'short' })} – {fmt(b, { day: 'numeric', month: 'short', year: 'numeric' })} · {t('nDays', { n: nDays })}
        {clipped && <span className="ml-2 text-sm font-normal text-lamp">{t('rangeClipped', { n: MAX_DAYS })}</span>}
      </p>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-2xl bg-card p-4">
          <p className="text-3xl font-extrabold">{totals.heard}</p>
          <p className="text-sm text-haze">{t('soundsHeard')}</p>
        </div>
        <div className="rounded-2xl bg-card p-4">
          <p className="text-3xl font-extrabold">{dur(totals.min * 60_000)}</p>
          <p className="text-sm text-haze">{t('machineTime')}</p>
        </div>
        <div className="rounded-2xl bg-card p-4">
          <p className="text-3xl font-extrabold text-lamp">₹{totals.cost.toFixed(0)}</p>
          <p className="text-sm text-haze">{t('powerEstimate')}</p>
        </div>
        <div className="rounded-2xl bg-card p-4">
          <p className="text-3xl font-extrabold">{totals.alerts}</p>
          <p className="text-sm text-haze">{t('alertsWord')}</p>
        </div>
      </div>

      <Section
        title={t('byDay')}
        id="range-h"
        action={
          <Button
            size="sm"
            variant="quiet"
            icon={<Icon name="download" size={20} />}
            onClick={() =>
              downloadText(
                `betaal-${dayKey(start)}_${dayKey(b)}.csv`,
                eventsCsv(events.filter((e) => Date.parse(e.ts) >= start && Date.parse(e.ts) < end), h.names, Object.fromEntries(h.devices.map((d) => [d.id, d.name]))),
              )
            }
          >
            CSV
          </Button>
        }
      >
        {loading ? (
          <div className="h-40 animate-pulse rounded-2xl bg-card" />
        ) : (
          <ul className="flex flex-col gap-1.5">
            {rows.map((r) => (
              <li key={r.day}>
                <button type="button" onClick={() => onOpenDay(r.day)} className="press flex w-full items-center gap-3 rounded-2xl bg-card px-4 py-3 text-left hover:bg-room">
                  <span className="w-24 shrink-0">
                    <span className="block text-sm font-bold uppercase text-haze">{fmt(r.day, { weekday: 'short' })}</span>
                    <span className="block text-lg font-extrabold">{fmt(r.day, { day: 'numeric', month: 'short' })}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="h-3 rounded-full bg-mint" style={{ width: `${Math.max(r.heard ? 6 : 2, (r.heard / maxHeard) * 100)}%`, opacity: r.heard ? 1 : 0.3 }} aria-hidden="true" />
                    </span>
                    <span className="mt-1 block truncate text-sm text-haze">
                      {r.heard} {t('soundsHeard')}
                      {r.top && ` · ${r.top}`}
                      {r.min > 0 && ` · ${dur(r.min * 60_000)}`}
                      {r.alerts > 0 && ` · ${r.alerts} ${t('alertsWord').toLowerCase()}`}
                    </span>
                  </span>
                  <span className="shrink-0 text-lg font-extrabold text-lamp">{r.cost > 0 ? `₹${r.cost.toFixed(0)}` : ''}</span>
                  <Icon name="chevron" className="shrink-0 text-haze" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
