import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAgo, useI18n } from '../i18n';
import { alertText } from '../lib/alertText';
import { Button, Empty, Icon, MiniGhost } from '../ui';
import { costOf, machineUsage } from '../dashboard/usage';
import { Dollhouse } from './Dollhouse';
import { RoutinesToday } from './Guardian';
import { WrongButton } from './Feedback';
import { useHome } from './HomeData';
import { PairSheet } from './PairSheet';
import { Section, Shell } from './Shell';
import { eventText, soundIdOfRule, statusLine } from './text';

const SEV_STYLE = { critical: 'bg-coral text-sky', warning: 'bg-lamp text-sky', info: 'bg-mint text-sky', success: 'bg-mint text-sky' } as const;

export default function HomePageV2() {
  const { t, lang } = useI18n();
  const ago = useAgo();
  const h = useHome();
  const [pairOpen, setPairOpen] = useState(false);
  const [acking, setAcking] = useState<string | null>(null);

  const msg = (a: (typeof h.alerts)[number]) => alertText(a, h.ruleMap, h.names, lang).message;
  const status = statusLine({ alerts: h.alerts, rules: h.rules, today: h.today, monthMachine: h.monthMachine, machines: h.machines, names: h.names, now: h.now }, t);
  // Two Betaals firing the same rule within 2 minutes = one card ("Kitchen + Living room").
  const unacked = useMemo(() => {
    const groups: { a: (typeof h.alerts)[number]; ids: string[]; devices: string[] }[] = [];
    for (const a of h.alerts.filter((x) => !x.acknowledged_at)) {
      const g = groups.find((x) => a.rule_id && x.a.rule_id === a.rule_id && Math.abs(Date.parse(x.a.ts) - Date.parse(a.ts)) < 120_000);
      if (g) {
        g.ids.push(a.id);
        if (a.device_id && !g.devices.includes(a.device_id)) g.devices.push(a.device_id);
      } else groups.push({ a, ids: [a.id], devices: a.device_id ? [a.device_id] : [] });
    }
    return groups.slice(0, 4);
  }, [h.alerts]);
  const latest = [...h.today].reverse().slice(0, 4);

  const week = useMemo(() => {
    const tz = -new Date(h.now).getTimezoneOffset();
    let rupees = 0;
    let runMin = 0;
    for (const m of h.machines) {
      const u = machineUsage(h.monthMachine, m.id, h.now, tz);
      runMin += u.minutesMonth;
      rupees += costOf(u.minutesMonth, m.rated_watts, h.home?.tariff_per_kwh ?? 7)?.rupees ?? 0;
    }
    return { heard: h.today.filter((e) => e.type === 'sound').length, runMin: Math.round(runMin), rupees };
  }, [h.today, h.machines, h.monthMachine, h.now, h.home]);

  return (
    <Shell>
      <div className="stagger flex flex-col gap-7 pb-6">
        <section aria-live="polite" className="pt-1">
          <h1 className={`text-[2rem] font-extrabold leading-[1.08] [font-stretch:108%] sm:text-5xl ${status.tone === 'alarm' ? 'text-coral' : ''}`}>{status.text}</h1>
          <p className="mt-2 text-base text-haze">
            {h.sensors.length === 0 ? t('noBetaalsYet') : t('betaalsListening', { n: h.sensors.length })} · {h.live ? t('liveShort') : t('connectingShort')}
          </p>
        </section>

        {unacked.length > 0 && (
          <section aria-label={t('needsAttention')} className="flex flex-col gap-2">
            {unacked.map(({ a, ids, devices }) => (
              <article key={a.id} className="pop-in flex flex-col gap-3 rounded-3xl border-2 border-coral bg-card p-4">
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-3 py-1 text-sm font-extrabold tracking-wider ${SEV_STYLE[a.severity]}`}>{t(`sev_${a.severity}`)}</span>
                  <span className="text-sm text-haze">
                    {ago(Date.parse(a.ts), h.now)}
                    {devices.length > 0 && ` · ${devices.map((id) => h.devices.find((d) => d.id === id)?.name ?? '').join(' + ')}`}
                  </span>
                </div>
                <p className="text-xl font-bold leading-snug">{msg(a)}</p>
                <div className="flex items-center gap-2">
                  <Button
                    loading={acking === a.id}
                    onClick={async () => {
                      setAcking(a.id);
                      await Promise.all(ids.map((id) => h.ack(id)));
                      setAcking(null);
                    }}
                  >
                    {t('gotIt')}
                  </Button>
                  <WrongButton compact alertId={a.id} soundId={soundIdOfRule(a.rule_id ? h.ruleMap.get(a.rule_id) : undefined)} deviceId={a.device_id} label={msg(a)} />
                </div>
              </article>
            ))}
          </section>
        )}

        {h.status === 'loading' && h.sensors.length === 0 ? (
          <div className="h-80 animate-pulse rounded-3xl bg-card" aria-label={t('loading')} />
        ) : h.sensors.length === 0 ? (
          <Empty
            title={t('firstRunTitle')}
            action={
              <Button size="lg" icon={<Icon name="plus" />} onClick={() => setPairOpen(true)}>
                {t('addBetaal')}
              </Button>
            }
          >
            <ol className="flex flex-col gap-1 text-left text-lg">
              <li>1. {t('firstRun1')}</li>
              <li>2. {t('firstRun2')}</li>
              <li>3. {t('firstRun3')}</li>
            </ol>
          </Empty>
        ) : (
          <Section
            title={t('yourHome')}
            id="house-h"
            action={
              <Button size="sm" variant="quiet" icon={<Icon name="plus" size={20} />} onClick={() => setPairOpen(true)}>
                {t('addBetaal')}
              </Button>
            }
          >
            <Dollhouse />
            <p className="text-sm text-haze">{t('tapRoomHint')}</p>
          </Section>
        )}

        <RoutinesToday />

        <div className="grid gap-6 md:grid-cols-2">
          <Section title={t('latest')} id="latest-h" action={<Link to="/history" className="press rounded-xl px-3 py-2 font-semibold text-lamp underline">{t('seeHistory')}</Link>}>
            {latest.length === 0 ? (
              <p className="rounded-2xl bg-card p-4 text-haze">{t('timelineEmpty')}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {latest.map((e) => (
                  <li key={e.id} className={`flex items-center gap-3 rounded-2xl bg-card px-4 py-3 ${h.lastEvent?.id === e.id ? 'pop-in ring-2 ring-mint' : ''}`}>
                    <Icon name={e.type === 'sound' ? 'bell' : e.type === 'machine' ? 'machine' : 'check'} className="shrink-0 text-lamp" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-lg font-semibold">{eventText(e, h.names, t)}</span>
                      <span className="block text-sm text-haze">
                        {ago(Date.parse(e.ts), h.now)} · {((e as { heardBy?: string[] }).heardBy ?? [e.device_id]).map((id) => h.devices.find((d) => d.id === id)?.name ?? '').join(' + ')}
                      </span>
                    </span>
                    {e.type === 'sound' && <WrongButton compact eventId={e.id} soundId={e.ref_id} deviceId={e.device_id} label={eventText(e, h.names, t)} />}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title={t('thisMonth')} id="month-h" action={<Link to="/money" className="press rounded-xl px-3 py-2 font-semibold text-lamp underline">{t('navMoney')}</Link>}>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-2xl bg-card p-4">
                <p className="text-3xl font-extrabold">{week.heard}</p>
                <p className="text-sm text-haze">{t('soundsToday')}</p>
              </div>
              <div className="rounded-2xl bg-card p-4">
                <p className="text-3xl font-extrabold">{Math.round(week.runMin / 60)}h</p>
                <p className="text-sm text-haze">{t('machineTime')}</p>
              </div>
              <div className="rounded-2xl bg-card p-4">
                <p className="text-3xl font-extrabold text-lamp">₹{week.rupees.toFixed(0)}</p>
                <p className="text-sm text-haze">{t('powerEstimate')}</p>
              </div>
            </div>
            <Link to="/chat" className="press flex items-center gap-3 rounded-2xl bg-card p-4 hover:bg-room">
              <MiniGhost size={36} />
              <span className="flex-1">
                <span className="block text-lg font-bold">{t('askBetaal')}</span>
                <span className="block text-sm text-haze">{t('askBetaalHint')}</span>
              </span>
              <Icon name="chevron" />
            </Link>
          </Section>
        </div>
      </div>
      <PairSheet open={pairOpen} onClose={() => setPairOpen(false)} />
    </Shell>
  );
}
