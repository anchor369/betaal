import { useEffect, useMemo, useState } from 'react';
import { useDuration, useI18n, type Key } from '../i18n';
import { listEventsSince, updateHome, updateMachine, type FullEventRow, type MachineRow } from '../lib/data';
import { WATT_PRESETS } from '../dashboard/usage';
import { Button, Empty, Field, Icon, inputClass, Sheet, useToast } from '../ui';
import { useHome } from './HomeData';
import { Section, Shell } from './Shell';
import { addDays, minutesIn, rupees, runsOf, startOfDay } from './stats';

const CHART_DAYS = 30;

/** Money tally: what each machine cost this month, a 30-day chart and the electricity rate. */
export default function MoneyPage() {
  const { t } = useI18n();
  const dur = useDuration();
  const { toast } = useToast();
  const h = useHome();
  const [events, setEvents] = useState<FullEventRow[]>([]);
  const [rateOpen, setRateOpen] = useState(false);
  const [rate, setRate] = useState('');
  const [editing, setEditing] = useState<MachineRow | null>(null);
  const [watts, setWatts] = useState('');
  const [saving, setSaving] = useState(false);
  const tariff = h.home?.tariff_per_kwh ?? 7;

  const now = h.now;
  const today = startOfDay(now);
  const monthStart = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime();
  const lastMonthStart = new Date(new Date(now).getFullYear(), new Date(now).getMonth() - 1, 1).getTime();
  const from = Math.min(lastMonthStart, addDays(today, -CHART_DAYS + 1));

  useEffect(() => {
    if (!h.homeId) return;
    listEventsSince(h.homeId, from, 'machine').then(setEvents).catch(() => {});
  }, [h.homeId, from, h.monthMachine.length]);

  const data = useMemo(() => {
    const runs = runsOf(events, now);
    const perMachine = h.machines.map((m) => {
      const min = minutesIn(runs, monthStart, now, m.id);
      const last = minutesIn(runs, lastMonthStart, monthStart, m.id);
      return { m, min, cost: rupees(min, m.rated_watts, tariff), lastCost: rupees(last, m.rated_watts, tariff) };
    });
    const total = perMachine.reduce((s, x) => s + x.cost, 0);
    const lastTotal = perMachine.reduce((s, x) => s + x.lastCost, 0);
    const daysIn = new Date(new Date(now).getFullYear(), new Date(now).getMonth() + 1, 0).getDate();
    const dayOfMonth = new Date(now).getDate();
    const projected = dayOfMonth >= 3 ? (total / dayOfMonth) * daysIn : null;
    const days = Array.from({ length: CHART_DAYS }, (_, i) => {
      const d = addDays(today, i - CHART_DAYS + 1);
      const end = Math.min(addDays(d, 1), now);
      return { d, r: h.machines.reduce((s, m) => s + rupees(minutesIn(runs, d, end, m.id), m.rated_watts, tariff), 0) };
    });
    return { perMachine, total, lastTotal, projected, days };
  }, [events, h.machines, now, monthStart, lastMonthStart, today, tariff]);

  const maxDay = Math.max(1, ...data.days.map((d) => d.r));
  const missing = h.machines.filter((m) => !m.rated_watts);

  const saveRate = async () => {
    const v = Number(rate);
    if (!h.homeId || !(v > 0 && v < 100)) return;
    setSaving(true);
    try {
      await updateHome(h.homeId, { tariff_per_kwh: v });
      toast(t('savedToast'));
      setRateOpen(false);
      void h.reload('home');
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
    setSaving(false);
  };

  const saveWatts = async () => {
    const v = Number(watts);
    if (!editing || !(v > 0 && v <= 10_000)) return;
    setSaving(true);
    try {
      await updateMachine(editing.id, { rated_watts: Math.round(v) });
      toast(t('savedToast'));
      setEditing(null);
      void h.reload('items');
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
    setSaving(false);
  };

  return (
    <Shell title={t('navMoney')}>
      <div className="flex flex-col gap-7 pb-8">
        {h.machines.length === 0 ? (
          <Empty title={t('moneyEmptyTitle')}>{t('moneyEmpty')}</Empty>
        ) : (
          <>
            <section className="rounded-3xl bg-card p-5 sm:p-7">
              <p className="text-lg text-haze">{t('thisMonthSoFar')}</p>
              <p className="text-6xl font-extrabold text-lamp sm:text-7xl">₹{data.total.toFixed(0)}</p>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-base">
                {data.projected != null && <span>{t('projected', { r: data.projected.toFixed(0) })}</span>}
                {data.lastTotal > 0 && <span className="text-haze">{t('lastMonthWas', { r: data.lastTotal.toFixed(0) })}</span>}
              </div>
              <button
                type="button"
                onClick={() => {
                  setRate(String(tariff));
                  setRateOpen(true);
                }}
                className="press mt-4 flex items-center gap-2 rounded-xl bg-room px-3 py-2 text-base font-semibold"
              >
                <Icon name="edit" size={18} /> {t('rateIs', { r: tariff })}
              </button>
            </section>

            <Section title={t('last30')} id="chart-h">
              <div className="rounded-3xl bg-card p-4">
                <div className="flex h-40 items-end gap-[3px]" role="img" aria-label={t('last30')}>
                  {data.days.map(({ d, r }) => (
                    <div key={d} className="group relative flex h-full flex-1 flex-col justify-end">
                      <div className={`w-full rounded-t-md ${d === today ? 'bg-lamp' : 'bg-mint/70'}`} style={{ height: `${Math.max(r > 0 ? 4 : 1, (r / maxDay) * 100)}%` }} />
                      <span className="pointer-events-none absolute -top-8 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded-lg bg-moon px-2 py-1 text-sm font-bold text-sky group-hover:block">
                        {new Date(d).getDate()}: ₹{r.toFixed(0)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex justify-between text-sm text-haze">
                  <span>{new Date(data.days[0]!.d).toLocaleDateString([], { day: 'numeric', month: 'short' })}</span>
                  <span>{t('today')}</span>
                </div>
              </div>
            </Section>

            <Section title={t('byMachine')} id="bym-h">
              <ul className="flex flex-col gap-2">
                {data.perMachine
                  .sort((a, b) => b.cost - a.cost)
                  .map(({ m, min, cost }) => (
                    <li key={m.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-card px-4 py-3">
                      <Icon name="machine" className="text-lamp" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-lg font-bold">{m.name}</span>
                        <span className="block text-sm text-haze">
                          {dur(min * 60_000)} {t('thisMonthLower')} · {m.rated_watts ? `${m.rated_watts} W` : t('wattsUnknown')}
                        </span>
                        {data.total > 0 && (
                          <span className="mt-1 block h-2 overflow-hidden rounded-full bg-room">
                            <span className="block h-full rounded-full bg-lamp" style={{ width: `${(cost / data.total) * 100}%` }} />
                          </span>
                        )}
                      </span>
                      <span className="text-2xl font-extrabold">{m.rated_watts ? `₹${cost.toFixed(0)}` : '—'}</span>
                      <Button
                        size="sm"
                        variant={m.rated_watts ? 'quiet' : 'primary'}
                        onClick={() => {
                          setEditing(m);
                          setWatts(String(m.rated_watts ?? ''));
                        }}
                      >
                        {m.rated_watts ? t('edit') : t('setPower')}
                      </Button>
                    </li>
                  ))}
              </ul>
              {missing.length > 0 && <p className="text-base text-haze">{t('setPowerHint')}</p>}
              <p className="text-sm text-haze">{t('moneyNote')}</p>
            </Section>
          </>
        )}
      </div>

      <Sheet open={rateOpen} onClose={() => setRateOpen(false)} title={t('rateTitle')}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void saveRate();
          }}
        >
          <Field label={t('rateLabel')} hint={t('rateHint')}>
            <input type="number" inputMode="decimal" step="0.1" min="0.5" max="99" value={rate} onChange={(e) => setRate(e.target.value)} className={inputClass} />
          </Field>
          <Button type="submit" size="lg" loading={saving} disabled={!(Number(rate) > 0)}>
            {t('save')}
          </Button>
        </form>
      </Sheet>

      <Sheet open={!!editing} onClose={() => setEditing(null)} title={t('powerOf', { name: editing?.name ?? '' })}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void saveWatts();
          }}
        >
          <div className="flex flex-wrap gap-2">
            {WATT_PRESETS.map((p) => (
              <Button key={p.key} size="sm" variant={Number(watts) === p.watts ? 'primary' : 'secondary'} onClick={() => setWatts(String(p.watts))}>
                {t(p.key as Key)} · {p.watts} W
              </Button>
            ))}
          </div>
          <Field label={t('wattsLabel')} hint={t('wattsHint')}>
            <input type="number" inputMode="numeric" min="1" max="10000" value={watts} onChange={(e) => setWatts(e.target.value)} className={inputClass} />
          </Field>
          <Button type="submit" size="lg" loading={saving} disabled={!(Number(watts) > 0)}>
            {t('save')}
          </Button>
        </form>
      </Sheet>
    </Shell>
  );
}
