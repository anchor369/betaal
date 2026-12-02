import { useEffect, useMemo, useRef, useState } from 'react';
import { useDuration, useI18n } from '../i18n';
import { alertText } from '../lib/alertText';
import { listAlertsBetween, listEventsBetween, type AlertRow, type FullEventRow } from '../lib/data';
import { Button, Icon, inputClass, Segmented } from '../ui';
import { HistoryRange } from './HistoryRange';
import { WrongButton } from './Feedback';
import { useHome } from './HomeData';
import { Section, Shell } from './Shell';
import { addDays, downloadText, eventsCsv, fuseSoundEvents, minutesIn, rupees, runsOf, startOfDay } from './stats';
import { dayKey, eventText, soundIdOfRule } from './text';

type Filter = 'all' | 'sound' | 'machine' | 'alert';
const STRIP_DAYS = 30;

type Row = { kind: 'event'; at: number; e: FullEventRow } | { kind: 'alert'; at: number; a: AlertRow } | { kind: 'run'; at: number; machineId: string; start: number; end: number; open: boolean; deviceId: string | null };

/** What happened on which day: a date strip, the day's summary and its timeline. */
export default function HistoryPage() {
  const { t, lang } = useI18n();
  const dur = useDuration();
  const h = useHome();
  const today = startOfDay(h.now);
  const [day, setDay] = useState(today);
  const [mode, setMode] = useState<'day' | 'range'>('day');
  const [filter, setFilter] = useState<Filter>('all');
  const [device, setDevice] = useState<string>('all');
  const [events, setEvents] = useState<FullEventRow[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const stripRef = useRef<HTMLDivElement>(null);

  // Activity dots for the strip (last 30 days).
  useEffect(() => {
    if (!h.homeId) return;
    listEventsBetween(h.homeId, addDays(today, -STRIP_DAYS + 1), h.now + 60_000)
      .then((rows) => {
        const c: Record<string, number> = {};
        for (const e of rows) if (e.type !== 'test') c[dayKey(Date.parse(e.ts))] = (c[dayKey(Date.parse(e.ts))] ?? 0) + 1;
        setCounts(c);
      })
      .catch(() => {});
  }, [h.homeId, today, h.today.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // The chosen day (today stays live through HomeData).
  useEffect(() => {
    if (!h.homeId) return;
    setLoading(true);
    const end = addDays(day, 1);
    Promise.all([listEventsBetween(h.homeId, addDays(day, -1), end), listAlertsBetween(h.homeId, day, end)])
      .then(([e, a]) => {
        setEvents(fuseSoundEvents(e));
        setAlerts(a);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [h.homeId, day, day === today ? h.today.length : 0, day === today ? h.alerts.length : 0]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    stripRef.current?.querySelector('[aria-current="date"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [day]);

  const end = addDays(day, 1);
  const isToday = day === today;
  const devName = (id: string | null) => (id ? (h.devices.find((d) => d.id === id)?.name ?? '') : '');

  const { rows, summary } = useMemo(() => {
    const until = isToday ? h.now : end;
    const runs = runsOf(events, until).filter((r) => r.end > day && r.start < end);
    const inDay = events.filter((e) => Date.parse(e.ts) >= day && Date.parse(e.ts) < end);
    const deviceOk = (id: string | null) => device === 'all' || id === device;
    const machineDevice = (mid: string) => h.machines.find((m) => m.id === mid)?.device_id ?? null;
    const out: Row[] = [];
    if (filter === 'all' || filter === 'sound') for (const e of inDay) if (e.type === 'sound' && deviceOk(e.device_id)) out.push({ kind: 'event', at: Date.parse(e.ts), e });
    if (filter === 'all' || filter === 'machine')
      for (const r of runs) if (deviceOk(machineDevice(r.machineId))) out.push({ kind: 'run', at: Math.max(r.start, day), machineId: r.machineId, start: r.start, end: r.end, open: r.open, deviceId: machineDevice(r.machineId) });
    if (filter === 'all' || filter === 'alert') for (const a of alerts) if (deviceOk(a.device_id)) out.push({ kind: 'alert', at: Date.parse(a.ts), a });
    out.sort((a, b) => b.at - a.at);

    const heardBy = new Map<string, number>();
    for (const e of inDay) if (e.type === 'sound') heardBy.set(e.ref_id, (heardBy.get(e.ref_id) ?? 0) + 1);
    const tariff = h.home?.tariff_per_kwh ?? 7;
    const machineMin = h.machines.map((m) => ({ m, min: minutesIn(runs, day, until, m.id) })).filter((x) => x.min > 0);
    const cost = machineMin.reduce((s, x) => s + rupees(x.min, x.m.rated_watts, tariff), 0);
    return { rows: out, summary: { heardBy: [...heardBy].sort((a, b) => b[1] - a[1]), machineMin, cost, alerts: alerts.length } };
  }, [events, alerts, filter, device, day, end, isToday, h.now, h.machines, h.home]);

  const strip = Array.from({ length: STRIP_DAYS }, (_, i) => addDays(today, i - STRIP_DAYS + 1));
  const dateLabel = new Date(day).toLocaleDateString(lang === 'en' ? 'en-IN' : lang === 'hi' ? 'hi-IN' : 'kn-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  const maxCount = Math.max(1, ...Object.values(counts));

  return (
    <Shell title={t('navHistory')}>
      <div className="flex flex-col gap-6 pb-8">
        <div className="self-start">
          <Segmented<'day' | 'range'>
            label={t('historyMode')}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'day', label: t('oneDay') },
              { value: 'range', label: t('dateRange') },
            ]}
          />
        </div>
        {mode === 'range' ? (
          <HistoryRange
            onOpenDay={(d) => {
              setDay(d);
              setMode('day');
              window.scrollTo({ top: 0 });
            }}
          />
        ) : (
        <>
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex-1 text-2xl font-extrabold">{isToday ? t('today') : day === addDays(today, -1) ? t('yesterday') : dateLabel}</p>
          <label className="flex items-center gap-2">
            <span className="sr-only">{t('pickDate')}</span>
            <Icon name="calendar" className="text-haze" />
            <input
              type="date"
              value={dayKey(day)}
              max={dayKey(today)}
              onChange={(e) => {
                const [y, m, d] = e.target.value.split('-').map(Number);
                if (y && m && d) setDay(new Date(y, m - 1, d).getTime());
              }}
              className={`${inputClass} w-auto`}
            />
          </label>
        </div>

        <div ref={stripRef} role="list" aria-label={t('pickDate')} className="thin-scroll -mx-4 flex gap-2 overflow-x-auto px-4 pb-2 sm:-mx-8 sm:px-8">
          {strip.map((d) => {
            const n = counts[dayKey(d)] ?? 0;
            const sel = d === day;
            const date = new Date(d);
            return (
              <button
                key={d}
                role="listitem"
                type="button"
                aria-current={sel ? 'date' : undefined}
                aria-label={`${date.toLocaleDateString()} · ${n}`}
                onClick={() => setDay(d)}
                className={`press flex w-14 shrink-0 flex-col items-center gap-1 rounded-2xl py-2 ${sel ? 'bg-lamp text-sky' : 'bg-card text-moon'}`}
              >
                <span className="text-xs font-bold uppercase">{date.toLocaleDateString([], { weekday: 'short' })}</span>
                <span className="text-xl font-extrabold">{date.getDate()}</span>
                <span className="flex h-4 items-end" aria-hidden="true">
                  <span className={`w-6 rounded-full ${sel ? 'bg-sky/60' : 'bg-mint'}`} style={{ height: n ? `${4 + (12 * n) / maxCount}px` : '3px', opacity: n ? 1 : 0.25 }} />
                </span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-2xl bg-card p-4">
            <p className="text-3xl font-extrabold">{summary.heardBy.reduce((s, x) => s + x[1], 0)}</p>
            <p className="text-sm text-haze">{t('soundsHeard')}</p>
          </div>
          <div className="rounded-2xl bg-card p-4">
            <p className="text-3xl font-extrabold">{dur(summary.machineMin.reduce((s, x) => s + x.min, 0) * 60_000)}</p>
            <p className="text-sm text-haze">{t('machineTime')}</p>
          </div>
          <div className="rounded-2xl bg-card p-4">
            <p className="text-3xl font-extrabold text-lamp">₹{summary.cost.toFixed(0)}</p>
            <p className="text-sm text-haze">{t('powerEstimate')}</p>
          </div>
          <div className="rounded-2xl bg-card p-4">
            <p className="text-3xl font-extrabold">{summary.alerts}</p>
            <p className="text-sm text-haze">{t('alertsWord')}</p>
          </div>
        </div>
        {(summary.heardBy.length > 0 || summary.machineMin.length > 0) && (
          <div className="flex flex-wrap gap-2">
            {summary.heardBy.map(([id, n]) => (
              <span key={id} className="rounded-full bg-room px-3 py-1.5 text-base font-semibold">
                {h.names[id] ?? '?'} × {n}
              </span>
            ))}
            {summary.machineMin.map(({ m, min }) => (
              <span key={m.id} className="rounded-full bg-room px-3 py-1.5 text-base font-semibold">
                {m.name} · {dur(min * 60_000)}
              </span>
            ))}
          </div>
        )}

        <Section
          title={t('timeline')}
          id="tl-h"
          action={
            <Button
              size="sm"
              variant="quiet"
              icon={<Icon name="download" size={20} />}
              onClick={() =>
                downloadText(
                  `betaal-${dayKey(day)}.csv`,
                  eventsCsv(events.filter((e) => Date.parse(e.ts) >= day && Date.parse(e.ts) < end), h.names, Object.fromEntries(h.devices.map((d) => [d.id, d.name]))),
                )
              }
            >
              CSV
            </Button>
          }
        >
          <div className="flex flex-wrap gap-2">
            <Segmented<Filter>
              label={t('filter')}
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: t('fAll') },
                { value: 'sound', label: t('fSounds') },
                { value: 'machine', label: t('fMachines') },
                { value: 'alert', label: t('alertsWord') },
              ]}
            />
            {h.sensors.length > 1 && (
              <select aria-label={t('betaalFilter')} value={device} onChange={(e) => setDevice(e.target.value)} className={`${inputClass} w-auto`}>
                <option value="all">{t('allBetaals')}</option>
                {h.sensors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          {loading ? (
            <div className="h-40 animate-pulse rounded-2xl bg-card" />
          ) : rows.length === 0 ? (
            <p className="rounded-2xl bg-card p-5 text-lg text-haze">{t('dayEmpty')}</p>
          ) : (
            <ol className="relative flex flex-col gap-2 border-l-2 border-wall pl-4">
              {rows.map((r) => {
                const time = new Date(r.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
                if (r.kind === 'alert') {
                  const msg = alertText(r.a, h.ruleMap, h.names, lang).message;
                  return (
                    <li key={`a${r.a.id}`} className="relative flex items-center gap-3 rounded-2xl border-2 border-coral/60 bg-card px-4 py-3">
                      <span className="absolute -left-[25px] h-3 w-3 rounded-full bg-coral" aria-hidden="true" />
                                            <span className="min-w-0 flex-1">
                        <span className="block text-lg font-semibold">{msg}</span>
                        <span className="block text-sm text-haze">
                          {time} · {t(`sev_${r.a.severity}`)} · {devName(r.a.device_id)} {r.a.acknowledged_at ? `· ${t('seenAt', { time: new Date(r.a.acknowledged_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })}` : ''}
                        </span>
                      </span>
                      <WrongButton compact alertId={r.a.id} soundId={soundIdOfRule(r.a.rule_id ? h.ruleMap.get(r.a.rule_id) : undefined)} deviceId={r.a.device_id} label={msg} />
                    </li>
                  );
                }
                if (r.kind === 'run') {
                  const name = h.names[r.machineId] ?? '?';
                  return (
                    <li key={`r${r.machineId}${r.start}`} className="relative flex items-center gap-3 rounded-2xl bg-card px-4 py-3">
                      <span className="absolute -left-[25px] h-3 w-3 rounded-full bg-lamp" aria-hidden="true" />
                                            <Icon name="machine" className="shrink-0 text-lamp" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-lg font-semibold">{r.open ? t('runningNow', { name }) : t('ranFor', { name, d: dur(r.end - r.start) })}</span>
                        <span className="block text-sm text-haze">
                          {new Date(r.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} – {r.open ? t('now') : new Date(r.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {devName(r.deviceId)}
                        </span>
                      </span>
                    </li>
                  );
                }
                const label = eventText(r.e, h.names, t);
                return (
                  <li key={r.e.id} className="relative flex items-center gap-3 rounded-2xl bg-card px-4 py-3">
                    <span className="absolute -left-[25px] h-3 w-3 rounded-full bg-mint" aria-hidden="true" />
                                        <Icon name="bell" className="shrink-0 text-mint" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-lg font-semibold">{label}</span>
                      <span className="block text-sm text-haze">
                        {time} · {((r.e as { heardBy?: string[] }).heardBy ?? [r.e.device_id]).map((id) => devName(id ?? null)).join(' + ')}
                        {r.e.confidence != null && ` · ${t('match', { pct: Math.round(r.e.confidence * 100) })}`}
                      </span>
                    </span>
                    <WrongButton compact eventId={r.e.id} soundId={r.e.ref_id} deviceId={r.e.device_id} label={`${label} · ${time}`} />
                  </li>
                );
              })}
            </ol>
          )}
        </Section>
        </>
        )}
      </div>
    </Shell>
  );
}
