import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { alertMessage } from '@betaal/core';
import { useAlerts, type BetaalAlert } from '../alerts';
import { useHomeAlertSync } from '../alerts/supabaseSync';
import { Ghost } from '../components/Ghost';
import { LANG_NAMES, LangSwitch, useAgo, useDuration, useI18n, VOICE, type Key } from '../i18n';
import { getSpeechStatus, hasVoiceFor, onSpeechStatus, retryBlockedSpeech, unlockSpeech, type SpeechStatus } from '../alerts/speak';
import { alertText, itemIdOf, severityFor } from '../lib/alertText';
import {
  deleteMachine,
  deleteRule,
  deleteSound,
  getHome,
  listEventsSince,
  listMachines,
  listRules,
  listSounds,
  saveMachine,
  saveSound,
  startOfToday,
  updateSound,
  watchTable,
  type FullEventRow,
  type HomeRow,
  type MachineRow,
  type SoundRow,
  type StoredRule,
} from '../lib/data';
import { forgetSensor, joinHome, listDevices, removeDevice, savedSensor, startHeartbeat, type DeviceRow, type HeartbeatStatus, type SensorIdentity } from '../lib/home';
import { clearOutbox, pendingCount, queue, startOutbox } from '../lib/outbox';
import { supabaseConfigured } from '../lib/supabase';
import { prototypeFrom, thresholdsFrom, useDetector, type DetectorMachine, type DetectorOutput, type DetectorSound } from '../sensor/useDetector';
import { useEngine, type EngineHit } from '../sensor/useEngine';
import { SetupNeeded } from './SetupNeeded';

const ERR_KEY: Record<string, Key> = {
  invalid: 'err_invalid',
  used: 'err_used',
  expired: 'err_expired',
  auth: 'err_auth',
  unknown: 'err_unknown',
};

/**
 * /s: pairs this phone (?pair=CODE), then becomes the sensor screen.
 * Scanning a new code on an already-paired phone reconnects the same device.
 */
export default function SensorPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { t } = useI18n();
  const [identity, setIdentity] = useState<SensorIdentity | null>(() => savedSensor());
  const [code, setCode] = useState(() => (params.get('pair') ?? '').toUpperCase());
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const autoRepairDone = useRef(false);

  // Already paired and opened from a new QR: reconnect with that code (same device, same name).
  useEffect(() => {
    const pairCode = params.get('pair');
    if (!supabaseConfigured || !identity || !pairCode || autoRepairDone.current) return;
    autoRepairDone.current = true;
    setBusy(true);
    void joinHome(pairCode.trim().toUpperCase(), '').then((result) => {
      setBusy(false);
      navigate('/s', { replace: true });
      if ('error' in result) {
        setNote(t('keptPairing', { why: t(ERR_KEY[result.error] ?? 'err_unknown') }));
        return;
      }
      setIdentity(result);
      setNote(t('reconnectedAs', { name: result.name }));
    });
  }, [identity, params, navigate, t]);

  if (!supabaseConfigured) return <SetupNeeded />;

  const pair = async () => {
    setBusy(true);
    setError('');
    const result = await joinHome(code.trim().toUpperCase(), name.trim());
    setBusy(false);
    if ('error' in result) {
      setError(t(ERR_KEY[result.error] ?? 'err_unknown'));
      return;
    }
    setIdentity(result);
    navigate('/s', { replace: true });
  };

  const resetLocal = async () => {
    await clearOutbox();
    forgetSensor();
    setIdentity(null);
    setNote('');
    setCode('');
  };

  if (!identity) {
    return (
      <main className="min-h-screen bg-night px-5 py-8 font-body text-mist">
        <div className="mx-auto flex max-w-md flex-col gap-4">
          <div className="flex justify-end">
            <LangSwitch />
          </div>
          <div className="flex justify-center">
            <Ghost size={120} mood="sleep" />
          </div>
          <h1 className="font-heading text-3xl font-bold text-ghost">{t('makeBetaal')}</h1>
          <p className="text-ash">{t('pairHelp')}</p>
          <label className="flex flex-col gap-1">
            <span className="text-ash">{t('pairingCode')}</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              maxLength={6}
              autoCapitalize="characters"
              className="h-14 rounded-xl bg-dusk px-4 font-mono text-3xl tracking-[0.3em] text-mist"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-ash">{t('phoneName')}</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('phoneNamePh')}
              maxLength={40}
              className="h-12 rounded-xl bg-dusk px-4 text-mist placeholder:text-ash/60"
            />
          </label>
          <button type="button" disabled={busy || code.trim().length !== 6} onClick={() => void pair()} className="h-14 rounded-xl bg-ghost text-xl font-bold text-night disabled:opacity-40">
            {busy ? t('pairing') : t('pairBtn')}
          </button>
          {error && (
            <p role="alert" className="rounded-xl bg-sindoor/20 p-3">
              {error}
            </p>
          )}
        </div>
      </main>
    );
  }

  return <SensorScreen key={identity.deviceId} identity={identity} busy={busy} note={note} onReset={resetLocal} />;
}

// ─────────────────────────────────────────────────────────────────────────────

type Panel = 'none' | 'teach' | 'calibrate' | 'settings';

function SensorScreen({ identity, busy, note, onReset }: { identity: SensorIdentity; busy: boolean; note: string; onReset: () => Promise<void> }) {
  const { t, lang, setLang } = useI18n();
  const ago = useAgo();
  const dur = useDuration();
  const { raise, settings, updateSettings, enableTorch } = useAlerts();

  const [home, setHome] = useState<HomeRow | null>(null);
  const [allSounds, setAllSounds] = useState<SoundRow[]>([]);
  const [allMachines, setAllMachines] = useState<MachineRow[]>([]);
  const [rules, setRules] = useState<StoredRule[]>([]);
  const [today, setToday] = useState<FullEventRow[]>([]);
  const [loadError, setLoadError] = useState('');
  const [beat, setBeat] = useState<HeartbeatStatus | null>(null);
  const [pending, setPending] = useState(0);
  const [panel, setPanel] = useState<Panel>('none');
  const [now, setNow] = useState(Date.now());
  const [toast, setToast] = useState('');
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [speech, setSpeech] = useState<SpeechStatus>(getSpeechStatus);
  useEffect(() => onSpeechStatus(setSpeech), []);

  // ── Load + live updates ────────────────────────────────────────────────────
  const reloadItems = useCallback(async () => {
    try {
      const [s, m] = await Promise.all([listSounds(identity.homeId), listMachines(identity.homeId)]);
      setAllSounds(s);
      setAllMachines(m);
      setLoadError('');
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [identity.homeId]);

  const reloadRules = useCallback(async () => {
    try {
      setRules(await listRules(identity.homeId));
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [identity.homeId]);

  useEffect(() => {
    const h = identity.homeId;
    getHome(h)
      .then(setHome)
      .catch((e: Error) => setLoadError(e.message));
    void reloadItems();
    void reloadRules();
    listDevices(h).then(setDevices).catch(() => {});
    listEventsSince(h, startOfToday())
      .then((rows) => setToday(rows.filter((r) => r.device_id === identity.deviceId)))
      .catch(() => {});
    const offs = [
      watchTable<SoundRow>(h, 'sounds', () => void reloadItems()),
      watchTable<MachineRow>(h, 'machines', () => void reloadItems()),
      watchTable(h, 'rules', () => void reloadRules()),
      watchTable<HomeRow>(h, 'homes', () => void getHome(h).then(setHome).catch(() => {})),
    ];
    // Fallback in case a realtime message is missed.
    const poll = window.setInterval(() => {
      void reloadItems();
      void reloadRules();
    }, 60_000);
    return () => {
      offs.forEach((off) => off());
      window.clearInterval(poll);
    };
  }, [identity.homeId, identity.deviceId, reloadItems, reloadRules]);

  // The home's alert language and push topic apply to this phone unless it chose its own language.
  useEffect(() => {
    if (!home) return;
    if (localStorage.getItem('betaal.langManual') !== '1' && home.lang !== lang) setLang(home.lang);
    updateSettings({ ntfyTopic: home.ntfy_topic ?? '' });
  }, [home]); // eslint-disable-line react-hooks/exhaustive-deps

  // Heartbeat + outbox
  useEffect(() => {
    const stopBeat = startHeartbeat(identity.deviceId, setBeat);
    const stopOutbox = startOutbox();
    const id = window.setInterval(() => {
      void pendingCount().then(setPending);
      setNow(Date.now());
    }, 2_000);
    return () => {
      stopBeat();
      stopOutbox();
      window.clearInterval(id);
    };
  }, [identity.deviceId]);

  // ── Derived ────────────────────────────────────────────────────────────────
  const mySounds = useMemo(() => allSounds.filter((s) => s.device_id === identity.deviceId), [allSounds, identity.deviceId]);
  const myMachines = useMemo(() => allMachines.filter((m) => m.device_id === identity.deviceId), [allMachines, identity.deviceId]);
  const names = useMemo(() => {
    const n: Record<string, string> = {};
    for (const s of allSounds) n[s.id] = s.name;
    for (const m of allMachines) n[m.id] = m.name;
    return n;
  }, [allSounds, allMachines]);
  const ruleMap = useMemo(() => new Map(rules.map((r) => [r.rule.id, r.rule])), [rules]);
  const myRules = useMemo(() => {
    const mine = new Set([...mySounds.map((s) => s.id), ...myMachines.map((m) => m.id)]);
    return rules.map((r) => r.rule).filter((r) => mine.has(itemIdOf(r)));
  }, [rules, mySounds, myMachines]);

  const detSounds = useMemo<DetectorSound[]>(
    () => mySounds.map((s) => ({ id: s.id, name: s.name, mean: s.mean, threshold: s.threshold, cooldownMs: s.cooldown_ms })),
    [mySounds],
  );
  const detMachines = useMemo<DetectorMachine[]>(
    () =>
      myMachines
        .filter((m) => m.on_threshold !== null && m.off_threshold !== null)
        .map((m) => ({ id: m.id, name: m.name, on: m.on_threshold!, off: m.off_threshold! })),
    [myMachines],
  );

  // ── Alerts from the engine ─────────────────────────────────────────────────
  const namesRef = useRef(names);
  namesRef.current = names;
  const langRef = useRef(lang);
  langRef.current = lang;

  const onAlerts = useCallback(
    (hits: EngineHit[]) => {
      for (const { alert, rule } of hits) {
        const id = crypto.randomUUID();
        const severity = severityFor(rule);
        const message = alertMessage(alert, rule, namesRef.current, langRef.current);
        void queue('alerts', {
          id,
          home_id: identity.homeId,
          rule_id: rule.id,
          device_id: identity.deviceId,
          kind: alert.kind,
          severity,
          message,
          data: alert.data,
          ts: new Date(alert.ts).toISOString(),
        });
        raise({
          id,
          severity,
          message,
          subject: namesRef.current[itemIdOf(rule)],
          createdAt: alert.ts,
          speak: true, // this phone heard it
          spokenEn: alertMessage(alert, rule, namesRef.current, 'en'),
          source: identity.name,
        });
      }
    },
    [identity.homeId, identity.deviceId, identity.name, raise],
  );

  const engine = useEngine(identity.deviceId, myRules, onAlerts);

  const onEvent = useCallback(
    (e: DetectorOutput) => {
      const row: FullEventRow = {
        id: crypto.randomUUID(),
        device_id: identity.deviceId,
        type: e.kind === 'sound' ? 'sound' : 'machine',
        ref_id: e.kind === 'sound' ? e.soundId : e.machineId,
        state: e.kind === 'sound' ? null : e.state,
        confidence: e.kind === 'sound' ? e.confidence : null,
        ts: new Date(e.ts).toISOString(),
      };
      void queue('events', { ...row, home_id: identity.homeId });
      setToday((prev) => [...prev, row]);
      engine.feed({ ...e, deviceId: identity.deviceId });
    },
    [identity.deviceId, identity.homeId, engine],
  );

  const det = useDetector(detSounds, detMachines, onEvent);

  // Remote alerts (other phones) and "Got it" from the dashboard
  const renderRemote = useCallback(
    (row: Parameters<typeof alertText>[0]): BetaalAlert => {
      const { message, subject } = alertText(row, ruleMap, names, lang);
      const mine = row.device_id === identity.deviceId;
      const source = devices.find((d) => d.id === row.device_id)?.name;
      const en = alertText(row, ruleMap, names, 'en').message;
      return { id: row.id, severity: row.severity, message, subject, createdAt: Date.parse(row.ts), speak: mine, spokenEn: en, source };
    },
    [ruleMap, names, lang, identity.deviceId, devices],
  );
  useHomeAlertSync(identity.homeId, renderRemote);

  // ── Wake lock + charging ───────────────────────────────────────────────────
  const wakeRef = useRef<WakeLockSentinel | null>(null);
  const [wakeLost, setWakeLost] = useState(false);
  const [charging, setCharging] = useState<boolean | null>(null);
  const listening = det.status === 'listening';

  const acquireWake = useCallback(async () => {
    if (!('wakeLock' in navigator)) return;
    try {
      const s = await navigator.wakeLock.request('screen');
      wakeRef.current = s;
      setWakeLost(false);
      s.addEventListener('release', () => {
        if (wakeRef.current === s) setWakeLost(true);
      });
    } catch {
      setWakeLost(true);
    }
  }, []);

  useEffect(() => {
    if (!listening) {
      const s = wakeRef.current;
      wakeRef.current = null;
      setWakeLost(false);
      void s?.release().catch(() => {});
      return;
    }
    void acquireWake();
    const onVis = () => {
      if (document.visibilityState === 'visible') void acquireWake();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [listening, acquireWake]);

  useEffect(() => {
    type Battery = EventTarget & { charging: boolean };
    const nav = navigator as Navigator & { getBattery?: () => Promise<Battery> };
    if (!nav.getBattery) return;
    let battery: Battery | null = null;
    const update = () => battery && setCharging(battery.charging);
    void nav.getBattery().then((b) => {
      battery = b;
      update();
      b.addEventListener('chargingchange', update);
    });
    return () => battery?.removeEventListener('chargingchange', update);
  }, []);

  // ── Today per item ─────────────────────────────────────────────────────────
  const soundStats = useMemo(() => {
    const out: Record<string, { count: number; last: number | null }> = {};
    for (const e of today) {
      if (e.type !== 'sound') continue;
      const s = (out[e.ref_id] ??= { count: 0, last: null });
      s.count++;
      s.last = Date.parse(e.ts);
    }
    return out;
  }, [today]);

  const machineState = (m: MachineRow): { state: 'RUNNING' | 'IDLE'; since: number | null } => {
    const live = det.machineLive[m.id];
    if (live) return live;
    const start = engine.runStart(m.id);
    if (start !== null) return { state: 'RUNNING', since: start };
    const lastEv = [...today].reverse().find((e) => e.type === 'machine' && e.ref_id === m.id);
    return { state: lastEv?.state === 'RUNNING' ? 'RUNNING' : 'IDLE', since: lastEv ? Date.parse(lastEv.ts) : null };
  };

  const heardRecently = det.lastHeard && now - det.lastHeard.at < 4_000 ? det.lastHeard : null;
  const removed = beat !== null && !beat.ok && beat.lost;

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 6_000);
  };

  const changeSensitivity = async (s: SoundRow, delta: number) => {
    const threshold = Math.round(Math.min(0.97, Math.max(0.5, s.threshold + delta)) * 1000) / 1000;
    setAllSounds((prev) => prev.map((x) => (x.id === s.id ? { ...x, threshold } : x)));
    try {
      await updateSound(s.id, { threshold });
    } catch (e) {
      showToast(t('saveFailed', { msg: (e as Error).message }));
    }
  };

  const removeItem = async (id: string, kind: 'sound' | 'machine') => {
    try {
      for (const r of rules) if (itemIdOf(r.rule) === id) await deleteRule(r.rule.id);
      if (kind === 'sound') await deleteSound(id);
      else {
        await deleteMachine(id);
        det.resetMachine(id);
      }
      await reloadItems();
      await reloadRules();
    } catch (e) {
      showToast(t('saveFailed', { msg: (e as Error).message }));
    }
  };

  const micMessage =
    det.error === 'mic-denied' ? t('micDenied') : det.error === 'no-mic' ? t('noMic') : det.error ? t('micError', { msg: det.error }) : '';

  if (removed) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-night px-5 text-center font-body text-mist">
        <Ghost size={120} mood="sleep" />
        <p className="font-heading text-5xl font-bold text-sindoor">{t('removedTitle')}</p>
        <p className="max-w-sm text-ash">{t('removedHelp')}</p>
        <button type="button" onClick={() => void onReset()} className="h-14 rounded-xl bg-ghost px-6 text-lg font-bold text-night">
          {t('pairAgain')}
        </button>
      </main>
    );
  }

  const hasItems = mySounds.length + myMachines.length > 0;

  return (
    <main className="min-h-screen bg-night px-4 pb-10 pt-4 font-body text-mist">
      <div className="mx-auto flex max-w-xl flex-col gap-4">
        <header className="flex items-center justify-between gap-2">
          <p className="text-lg font-bold text-ash">{identity.name}</p>
          <button
            type="button"
            onClick={() => setPanel(panel === 'settings' ? 'none' : 'settings')}
            aria-expanded={panel === 'settings'}
            className="h-11 rounded-xl border border-ash/40 px-4 text-ash"
          >
            ⚙ {t('settings')}
          </button>
        </header>

        {/* Banners */}
        {listening && wakeLost && (
          <button type="button" onClick={() => void acquireWake()} className="rounded-xl bg-diya p-3 text-left font-bold text-night">
            ⚠ {t('wakeLost')}
          </button>
        )}
        {charging === false && <p className="rounded-xl bg-diya/20 p-3 font-bold text-diya">🔌 {t('notCharging')}</p>}
        {speech === 'blocked' && !settings.silent && (
          <button type="button" onClick={() => retryBlockedSpeech(VOICE[lang])} className="rounded-xl bg-sindoor p-3 text-left font-bold text-night">
            {t('voiceBlocked')}
          </button>
        )}
        {beat && !beat.ok && <p className="rounded-xl bg-sindoor/20 p-3 font-bold">⚠ {t('heartbeatFail', { msg: beat.message })}</p>}
        {(note || busy) && (
          <p role="status" className="rounded-xl bg-dusk px-4 py-2 font-bold text-jade">
            {busy ? t('reconnecting') : note}
          </p>
        )}
        {toast && (
          <p role="status" className="rounded-xl bg-jade/20 p-3 font-bold text-jade">
            {toast}
          </p>
        )}
        {loadError && <p className="rounded-xl bg-sindoor/20 p-3">{loadError}</p>}

        {/* Big status */}
        <section className="flex flex-col items-center gap-2 py-4 text-center" aria-live="polite">
          <Ghost size={170} mood={heardRecently ? 'heard' : listening ? 'awake' : 'sleep'} />
          <p className={`font-heading text-6xl font-bold ${listening ? 'text-ghost' : 'text-ash'}`}>
            {listening ? (heardRecently ? t('heard', { name: names[heardRecently.id] ?? '' }) : t('listening')) : t('paused')}
          </p>
          {listening && !det.bgReady && <p className="text-ash">{t('learningRoom')}</p>}
          {listening && (
            <div className="h-2 w-48 overflow-hidden rounded-full bg-dusk" aria-hidden="true">
              <div className="h-full bg-ghost transition-[width] duration-200" style={{ width: `${Math.round(det.level * 100)}%` }} />
            </div>
          )}
          {det.modelState === 'loading' && <p className="text-ash">{t('loadingModel', { pct: Math.round((det.modelProgress ?? 0) * 100) })}</p>}
          {det.modelState === 'error' && <p className="rounded-xl bg-sindoor/20 p-3">{t('modelFailed', { msg: det.modelError ?? '' })}</p>}
          {micMessage && (
            <p role="alert" className="rounded-xl bg-sindoor/20 p-3">
              {micMessage}
            </p>
          )}
          {listening ? (
            <button type="button" onClick={det.stop} className="mt-2 h-12 rounded-xl border-2 border-ash px-6 text-lg font-bold text-ash">
              {t('stopListening')}
            </button>
          ) : (
            <button
              type="button"
              disabled={det.modelState !== 'ready' || det.status === 'starting'}
              onClick={() => {
                // Inside the tap: lets this phone speak later alerts without a tap (Android Chrome rule).
                unlockSpeech(t('voiceHello'), VOICE[lang]);
                void det.start();
              }}
              className="mt-2 h-16 w-full max-w-sm rounded-2xl bg-ghost text-2xl font-bold text-night disabled:opacity-40"
            >
              {det.status === 'starting' ? t('starting') : t('startListening')}
            </button>
          )}
          {listening && <p className="max-w-sm text-sm text-ash">{t('keepOpen')}</p>}
        </section>

        {/* Items */}
        <section className="flex flex-col gap-3">
          {!hasItems && <p className="rounded-2xl bg-dusk p-4 text-ash">{t('nothingTaught')}</p>}
          {mySounds.map((s) => {
            const st = soundStats[s.id];
            const sim = det.sims[s.id];
            const isHeard = heardRecently?.id === s.id;
            return (
              <article key={s.id} className={`rounded-2xl p-4 transition-colors ${isHeard ? 'bg-ghost/25' : 'bg-dusk'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-2xl font-bold">🔔 {s.name}</h3>
                    <p className="text-ash">
                      {st?.last ? t('lastHeard', { ago: ago(st.last, now) }) : t('neverHeard')} · {t('heardToday', { n: st?.count ?? 0 })}
                    </p>
                  </div>
                  {listening && sim !== undefined && (
                    <span className="whitespace-nowrap text-sm text-ash">{t('match', { pct: Math.max(0, Math.round(sim * 100)) })}</span>
                  )}
                </div>
                {listening && sim !== undefined && (
                  <div className="relative mt-2 h-2 rounded-full bg-night" aria-hidden="true">
                    <div className="h-full rounded-full bg-ghost/70" style={{ width: `${Math.max(0, Math.min(100, sim * 100))}%` }} />
                    <div className="absolute top-[-3px] h-[14px] w-[3px] bg-diya" style={{ left: `${s.threshold * 100}%` }} />
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-ash">{t('sensitivity')}:</span>
                  <button type="button" onClick={() => void changeSensitivity(s, -0.02)} className="h-11 rounded-lg border border-ash/40 px-3">
                    {t('moreSensitive')}
                  </button>
                  <button type="button" onClick={() => void changeSensitivity(s, 0.02)} className="h-11 rounded-lg border border-ash/40 px-3">
                    {t('lessSensitive')}
                  </button>
                  <ConfirmDelete label={t('confirmDeleteItem', { name: s.name })} onConfirm={() => void removeItem(s.id, 'sound')} />
                </div>
              </article>
            );
          })}
          {myMachines.map((m) => {
            const st = machineState(m);
            const run = st.state === 'RUNNING';
            return (
              <article key={m.id} className="rounded-2xl bg-dusk p-4">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-2xl font-bold">⚙ {m.name}</h3>
                  <span className={`whitespace-nowrap rounded-full px-3 py-1 text-lg font-bold ${run ? 'bg-diya text-night' : 'bg-night text-ash'}`}>
                    {run ? `▶ ${t('running')}` : `■ ${t('idle')}`}
                  </span>
                </div>
                {st.since && <p className="text-ash">{t('forDuration', { d: dur(now - st.since) })}</p>}
                <div className="mt-2 flex justify-end">
                  <ConfirmDelete label={t('confirmDeleteItem', { name: m.name })} onConfirm={() => void removeItem(m.id, 'machine')} />
                </div>
              </article>
            );
          })}
        </section>

        {/* Actions */}
        <section className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setPanel('teach')}
            disabled={!listening}
            className="h-16 rounded-2xl border-2 border-ghost text-lg font-bold text-ghost disabled:opacity-40"
          >
            🎙 {t('teachSound')}
          </button>
          <button
            type="button"
            onClick={() => setPanel('calibrate')}
            disabled={!listening}
            className="h-16 rounded-2xl border-2 border-ghost text-lg font-bold text-ghost disabled:opacity-40"
          >
            📳 {t('calibrateMachine')}
          </button>
          {!listening && <p className="col-span-2 text-center text-sm text-ash">{t('needListening')}</p>}
        </section>

        {panel === 'teach' && (
          <TeachPanel
            capture={det.captureSample}
            onClose={() => setPanel('none')}
            onSave={async (soundName, samples) => {
              const { mean, threshold } = prototypeFrom(samples);
              await saveSound({
                id: crypto.randomUUID(),
                home_id: identity.homeId,
                device_id: identity.deviceId,
                name: soundName,
                mean,
                threshold,
                cooldown_ms: 3000,
              });
              await reloadItems();
              setPanel('none');
              showToast(t('teachSaved', { name: soundName }));
            }}
          />
        )}
        {panel === 'calibrate' && (
          <CalibratePanel
            motion={det.motion}
            rms={det.rms}
            startMotion={det.startMotion}
            measure={det.captureVibration}
            onClose={() => setPanel('none')}
            onSave={async (machineName, th) => {
              await saveMachine({
                id: crypto.randomUUID(),
                home_id: identity.homeId,
                device_id: identity.deviceId,
                name: machineName,
                rated_watts: null,
                on_threshold: th.on,
                off_threshold: th.off,
              });
              await reloadItems();
              setPanel('none');
              showToast(t('calibSaved', { name: machineName }));
            }}
          />
        )}
        {panel === 'settings' && (
          <section className="flex flex-col gap-4 rounded-2xl bg-dusk p-4">
            <h2 className="text-xl font-bold">{t('settings')}</h2>
            <div className="flex flex-col gap-1">
              <span className="text-ash">{t('language')}</span>
              <LangSwitch />
            </div>
            <label className="flex items-center justify-between gap-3">
              <span>
                <span className="block font-bold">{t('silentMode')}</span>
                <span className="text-sm text-ash">{t('silentHelp')}</span>
              </span>
              <input type="checkbox" className="h-7 w-7" checked={settings.silent} onChange={(e) => updateSettings({ silent: e.target.checked })} />
            </label>
            <div className="flex items-center justify-between gap-3">
              <span className="font-bold">{t('flashlight')}</span>
              {settings.torch === 'on' ? (
                <span className="font-bold text-jade">{t('torchOn')}</span>
              ) : settings.torch === 'unavailable' ? (
                <span className="text-ash">{t('torchUnavailable')}</span>
              ) : (
                <button type="button" onClick={() => void enableTorch()} className="h-11 rounded-lg border border-ghost px-4 font-bold text-ghost">
                  {t('enableTorch')}
                </button>
              )}
            </div>
            <div className="flex flex-col gap-2 rounded-xl bg-night p-3">
              <div className="flex items-center justify-between gap-3">
                <span className="font-bold">
                  {t('voiceTitle')}: <span className={speech === 'ready' ? 'text-jade' : speech === 'blocked' ? 'text-sindoor' : 'text-ash'}>{t(`voice_${speech}` as Key)}</span>
                </span>
                <button type="button" onClick={() => unlockSpeech(t('voiceHello'), VOICE[lang])} className="h-11 rounded-lg border border-ghost px-3 font-bold text-ghost">
                  {t('testVoice')}
                </button>
              </div>
              {!hasVoiceFor(VOICE[lang]) && lang !== 'en' && <p className="text-sm text-diya">{t('noVoiceForLang', { lang: LANG_NAMES[lang] })}</p>}
              <p className="text-sm text-ash">{t('voiceOnlyHere')}</p>
              {listening && <p className="font-mono text-xs text-ash">{t('perfLine', { ms: det.perf.ms, dropped: det.perf.dropped })}</p>}
            </div>
            <button
              type="button"
              onClick={() => {
                unlockSpeech(' ', VOICE[lang]);
                raise({ id: crypto.randomUUID(), severity: 'warning', message: t('testAlertMsg'), subject: 'Betaal', createdAt: Date.now(), source: identity.name });
              }}
              className="h-12 rounded-xl border border-ash/40 font-bold"
            >
              {t('testAlert')}
            </button>
            <Diagnostics identity={identity} beat={beat} pending={pending} onReset={onReset} />
          </section>
        )}

        <p className="text-center text-sm text-ash">
          {pending > 0 ? <span className="font-bold text-diya">{t('waitingSync', { n: pending })}</span> : t('synced')}
          {' · '}
          {beat?.ok ? t('heartbeatOk', { time: new Date(beat.at).toLocaleTimeString() }) : '…'}
        </p>
        <nav className="flex justify-center gap-4 text-sm text-ash">
          <Link to="/dashboard" className="underline">
            {t('openDashboard')}
          </Link>
          <Link to="/spike" className="underline">
            {t('testPage')}
          </Link>
        </nav>
        <p className="text-center text-xs text-ash/60">Build {__BUILD_ID__}</p>
      </div>
    </main>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function ConfirmDelete({ label, onConfirm }: { label: string; onConfirm: () => void }) {
  const { t } = useI18n();
  const [ask, setAsk] = useState(false);
  if (!ask)
    return (
      <button type="button" onClick={() => setAsk(true)} className="ml-auto h-11 px-2 text-ash underline">
        {t('delete')}
      </button>
    );
  return (
    <span className="ml-auto flex flex-wrap items-center gap-2">
      <span className="text-sm">{label}</span>
      <button type="button" onClick={onConfirm} className="h-11 rounded-lg bg-sindoor px-3 font-bold text-night">
        {t('delete')}
      </button>
      <button type="button" onClick={() => setAsk(false)} className="h-11 rounded-lg border border-ash px-3">
        {t('cancel')}
      </button>
    </span>
  );
}

function TeachPanel({
  capture,
  onClose,
  onSave,
}: {
  capture: () => Promise<Float32Array | null>;
  onClose: () => void;
  onSave: (name: string, samples: Float32Array[]) => Promise<void>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [samples, setSamples] = useState<Float32Array[]>([]);
  const [recording, setRecording] = useState(false);
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const record = async () => {
    setRecording(true);
    setMsg('');
    const emb = await capture();
    setRecording(false);
    if (!emb) {
      setMsg(t('teachNoAudio'));
      return;
    }
    const next = [...samples, emb];
    setSamples(next);
    if (next.length < 3) {
      setMsg(t('teachGotSample', { n: next.length }));
      return;
    }
    setSaving(true);
    try {
      await onSave(name.trim(), next);
    } catch (e) {
      setMsg(t('saveFailed', { msg: (e as Error).message }));
      setSamples([]);
    }
    setSaving(false);
  };

  return (
    <section className="flex flex-col gap-3 rounded-2xl border-2 border-ghost bg-dusk p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">{t('teachTitle')}</h2>
        <button type="button" onClick={onClose} className="h-11 px-3 text-ash underline">
          {t('close')}
        </button>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-ash">{t('teachName')}</span>
        <input
          value={name}
          disabled={samples.length > 0}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('teachNamePh')}
          maxLength={40}
          className="h-12 rounded-xl bg-night px-4 text-mist placeholder:text-ash/60"
        />
      </label>
      <p className="text-ash">{t('teachIntro')}</p>
      <div className="flex gap-2" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span key={i} className={`h-3 flex-1 rounded-full ${i < samples.length ? 'bg-ghost' : 'bg-night'}`} />
        ))}
      </div>
      <button
        type="button"
        disabled={!name.trim() || recording || saving}
        onClick={() => void record()}
        className={`h-16 rounded-2xl text-xl font-bold disabled:opacity-40 ${recording ? 'animate-pulse bg-sindoor text-night' : 'bg-ghost text-night'}`}
      >
        {recording ? t('teachRecording') : saving ? '…' : t('teachRecord', { n: Math.min(3, samples.length + 1) })}
      </button>
      {msg && (
        <p role="status" className="font-bold">
          {msg}
        </p>
      )}
    </section>
  );
}

function CalibratePanel({
  motion,
  rms,
  startMotion,
  measure,
  onClose,
  onSave,
}: {
  motion: 'off' | 'on' | 'denied' | 'unsupported';
  rms: number | null;
  startMotion: () => Promise<void>;
  measure: (ms?: number) => Promise<number | null>;
  onClose: () => void;
  onSave: (name: string, th: { on: number; off: number }) => Promise<void>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [idle, setIdle] = useState<number | null>(null);
  const [busy, setBusy] = useState<'idle' | 'run' | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (motion === 'off') void startMotion();
  }, [motion, startMotion]);

  const go = async (which: 'idle' | 'run') => {
    setBusy(which);
    setMsg('');
    const v = await measure(10_000);
    setBusy(null);
    if (v === null) return;
    if (which === 'idle') {
      setIdle(v);
      return;
    }
    const th = idle === null ? null : thresholdsFrom(idle, v);
    if (!th) {
      setMsg(t('calibTooClose'));
      setIdle(null);
      return;
    }
    try {
      await onSave(name.trim(), th);
    } catch (e) {
      setMsg(t('saveFailed', { msg: (e as Error).message }));
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded-2xl border-2 border-ghost bg-dusk p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">{t('calibTitle')}</h2>
        <button type="button" onClick={onClose} className="h-11 px-3 text-ash underline">
          {t('close')}
        </button>
      </div>
      {motion === 'denied' && <p className="rounded-xl bg-sindoor/20 p-3">{t('motionDenied')}</p>}
      {motion === 'unsupported' && <p className="rounded-xl bg-sindoor/20 p-3">{t('motionUnsupported')}</p>}
      <label className="flex flex-col gap-1">
        <span className="text-ash">{t('calibName')}</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('calibNamePh')}
          maxLength={40}
          className="h-12 rounded-xl bg-night px-4 text-mist placeholder:text-ash/60"
        />
      </label>
      <p className="text-ash">{t('calibIntro')}</p>
      {rms !== null && <p className="font-mono text-sm text-ash">{t('vibration', { v: rms.toFixed(3) })}</p>}
      <button
        type="button"
        disabled={!name.trim() || busy !== null || motion !== 'on'}
        onClick={() => void go('idle')}
        className={`h-16 rounded-2xl px-3 text-lg font-bold disabled:opacity-40 ${idle !== null ? 'bg-jade text-night' : 'bg-ghost text-night'}`}
      >
        {busy === 'idle' ? t('calibMeasuring') : `${idle !== null ? '✓ ' : ''}${t('calibIdleBtn')}`}
      </button>
      <button
        type="button"
        disabled={idle === null || busy !== null}
        onClick={() => void go('run')}
        className="h-16 rounded-2xl bg-ghost px-3 text-lg font-bold text-night disabled:opacity-40"
      >
        {busy === 'run' ? t('calibMeasuring') : t('calibRunBtn')}
      </button>
      {msg && (
        <p role="alert" className="font-bold text-diya">
          {msg}
        </p>
      )}
    </section>
  );
}

function Diagnostics({
  identity,
  beat,
  pending,
  onReset,
}: {
  identity: SensorIdentity;
  beat: HeartbeatStatus | null;
  pending: number;
  onReset: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [sending, setSending] = useState(false);
  const [sentAt, setSentAt] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const sendTest = async () => {
    await queue('events', {
      id: crypto.randomUUID(),
      home_id: identity.homeId,
      device_id: identity.deviceId,
      type: 'test',
      ref_id: identity.deviceId,
      ts: new Date().toISOString(),
    });
    setSending(true);
    let left = await pendingCount();
    for (let i = 0; i < 20 && left > 0; i++) {
      await new Promise((r) => window.setTimeout(r, 250));
      left = await pendingCount();
    }
    setSending(false);
    if (left === 0) setSentAt(new Date().toLocaleTimeString());
  };

  const unpair = async () => {
    setBusy(true);
    try {
      await removeDevice(identity.deviceId);
    } catch {
      /* offline or already removed: forget locally anyway */
    }
    setBusy(false);
    await onReset();
  };

  return (
    <div className="flex flex-col gap-2 border-t border-ash/20 pt-3 text-sm">
      <button type="button" disabled={sending} onClick={() => void sendTest()} className="h-11 rounded-lg border border-ash/40 font-bold disabled:opacity-50">
        {sending ? t('sending') : t('testEvent')}
      </button>
      {sentAt && <p className="font-bold text-jade">{t('testSaved', { time: sentAt })}</p>}
      <p className="text-ash">{pending > 0 ? t('waitingSync', { n: pending }) : t('synced')}</p>
      <p className={beat && !beat.ok ? 'font-bold text-sindoor' : 'text-ash'}>
        {beat === null ? '…' : beat.ok ? t('heartbeatOk', { time: new Date(beat.at).toLocaleTimeString() }) : t('heartbeatFail', { msg: beat.message })}
      </p>
      {confirm ? (
        <div className="flex flex-col gap-2 rounded-xl bg-night p-3">
          <p className="font-bold">{t('unpairConfirm', { name: identity.name })}</p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void unpair()} className="h-11 rounded-lg bg-sindoor px-4 font-bold text-night">
              {t('unpair')}
            </button>
            <button type="button" onClick={() => setConfirm(false)} className="h-11 rounded-lg border border-ash px-4">
              {t('cancel')}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirm(true)} className="h-11 text-left text-ash underline">
          {t('unpair')}
        </button>
      )}
    </div>
  );
}
