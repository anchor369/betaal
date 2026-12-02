import { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Link } from 'react-router-dom';
import { isValidTopic, randomTopic, useAlerts, type BetaalAlert } from '../alerts';
import { useHomeAlertSync } from '../alerts/supabaseSync';
import { Ghost } from '../components/Ghost';
import { ItemsSection } from '../dashboard/ItemsSection';
import { RulesSection } from '../dashboard/RulesSection';
import { Timeline } from '../dashboard/Timeline';
import { LangSwitch, LANG_NAMES, useAgo, useI18n, type Lang } from '../i18n';
import { alertText } from '../lib/alertText';
import {
  acknowledgeAlert,
  getHome,
  listAlerts,
  listEventsSince,
  listMachines,
  listRules,
  listSounds,
  startOfMonth,
  startOfToday,
  tzOffsetMinutes,
  updateHome,
  watchTable,
  type AlertRow,
  type FullEventRow,
  type HomeRow,
  type MachineRow,
  type SoundRow,
  type StoredRule,
} from '../lib/data';
import {
  createPairCode,
  getOrCreateHome,
  isOnline,
  listDevices,
  pairCodeStatus,
  pairUrl,
  removeDevice,
  renameDevice,
  watchDevices,
  type DeviceRow,
} from '../lib/home';
import { supabaseConfigured } from '../lib/supabase';
import { SetupNeeded } from './SetupNeeded';

/** Fallback refresh in case a realtime message is missed. */
const POLL_MS = 20_000;

interface Pairing {
  code: string;
  expiresAt: number;
  qr: string;
}

/** Dashboard (spec 05): home overview, alerts, today, rules, devices, settings. */
export default function HomePage() {
  const { t, lang } = useI18n();
  const ago = useAgo();
  const [homeId, setHomeId] = useState<string | null>(null);
  const [home, setHome] = useState<HomeRow | null>(null);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [sounds, setSounds] = useState<SoundRow[]>([]);
  const [machines, setMachines] = useState<MachineRow[]>([]);
  const [rules, setRules] = useState<StoredRule[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [today, setToday] = useState<FullEventRow[]>([]);
  const [monthMachine, setMonthMachine] = useState<FullEventRow[]>([]);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [freshId, setFreshId] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [justPaired, setJustPaired] = useState<string | null>(null);

  const refreshDevices = useCallback(async (h: string) => {
    try {
      setDevices(await listDevices(h));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  const refreshItems = useCallback(async (h: string) => {
    const [s, m] = await Promise.all([listSounds(h), listMachines(h)]);
    setSounds(s);
    setMachines(m);
  }, []);
  const refreshRules = useCallback(async (h: string) => setRules(await listRules(h)), []);
  const refreshAlerts = useCallback(async (h: string) => setAlerts(await listAlerts(h, 40)), []);
  const refreshEvents = useCallback(async (h: string) => {
    const [d, m] = await Promise.all([listEventsSince(h, startOfToday()), listEventsSince(h, startOfMonth(), 'machine')]);
    setToday(d);
    setMonthMachine(m);
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) return;
    let stop = () => {};
    let cancelled = false;
    getOrCreateHome()
      .then((h) => {
        if (cancelled) return;
        setHomeId(h);
        const all = () =>
          Promise.all([
            getHome(h).then(setHome),
            refreshDevices(h),
            refreshItems(h),
            refreshRules(h),
            refreshAlerts(h),
            refreshEvents(h),
          ]).catch((e: Error) => setError(e.message));
        void all();
        const offs = [
          watchDevices(h, () => void refreshDevices(h), setLive),
          watchTable<FullEventRow>(h, 'events', (c) => {
            const row = c.row;
            if (c.type !== 'INSERT' || !row) return;
            setToday((prev) => [...prev.filter((e) => e.id !== row.id), row]);
            if (row.type === 'machine') setMonthMachine((prev) => [...prev.filter((e) => e.id !== row.id), row]);
            setFreshId(row.id);
            window.setTimeout(() => setFreshId((id) => (id === row.id ? null : id)), 3_000);
            void refreshDevices(h); // an event also means the sensor is alive
          }),
          watchTable<AlertRow>(h, 'alerts', (c) => {
            const row = c.row;
            if (!row) return;
            setAlerts((prev) => [row, ...prev.filter((a) => a.id !== row.id)].sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)).slice(0, 40));
          }),
          watchTable(h, 'sounds', () => void refreshItems(h)),
          watchTable(h, 'machines', () => void refreshItems(h)),
          watchTable(h, 'rules', () => void refreshRules(h)),
          watchTable(h, 'homes', () => void getHome(h).then(setHome)),
        ];
        const poll = window.setInterval(() => {
          void refreshDevices(h);
          void refreshAlerts(h);
        }, POLL_MS);
        // Day rollover and missed messages: reload everything when the tab comes back.
        const onVisible = () => {
          if (document.visibilityState === 'visible') void all();
        };
        document.addEventListener('visibilitychange', onVisible);
        stop = () => {
          offs.forEach((off) => off());
          window.clearInterval(poll);
          document.removeEventListener('visibilitychange', onVisible);
        };
      })
      .catch((e: Error) => setError(e.message));
    return () => {
      cancelled = true;
      stop();
    };
  }, [refreshDevices, refreshItems, refreshRules, refreshAlerts, refreshEvents]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, []);

  // While a QR is showing, check every 2 s whether a phone has used it; then close it.
  useEffect(() => {
    if (!pairing || !homeId) return;
    const code = pairing.code;
    const id = window.setInterval(() => {
      pairCodeStatus(code)
        .then((st) => {
          if (!st.used) return;
          const existed = devices.some((d) => d.id === st.deviceId);
          setPairing((p) => (p?.code === code ? null : p));
          const msg = t(existed ? 'reconnectedToast' : 'pairedToast', { name: st.deviceName ?? 'Betaal' });
          setJustPaired(msg);
          window.setTimeout(() => setJustPaired(null), 6_000);
          void refreshDevices(homeId);
        })
        .catch(() => {});
    }, 2_000);
    return () => window.clearInterval(id);
  }, [pairing, homeId, devices, refreshDevices, t]);

  const names = useMemo(() => {
    const n: Record<string, string> = {};
    for (const s of sounds) n[s.id] = s.name;
    for (const m of machines) n[m.id] = m.name;
    return n;
  }, [sounds, machines]);
  const ruleMap = useMemo(() => new Map(rules.map((r) => [r.rule.id, r.rule])), [rules]);

  // New alerts from the sensor flash here too; "Got it" anywhere clears them everywhere.
  const render = useCallback(
    (row: AlertRow): BetaalAlert => {
      const { message, subject } = alertText(row, ruleMap, names, lang);
      const source = devices.find((d) => d.id === row.device_id)?.name;
      // The dashboard flashes and vibrates; the Betaal that heard it does the talking.
      return { id: row.id, severity: row.severity, message, subject, createdAt: Date.parse(row.ts), speak: false, source };
    },
    [ruleMap, names, lang, devices],
  );
  useHomeAlertSync(homeId, render);

  const addBetaal = async () => {
    if (!homeId) return;
    setError('');
    try {
      const { code, expiresAt } = await createPairCode(homeId);
      const qr = await QRCode.toDataURL(pairUrl(code), { margin: 1, width: 320, color: { dark: '#0E0B1F', light: '#E9E6FF' } });
      setPairing({ code, expiresAt, qr });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const ack = async (id: string) => {
    setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, acknowledged_at: new Date().toISOString() } : a)));
    await acknowledgeAlert(id, Date.now());
  };

  if (!supabaseConfigured) return <SetupNeeded />;

  const sensors = devices.filter((d) => d.kind === 'sensor');
  const unacked = alerts.filter((a) => !a.acknowledged_at);
  const todayStart = startOfToday(now);
  const todayAlerts = alerts.filter((a) => Date.parse(a.ts) >= todayStart);
  const secondsLeft = pairing ? Math.max(0, Math.round((pairing.expiresAt - now) / 1000)) : 0;

  const qrBlock = pairing && (
    <div className="flex flex-col items-center gap-3 rounded-2xl bg-night p-5 text-center">
      <h3 className="text-xl font-bold">{t('scanTitle')}</h3>
      <img src={pairing.qr} alt={`QR ${pairing.code}`} className="h-64 w-64 rounded-xl" />
      <p className="text-ash">{t('scanHint')}</p>
      <p className="font-mono text-4xl font-bold tracking-[0.3em] text-ghost">{pairing.code}</p>
      <p className={secondsLeft > 0 ? 'text-ash' : 'font-bold text-sindoor'}>
        {secondsLeft > 0 ? t('expiresIn', { t: `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}` }) : t('expired')}
      </p>
    </div>
  );

  return (
    <main className="min-h-screen bg-night px-4 py-6 font-body text-mist">
      <div className="mx-auto flex max-w-[960px] flex-col gap-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Ghost size={64} mood={live ? 'awake' : 'sleep'} />
            <div>
              <h1 className="font-heading text-3xl font-bold text-ghost">{home?.name ?? 'Betaal'}</h1>
              <p className="text-sm text-ash">{t('tagline')}</p>
              <p className="text-sm text-ash">{live ? t('liveOn') : t('connecting')}</p>
            </div>
          </div>
          <LangSwitch />
        </header>

        {justPaired && (
          <p role="status" className="rounded-xl bg-jade/20 p-3 font-bold text-jade">
            {justPaired}
          </p>
        )}

        {/* Unacknowledged alerts */}
        {unacked.length > 0 && (
          <section className="flex flex-col gap-2 rounded-2xl border-2 border-diya bg-dusk p-4" aria-live="polite">
            <h2 className="text-lg font-bold text-diya">⚠ {t('unackBanner', { n: unacked.length })}</h2>
            {unacked.slice(0, 5).map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-night px-4 py-3">
                <span>
                  <span className="mr-2 text-sm font-bold text-ash">{t(`sev_${a.severity}`)}</span>
                  <span className="text-lg font-bold">{alertText(a, ruleMap, names, lang).message}</span>
                  <span className="ml-2 text-sm text-ash">{ago(Date.parse(a.ts), now)}</span>
                </span>
                <button type="button" onClick={() => void ack(a.id)} className="h-11 rounded-xl bg-ghost px-4 font-bold text-night">
                  {t('gotIt')}
                </button>
              </div>
            ))}
          </section>
        )}

        {/* First run */}
        {homeId && sensors.length === 0 && (
          <section className="flex flex-col gap-4 rounded-2xl bg-dusk p-5">
            <h2 className="font-heading text-2xl font-bold text-ghost">{t('firstRunTitle')}</h2>
            <ol className="grid gap-3 sm:grid-cols-3">
              {(['firstRun1', 'firstRun2', 'firstRun3'] as const).map((k, i) => (
                <li key={k} className="flex items-center gap-3 rounded-xl bg-night p-4 text-lg">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ghost font-bold text-night">{i + 1}</span>
                  {t(k)}
                </li>
              ))}
            </ol>
            {pairing ? (
              qrBlock
            ) : (
              <button type="button" onClick={() => void addBetaal()} className="h-14 self-start rounded-xl bg-ghost px-6 text-lg font-bold text-night">
                {t('showQr')}
              </button>
            )}
          </section>
        )}

        {sensors.length > 0 && (
          <ItemsSection
            sounds={sounds}
            machines={machines}
            devices={devices}
            today={today}
            monthMachine={monthMachine}
            tariff={home?.tariff_per_kwh ?? 7}
            now={now}
            tz={tzOffsetMinutes(now)}
            onChanged={() => homeId && void refreshItems(homeId)}
          />
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <Timeline events={today} alerts={todayAlerts} names={names} rules={ruleMap} freshId={freshId} />
          {homeId && (
            <RulesSection homeId={homeId} rules={rules} sounds={sounds} machines={machines} names={names} onChanged={() => void refreshRules(homeId)} />
          )}
        </div>

        <AlertHistory alerts={alerts} names={names} ruleMap={ruleMap} now={now} onAck={ack} />

        {sensors.length > 0 && (
          <DevicesSection
            sensors={sensors}
            now={now}
            onAdd={() => void addBetaal()}
            qr={qrBlock}
            onChanged={() => homeId && void refreshDevices(homeId)}
            onError={setError}
          />
        )}

        {home && <SettingsSection home={home} onSaved={() => void getHome(home.id).then(setHome)} />}

        {error && (
          <p role="alert" className="rounded-xl bg-sindoor/20 p-3 text-mist">
            {error}
          </p>
        )}

        <nav className="flex flex-wrap gap-4 text-ash">
          <Link to="/s" className="underline">
            {t('sensorPhone')}
          </Link>
          <Link to="/spike" className="underline">
            {t('testPage')}
          </Link>
          <a href="?demo=alerts" className="underline">
            {t('alertDemo')}
          </a>
        </nav>
        <p className="text-xs text-ash/60">Build {__BUILD_ID__}</p>
      </div>
    </main>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function AlertHistory({
  alerts,
  names,
  ruleMap,
  now,
  onAck,
}: {
  alerts: AlertRow[];
  names: Record<string, string>;
  ruleMap: Map<string, import('@betaal/core').Rule>;
  now: number;
  onAck: (id: string) => Promise<void>;
}) {
  const { t, lang } = useI18n();
  const ago = useAgo();
  const COLOR: Record<AlertRow['severity'], string> = { critical: 'bg-sindoor', warning: 'bg-diya', info: 'bg-jade', success: 'bg-jade' };
  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-dusk p-5" aria-labelledby="alerts-h">
      <h2 id="alerts-h" className="text-xl font-bold">
        {t('alertsTitle')}
      </h2>
      {alerts.length === 0 && <p className="text-ash">{t('alertsEmpty')}</p>}
      <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto pr-1">
        {alerts.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-night px-4 py-3">
            <span className="flex items-center gap-3">
              <span className={`rounded px-2 py-0.5 text-xs font-bold text-night ${COLOR[a.severity]}`}>{t(`sev_${a.severity}`)}</span>
              <span>
                <span className="font-bold">{alertText(a, ruleMap, names, lang).message}</span>
                <span className="block text-sm text-ash">
                  {new Date(a.ts).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}
                  {a.acknowledged_at ? ` · ${t('acknowledgedAt', { ago: ago(Date.parse(a.acknowledged_at), now) })}` : ''}
                </span>
              </span>
            </span>
            {!a.acknowledged_at && (
              <button type="button" onClick={() => void onAck(a.id)} className="h-11 rounded-xl bg-ghost px-4 font-bold text-night">
                {t('gotIt')}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function DevicesSection({
  sensors,
  now,
  onAdd,
  qr,
  onChanged,
  onError,
}: {
  sensors: DeviceRow[];
  now: number;
  onAdd: () => void;
  qr: React.ReactNode;
  onChanged: () => void;
  onError: (m: string) => void;
}) {
  const { t } = useI18n();
  const ago = useAgo();
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const act = async (fn: () => Promise<void>) => {
    try {
      await fn();
      onChanged();
    } catch (e) {
      onError((e as Error).message);
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-dusk p-5" aria-labelledby="dev-h">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="dev-h" className="text-xl font-bold">
          {t('devicesTitle')}
        </h2>
        <button type="button" onClick={onAdd} className="h-11 rounded-xl bg-ghost px-4 font-bold text-night">
          {t('addBetaal')}
        </button>
      </div>
      {qr}
      <ul className="flex flex-col gap-2">
        {sensors.map((d) => {
          const online = isOnline(d.last_seen, now);
          return (
            <li key={d.id} className="flex flex-col gap-3 rounded-xl bg-night px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                {editing?.id === d.id ? (
                  <form
                    className="flex flex-1 gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act(async () => {
                        await renameDevice(editing.id, editing.name);
                        setEditing(null);
                      });
                    }}
                  >
                    <input
                      autoFocus
                      value={editing.name}
                      maxLength={40}
                      aria-label={t('newName', { name: d.name })}
                      onChange={(e) => setEditing({ id: d.id, name: e.target.value })}
                      className="h-11 min-w-0 flex-1 rounded-lg bg-dusk px-3 text-mist"
                    />
                    <button type="submit" disabled={!editing.name.trim()} className="h-11 rounded-lg bg-ghost px-3 font-bold text-night disabled:opacity-40">
                      {t('save')}
                    </button>
                    <button type="button" onClick={() => setEditing(null)} className="h-11 rounded-lg border border-ash px-3">
                      {t('cancel')}
                    </button>
                  </form>
                ) : (
                  <span className="flex flex-col">
                    <span className="font-bold">{d.name}</span>
                    <span className="text-sm text-ash">{t('lastSeen', { ago: ago(Date.parse(d.last_seen), now) })}</span>
                  </span>
                )}
                {editing?.id !== d.id && (
                  <span className={`flex items-center gap-2 font-bold ${online ? 'text-jade' : 'text-ash'}`}>
                    <span aria-hidden="true" className={`h-3 w-3 rounded-full ${online ? 'bg-jade' : 'bg-ash'}`} />
                    {online ? t('online') : t('offline')}
                  </span>
                )}
              </div>
              {confirmRemove === d.id ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm">{t('removeConfirm', { name: d.name })}</span>
                  <button
                    type="button"
                    onClick={() =>
                      void act(async () => {
                        await removeDevice(d.id);
                        setConfirmRemove(null);
                      })
                    }
                    className="h-11 rounded-lg bg-sindoor px-3 font-bold text-night"
                  >
                    {t('remove')}
                  </button>
                  <button type="button" onClick={() => setConfirmRemove(null)} className="h-11 rounded-lg border border-ash px-3">
                    {t('cancel')}
                  </button>
                </div>
              ) : (
                editing?.id !== d.id && (
                  <div className="flex gap-4 text-sm text-ash">
                    <button type="button" onClick={() => setEditing({ id: d.id, name: d.name })} className="h-11 underline">
                      {t('rename')}
                    </button>
                    <button type="button" onClick={() => setConfirmRemove(d.id)} className="h-11 underline">
                      {t('remove')}
                    </button>
                  </div>
                )
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function SettingsSection({ home, onSaved }: { home: HomeRow; onSaved: () => void }) {
  const { t } = useI18n();
  const { settings, updateSettings } = useAlerts();
  const [name, setName] = useState(home.name);
  const [tariff, setTariff] = useState(String(home.tariff_per_kwh));
  const [topic, setTopic] = useState(home.ntfy_topic ?? '');
  const [alertLang, setAlertLang] = useState<Lang>(home.lang);
  const [msg, setMsg] = useState('');

  const topicOk = topic === '' || isValidTopic(topic);
  const tariffNum = Number(tariff);
  const valid = name.trim().length > 0 && topicOk && Number.isFinite(tariffNum) && tariffNum >= 0 && tariffNum <= 100;

  const save = async () => {
    setMsg('');
    try {
      await updateHome(home.id, { name: name.trim(), tariff_per_kwh: tariffNum, ntfy_topic: topic || null, lang: alertLang });
      setMsg(t('saved'));
      onSaved();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const field = 'h-12 rounded-xl bg-night px-3 text-mist';
  return (
    <section className="flex flex-col gap-4 rounded-2xl bg-dusk p-5" aria-labelledby="set-h">
      <h2 id="set-h" className="text-xl font-bold">
        {t('settingsTitle')}
      </h2>
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-ash">{t('homeName')}</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={field} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ash">{t('tariff')}</span>
          <input type="number" step="0.1" min={0} max={100} value={tariff} onChange={(e) => setTariff(e.target.value)} className={field} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ash">{t('alertLang')}</span>
          <select value={alertLang} onChange={(e) => setAlertLang(e.target.value as Lang)} className={field}>
            {(['en', 'hi', 'kn'] as const).map((l) => (
              <option key={l} value={l}>
                {LANG_NAMES[l]}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-col gap-1">
          <label htmlFor="ntfy" className="text-ash">
            {t('ntfyTopic')}
          </label>
          <div className="flex gap-2">
            <input
              id="ntfy"
              value={topic}
              onChange={(e) => setTopic(e.target.value.trim())}
              className={`${field} min-w-0 flex-1 font-mono ${topicOk ? '' : 'ring-2 ring-sindoor'}`}
            />
            <button type="button" onClick={() => setTopic(randomTopic())} className="h-12 rounded-xl border border-ash/40 px-3 text-sm">
              {t('newTopic')}
            </button>
          </div>
          <span className="text-sm text-ash">{t('ntfyHelp')}</span>
        </div>
        <div className="flex items-center gap-3 sm:col-span-2">
          <button type="submit" disabled={!valid} className="h-12 rounded-xl bg-ghost px-6 font-bold text-night disabled:opacity-40">
            {t('save')}
          </button>
          {msg && (
            <span role="status" className="font-bold text-jade">
              {msg}
            </span>
          )}
        </div>
      </form>
      <label className="flex items-center justify-between gap-3 border-t border-ash/20 pt-4">
        <span>
          <span className="block font-bold">{t('silentMode')}</span>
          <span className="text-sm text-ash">{t('silentHelp')}</span>
        </span>
        <input type="checkbox" className="h-7 w-7" checked={settings.silent} onChange={(e) => updateSettings({ silent: e.target.checked })} />
      </label>
    </section>
  );
}
