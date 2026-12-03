import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { alertMessage, type Rule } from '@betaal/core';
import { useAlerts, type BetaalAlert } from '../alerts';
import { useHomeAlertSync } from '../alerts/supabaseSync';
import { Ghost } from '../components/Ghost';
import { LANG_NAMES, LangSwitch, useAgo, useDuration, useI18n, VOICE, type Key } from '../i18n';
import { getSpeechStatus, hasVoiceFor, onSpeechStatus, retryBlockedSpeech, unlockSpeech, type SpeechStatus } from '../alerts/speak';
import { alertText, itemIdOf, severityFor } from '../lib/alertText';
import {
  addNegativeRow,
  getHome,
  listEventsSince,
  listFeedback,
  listMachines,
  listNegatives,
  listRules,
  listSounds,
  markFeedbackHandled,
  saveMachine,
  saveSound,
  startOfToday,
  updateSound,
  watchTable,
  type FeedbackRow,
  type FullEventRow,
  type HomeRow,
  type MachineRow,
  type NegativeRow,
  type SoundRow,
  type StoredRule,
} from '../lib/data';
import { HomeDataProvider } from '../dash/HomeData';
import { ChatPanel } from '../dash/ChatPage';
import { SoundsTab } from '../dash/ManagePage';
import { addNegative, raiseThreshold, type Negative } from '@betaal/core';
import { forgetSensor, joinHome, listDevices, renameDevice, savedSensor, startHeartbeat, updateSensorName, type DeviceRow, type HeartbeatStatus, type SensorIdentity } from '../lib/home';
import { clearOutbox, pendingCount, queue, startOutbox } from '../lib/outbox';
import { supabaseConfigured } from '../lib/supabase';
import { AlertPrefsEditor } from '../dash/AlertPrefs';
import { devicePrefsOf } from '../dash/HomeData';
import { useTextSize, type TextSize } from '../dash/textSize';
import { classIndexes, isVibe, readySound, VIBES } from '../lib/readySounds';
import { CalibratePanel, Diagnostics, TeachPanel } from '../sensor/panels';
import { QrScanner } from '../sensor/QrScanner';
import { useSingleTab } from '../sensor/singleTab';
import { prototypeFrom, useDetector, type DetectorMachine, type DetectorOutput, type DetectorSound } from '../sensor/useDetector';
import { useHomeBrain, type BrainAlert } from '../sensor/useHomeBrain';
import { useGuardianRunner } from '../alerts/useGuardianRunner';
import { listenCommands, markTeachSeen, pendingTeach } from '../lib/commands';
import { Button, Field, haptic, Icon, inputClass, MiniGhost, Segmented, Sheet, useToast } from '../ui';
import { SetupNeeded } from './SetupNeeded';

const ERR_KEY: Record<string, Key> = {
  invalid: 'err_invalid',
  used: 'err_used',
  expired: 'err_expired',
  auth: 'err_auth',
  unknown: 'err_unknown',
};

/**
 * /s: pairs this phone (?pair=CODE), then becomes the Betaal screen.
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
  const [scanning, setScanning] = useState(false);
  const autoRepairDone = useRef(false);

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

  const pair = async (withCode = code) => {
    setBusy(true);
    setError('');
    const result = await joinHome(withCode.trim().toUpperCase(), name.trim());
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
      <main className="night-sky min-h-screen px-5 py-8 font-anek text-moon">
        <form
          className="mx-auto flex max-w-md flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            void pair();
          }}
        >
          <div className="flex justify-end">
            <LangSwitch />
          </div>
          <div className="flex justify-center">
            <span className="ghost-bob">
              <MiniGhost size={110} />
            </span>
          </div>
          <h1 className="text-center text-4xl font-extrabold">{t('makeBetaal')}</h1>
          <p className="text-center text-lg text-haze">{t('pairHelp')}</p>
          <Button size="lg" variant="moon" icon={<Icon name="flash" />} onClick={() => setScanning(true)}>
            {t('scanQr')}
          </Button>
          <p className="text-center text-sm text-haze">{t('orTypeCode')}</p>
          <Field label={t('pairingCode')}>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              maxLength={6}
              autoCapitalize="characters"
              className={`${inputClass} h-16 text-center font-mono text-3xl tracking-[0.35em]`}
            />
          </Field>
          <Field label={t('phoneName')}>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('phoneNamePh')} maxLength={40} className={inputClass} />
          </Field>
          <Button type="submit" size="xl" variant="primary" loading={busy} disabled={code.trim().length !== 6}>
            {t('pairBtn')}
          </Button>
          {error && (
            <p role="alert" className="rounded-xl bg-coral/20 p-3">
              {error}
            </p>
          )}
          <Link to="/" className="text-center text-haze underline">
            {t('openDashboard')}
          </Link>
        </form>
        <Sheet open={scanning} onClose={() => setScanning(false)} title={t('scanQr')}>
          {scanning && (
            <QrScanner
              onCode={(c) => {
                setScanning(false);
                setCode(c);
                void pair(c);
              }}
            />
          )}
        </Sheet>
      </main>
    );
  }

  return <BetaalScreen key={identity.deviceId} identity={identity} busy={busy} note={note} onReset={resetLocal} />;
}

// ─────────────────────────────────────────────────────────────────────────────

type Tab = 'listen' | 'sounds' | 'ask' | 'settings';
type SheetKind = { kind: 'teach'; name?: string } | { kind: 'more'; sound: SoundRow } | { kind: 'calibrate' } | null;

/** Recent detections kept in memory, so a "Wrong?" from any screen can become a negative example. */
interface Recent {
  eventId: string;
  soundId: string;
  ts: number;
  emb: Float32Array;
}
const RECENT_MAX = 60;

function BetaalScreen({ identity, busy, note, onReset }: { identity: SensorIdentity; busy: boolean; note: string; onReset: () => Promise<void> }) {
  const { t, lang, setLang } = useI18n();
  const ago = useAgo();
  const dur = useDuration();
  const { toast } = useToast();
  const { raise, settings, updateSettings, enableTorch } = useAlerts();

  const [tab, setTab] = useState<Tab>('listen');
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [home, setHome] = useState<HomeRow | null>(null);
  const [allSounds, setAllSounds] = useState<SoundRow[]>([]);
  const [allMachines, setAllMachines] = useState<MachineRow[]>([]);
  const [rules, setRules] = useState<StoredRule[]>([]);
  const [negRows, setNegRows] = useState<NegativeRow[]>([]);
  const [today, setToday] = useState<FullEventRow[]>([]);
  const [loadError, setLoadError] = useState('');
  const [beat, setBeat] = useState<HeartbeatStatus | null>(null);
  const [pending, setPending] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [speech, setSpeech] = useState<SpeechStatus>(getSpeechStatus);
  const [size, setSize] = useTextSize();
  const tab1 = useSingleTab();
  useEffect(() => onSpeechStatus(setSpeech), []);

  // ── Load + live updates ────────────────────────────────────────────────────
  const h = identity.homeId;
  const reloadItems = useCallback(async () => {
    try {
      const [s, m] = await Promise.all([listSounds(h), listMachines(h)]);
      setAllSounds(s);
      setAllMachines(m);
      setLoadError('');
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [h]);
  const reloadRules = useCallback(async () => {
    try {
      setRules(await listRules(h));
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [h]);
  const reloadNegatives = useCallback(() => listNegatives(h).then(setNegRows).catch(() => {}), [h]);
  const reloadDevices = useCallback(() => listDevices(h).then(setDevices).catch(() => {}), [h]);
  // The name can be changed elsewhere (dashboard, chat): the server row wins.
  const myName = devices.find((d) => d.id === identity.deviceId)?.name || identity.name;
  useEffect(() => updateSensorName(identity.deviceId, myName), [identity.deviceId, myName]);

  useEffect(() => {
    getHome(h)
      .then(setHome)
      .catch((e: Error) => setLoadError(e.message));
    void reloadItems();
    void reloadRules();
    void reloadNegatives();
    void reloadDevices();
    listEventsSince(h, startOfToday())
      .then((rows) => setToday(rows.filter((r) => r.device_id === identity.deviceId)))
      .catch(() => {});
    const offs = [
      watchTable<SoundRow>(h, 'sounds', () => void reloadItems()),
      watchTable<MachineRow>(h, 'machines', () => void reloadItems()),
      watchTable(h, 'rules', () => void reloadRules()),
      watchTable(h, 'sound_negatives', () => void reloadNegatives()),
      watchTable(h, 'devices', () => void reloadDevices()),
      watchTable<HomeRow>(h, 'homes', () => void getHome(h).then(setHome).catch(() => {})),
    ];
    const poll = window.setInterval(() => void reloadDevices(), 20_000); // keeps brain election fresh if realtime drops
    const poll2 = window.setInterval(() => {
      void reloadItems();
      void reloadRules();
    }, 60_000);
    return () => {
      offs.forEach((off) => off());
      window.clearInterval(poll);
      window.clearInterval(poll2);
    };
  }, [h, identity.deviceId, reloadItems, reloadRules, reloadNegatives, reloadDevices]);

  // Home language, push topic and quiet hours; this phone's own alert settings.
  useEffect(() => {
    if (!home) return;
    if (localStorage.getItem('betaal.langManual') !== '1' && home.lang !== lang) setLang(home.lang);
    updateSettings({ ntfyTopic: home.ntfy_topic ?? '', ...(home.prefs?.quiet ? { quiet: home.prefs.quiet } : {}) });
  }, [home]); // eslint-disable-line react-hooks/exhaustive-deps
  const me = devices.find((d) => d.id === identity.deviceId);
  const prefsKey = JSON.stringify(me?.alert_prefs ?? {});
  useEffect(() => {
    const p = devicePrefsOf(me, 'sensor');
    updateSettings({ speakMode: p.speak, sound: p.sound, vibrate: p.vibrate, torchPref: p.torch, volume: p.volume });
  }, [prefsKey]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // ── What this Betaal listens for: every home sound meant for it (shared sounds) ──
  const listensHere = useCallback((s: SoundRow) => !s.listen_on || s.listen_on.length === 0 || s.listen_on.includes(identity.deviceId), [identity.deviceId]);
  const snoozedKey = allSounds
    .filter((s) => s.snoozed_until && Date.parse(s.snoozed_until) > now)
    .map((s) => s.id)
    .join(',');
  const mySounds = useMemo(() => allSounds.filter(listensHere), [allSounds, listensHere]);
  const myMachines = useMemo(() => allMachines.filter((m) => m.device_id === identity.deviceId), [allMachines, identity.deviceId]);
  const names = useMemo(() => {
    const n: Record<string, string> = {};
    for (const s of allSounds) n[s.id] = s.name;
    for (const m of allMachines) n[m.id] = m.name;
    return n;
  }, [allSounds, allMachines]);
  const ruleMap = useMemo(() => new Map(rules.map((r) => [r.rule.id, r.rule])), [rules]);

  const negatives = useMemo(() => {
    const by = new Map<string, Negative[]>();
    for (const n of negRows) {
      const list = by.get(n.sound_id) ?? [];
      by.set(n.sound_id, addNegative(list, { embedding: new Float32Array(n.embedding), addedAt: Date.parse(n.created_at) }));
    }
    return by;
  }, [negRows]);

  const detSounds = useMemo<DetectorSound[]>(() => {
    const snoozed = new Set(snoozedKey ? snoozedKey.split(',') : []);
    return mySounds
      .filter((s) => !snoozed.has(s.id))
      .map((s) => ({ id: s.id, name: s.name, mean: s.mean, threshold: s.threshold, cooldownMs: s.cooldown_ms, negatives: negatives.get(s.id), classes: s.builtin ? classIndexes(s.builtin) : undefined }));
  }, [mySounds, snoozedKey, negatives]);
  const detMachines = useMemo<DetectorMachine[]>(
    () => myMachines.filter((m) => m.on_threshold !== null && m.off_threshold !== null).map((m) => ({ id: m.id, name: m.name, on: m.on_threshold!, off: m.off_threshold! })),
    [myMachines],
  );

  // Server clock − phone clock. Rows we store use server time, so a phone with a wrong clock
  // still lands on the right minute in History. The engine itself stays on the phone clock.
  const clockOffset = useRef(0);
  useEffect(() => {
    if (beat?.ok && Math.abs(beat.offsetMs) > 1500) clockOffset.current = beat.offsetMs;
    else if (beat?.ok) clockOffset.current = 0;
  }, [beat]);

  // ── Alerts from the engine ─────────────────────────────────────────────────
  const namesRef = useRef(names);
  namesRef.current = names;
  const langRef = useRef(lang);
  langRef.current = lang;

  const devicesRef = useRef(devices);
  devicesRef.current = devices;
  const soundsAllRef = useRef(allSounds);
  soundsAllRef.current = allSounds;
  /** The sound's own vibration rhythm, if it has one. */
  const vibeOf = (rule: Rule | undefined): number[] | undefined => {
    const sid = rule && 'soundId' in rule ? rule.soundId : null;
    const v = sid ? soundsAllRef.current.find((x) => x.id === sid)?.vibe : null;
    return isVibe(v) ? VIBES[v].pattern : undefined;
  };
  /** Alerts decided by the home brain (this phone, if it is the brain). */
  const onAlerts = useCallback(
    (hits: BrainAlert[]) => {
      for (const { id, alert, rule, deviceId } of hits) {
        const severity = severityFor(rule);
        const message = alertMessage(alert, rule, namesRef.current, langRef.current);
        const heardBy = deviceId ?? identity.deviceId;
        void queue('alerts', {
          id, // deterministic: a second brain during a split writes the same row
          home_id: identity.homeId,
          rule_id: rule.id,
          device_id: heardBy,
          kind: alert.kind,
          severity,
          message,
          data: alert.data,
          ts: new Date(alert.ts).toISOString(), // engine times are already server-aligned
        });
        raise({
          id,
          severity,
          message,
          subject: namesRef.current[itemIdOf(rule)],
          createdAt: alert.ts,
          speak: heardBy === identity.deviceId, // only the phone that heard it speaks
          spokenEn: alertMessage(alert, rule, namesRef.current, 'en'),
          source: devicesRef.current.find((d) => d.id === heardBy)?.name ?? myName,
          group: rule.id,
          roomId: heardBy,
          vibe: vibeOf(rule),
          wrong: 'soundId' in rule && rule.soundId ? { homeId: identity.homeId, soundId: rule.soundId, deviceId: heardBy, alertId: id } : undefined,
        });
      }
    },
    [identity.homeId, identity.deviceId, myName, raise],
  );

  const allRules = useMemo(() => rules.map((r) => r.rule), [rules]);
  const brain = useHomeBrain({
    homeId: identity.homeId,
    deviceId: identity.deviceId,
    devices,
    rules: allRules,
    machines: allMachines,
    serverNow: () => Date.now() + clockOffset.current,
    onAlerts,
  });
  // "Teach this sound here", sent from the dashboard's chat.
  const [teachAsk, setTeachAsk] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const showTeach = useCallback((name: string, requestId?: string) => {
    if (requestId) markTeachSeen(requestId);
    setTeachAsk(name);
    if ('vibrate' in navigator) navigator.vibrate([200, 100, 200]);
  }, []);
  // Fast path: Broadcast (when it connects).
  useEffect(
    () =>
      listenCommands(identity.homeId, (c) => {
        if (c.deviceId !== identity.deviceId) return;
        if (c.requestId && !pendingTeach({ teach_request: { id: c.requestId, name: c.name, at: Date.now() } })) return;
        showTeach(c.name, c.requestId);
      }),
    [identity.homeId, identity.deviceId, showTeach],
  );
  // Reliable path: the request written into this phone's device row (polled + realtime).
  const myPrefs = devices.find((d) => d.id === identity.deviceId)?.alert_prefs;
  useEffect(() => {
    const r = pendingTeach(myPrefs);
    if (r) showTeach(r.name, r.id);
  }, [myPrefs, showTeach]);

  // Routine Guardian and escalation run on the brain.
  useGuardianRunner({ active: brain.isBrain, homeId: identity.homeId, home, sounds: allSounds, names, serverNow: () => Date.now() + clockOffset.current });
  const recent = useRef<Recent[]>([]);

  const onEvent = useCallback(
    (e: DetectorOutput) => {
      const ts = e.ts + clockOffset.current;
      const row: FullEventRow = {
        id: crypto.randomUUID(),
        device_id: identity.deviceId,
        type: e.kind === 'sound' ? 'sound' : 'machine',
        ref_id: e.kind === 'sound' ? e.soundId : e.machineId,
        state: e.kind === 'sound' ? null : e.state,
        confidence: e.kind === 'sound' ? e.confidence : null,
        ts: new Date(ts).toISOString(),
      };
      void queue('events', { ...row, home_id: identity.homeId });
      setToday((prev) => [...prev, row]);
      if (e.kind === 'sound' && e.embedding) recent.current = [...recent.current, { eventId: row.id, soundId: e.soundId, ts: e.ts, emb: e.embedding }].slice(-RECENT_MAX);
      // To the home brain: directly if this phone is the brain, and over Broadcast to the others.
      brain.sendOwn({
        id: row.id,
        kind: e.kind === 'sound' ? 'sound' : 'machine',
        refId: row.ref_id,
        deviceId: identity.deviceId,
        confidence: row.confidence,
        state: e.kind === 'sound' ? null : e.state,
        ts,
      });
    },
    [identity.deviceId, identity.homeId, brain],
  );

  const det = useDetector(detSounds, detMachines, onEvent);

  // ── Wrong-alert feedback addressed to this Betaal ──────────────────────────
  const handling = useRef(new Set<string>());
  const soundsRef = useRef(allSounds);
  soundsRef.current = allSounds;
  const handleFeedback = useCallback(
    async (rows: FeedbackRow[]) => {
      for (const f of rows) {
        if (f.handled_at || f.device_id !== identity.deviceId || handling.current.has(f.id)) continue;
        handling.current.add(f.id);
        try {
          if (f.kind === 'wrong' && f.sound_id) {
            // The detection that fired: by event id, else the last one of that sound before the alert.
            const hit =
              recent.current.find((r) => r.eventId === f.event_id) ??
              [...recent.current].reverse().find((r) => r.soundId === f.sound_id && r.ts <= Date.parse(f.created_at) + 5_000);
            if (hit) await addNegativeRow(identity.homeId, f.sound_id, Array.from(hit.emb, (v) => Math.round(v * 1e5) / 1e5), f.id);
            const s = soundsRef.current.find((x) => x.id === f.sound_id);
            if (s) await updateSound(s.id, { threshold: Math.round(raiseThreshold(s.threshold) * 1000) / 1000 });
            toast(t('learnedFromWrong', { name: s?.name ?? '' }), { tone: 'info' });
          }
          await markFeedbackHandled(f.id);
        } catch {
          handling.current.delete(f.id);
        }
      }
    },
    [identity.deviceId, identity.homeId, toast, t],
  );
  useEffect(() => {
    const load = () => listFeedback(h, Date.now() - 86_400_000).then((rows) => void handleFeedback(rows)).catch(() => {});
    void load();
    const off = watchTable<FeedbackRow>(h, 'feedback', (c) => c.row && void handleFeedback([c.row]));
    const poll = window.setInterval(load, 30_000); // in case a realtime message is missed
    return () => {
      off();
      window.clearInterval(poll);
    };
  }, [h, handleFeedback]);

  // Remote alerts (other phones) and "Got it" from anywhere
  const renderRemote = useCallback(
    (row: Parameters<typeof alertText>[0]): BetaalAlert => {
      const { message, subject } = alertText(row, ruleMap, names, lang);
      const mine = row.device_id === identity.deviceId;
      const source = devices.find((d) => d.id === row.device_id)?.name;
      const en = alertText(row, ruleMap, names, 'en').message;
      const rule = row.rule_id ? ruleMap.get(row.rule_id) : undefined;
      const sid = rule && 'soundId' in rule ? rule.soundId : null;
      return { id: row.id, severity: row.severity, message, subject, createdAt: Date.parse(row.ts), speak: mine, spokenEn: en, source, group: row.rule_id ?? undefined, roomId: row.device_id ?? undefined, vibe: vibeOf(rule), wrong: sid ? { homeId: identity.homeId, soundId: sid, deviceId: row.device_id ?? null, alertId: row.id } : undefined };
    },
    [ruleMap, names, lang, identity.deviceId, identity.homeId, devices],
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

  // ── Today ──────────────────────────────────────────────────────────────────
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
    const start = brain.runStart(m.id);
    if (start !== null) return { state: 'RUNNING', since: start };
    const lastEv = [...today].reverse().find((e) => e.type === 'machine' && e.ref_id === m.id);
    return { state: lastEv?.state === 'RUNNING' ? 'RUNNING' : 'IDLE', since: lastEv ? Date.parse(lastEv.ts) : null };
  };

  const heardRecently = det.lastHeard && now - det.lastHeard.at < 4_000 ? det.lastHeard : null;
  const removed = beat !== null && !beat.ok && beat.lost;
  const micMessage = det.error === 'mic-lost' ? t('micLost') : det.error === 'mic-denied' ? t('micDenied') : det.error === 'no-mic' ? t('noMic') : det.error ? t('micError', { msg: det.error }) : '';

  const wanted = useRef(false);
  const start = async () => {
    // Inside the tap: lets this phone speak later alerts without a tap (Android Chrome rule).
    unlockSpeech(t('voiceHello'), VOICE[lang]);
    wanted.current = true;
    await det.start();
  };
  const stopListening = () => {
    wanted.current = false;
    det.stop();
  };
  // The microphone was taken by another app (a call): try again every few seconds while visible.
  useEffect(() => {
    if (det.error !== 'mic-lost' || !wanted.current) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && det.status !== 'listening' && det.status !== 'starting') void det.start();
    }, 5_000);
    return () => window.clearInterval(id);
  }, [det.error, det.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const openSheet = async (s: Exclude<SheetKind, null>) => {
    haptic();
    if (!listening) await start();
    setSheet(s);
  };

  if (tab1.state === 'other') {
    return (
      <main className="night-sky flex min-h-screen flex-col items-center justify-center gap-6 px-5 text-center font-anek text-moon">
        <Ghost size={120} mood="sleep" />
        <p className="text-4xl font-extrabold">{t('otherTabTitle')}</p>
        <p className="max-w-sm text-lg text-haze">{t('otherTabHelp')}</p>
        <Button size="lg" onClick={tab1.takeOver}>
          {t('useThisTab')}
        </Button>
      </main>
    );
  }

  if (removed) {
    return (
      <main className="night-sky flex min-h-screen flex-col items-center justify-center gap-6 px-5 text-center font-anek text-moon">
        <Ghost size={120} mood="sleep" />
        <p className="text-5xl font-extrabold text-coral">{t('removedTitle')}</p>
        <p className="max-w-sm text-lg text-haze">{t('removedHelp')}</p>
        <Button size="lg" onClick={() => void onReset()}>
          {t('pairAgain')}
        </Button>
      </main>
    );
  }

  const running = myMachines.filter((m) => machineState(m).state === 'RUNNING');
  const mood: 'alarm' | 'lit' | 'dim' | 'asleep' = !listening ? 'asleep' : heardRecently ? 'lit' : running.length ? 'lit' : 'dim';

  return (
    <main className="night-sky min-h-screen font-anek text-moon">
      <div className="mx-auto flex max-w-xl flex-col gap-4 px-4 pb-32 pt-4">
        <header className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MiniGhost size={30} />
            <div>
              <p className="text-lg font-extrabold leading-tight">{myName}</p>
              <p className="text-sm text-haze">{home?.name ?? ''}</p>
            </div>
          </div>
          <p className={`flex items-center gap-1 text-sm font-bold ${pending > 0 ? 'text-lamp' : beat?.ok ? 'text-mint' : 'text-haze'}`}>
            {pending > 0 ? t('waitingSync', { n: pending }) : beat?.ok ? `● ${t('connectedShort')}` : '…'}
            {brain.isBrain && <span title={t('brainHint')}> · 🧠</span>}
          </p>
        </header>

        {/* Banners: only what needs action */}
        {listening && wakeLost && (
          <button type="button" onClick={() => void acquireWake()} className="press rounded-2xl bg-lamp p-3 text-left font-bold text-sky">
            ⚠ {t('wakeLost')}
          </button>
        )}
        {charging === false && <p className="rounded-2xl bg-lamp/20 p-3 font-bold text-lamp">🔌 {t('notCharging')}</p>}
        {speech === 'blocked' && (
          <button type="button" onClick={() => retryBlockedSpeech(VOICE[lang])} className="press rounded-2xl bg-coral p-3 text-left font-bold text-sky">
            {t('voiceBlocked')}
          </button>
        )}
        {beat && !beat.ok && <p className="rounded-2xl bg-coral/20 p-3 font-bold">⚠ {t('heartbeatFail', { msg: beat.message })}</p>}
        {(note || busy) && (
          <p role="status" className="rounded-2xl bg-card px-4 py-2 font-bold text-mint">
            {busy ? t('reconnecting') : note}
          </p>
        )}
        {loadError && <p className="rounded-2xl bg-coral/20 p-3">{loadError}</p>}
        {teachAsk && (
          <div className="pop-in flex flex-col gap-3 rounded-3xl border-2 border-lamp bg-card p-4">
            <p className="text-xl font-bold">📢 {t('teachAsked', { name: teachAsk })}</p>
            <div className="flex gap-2">
              <Button
                size="lg"
                icon={<Icon name="mic" />}
                onClick={() => {
                  const n = teachAsk;
                  setTeachAsk(null);
                  setTab('sounds');
                  void openSheet({ kind: 'teach', name: n });
                }}
              >
                {t('teachStart')}
              </Button>
              <Button variant="quiet" onClick={() => setTeachAsk(null)}>
                {t('cancel')}
              </Button>
            </div>
          </div>
        )}

        {tab === 'listen' && (
          <div key="listen" className="page-in flex flex-col gap-4">
            {/* The room: this Betaal's window */}
            <section aria-live="polite" className="flex flex-col items-center gap-4 pt-2 text-center">
              <div
                className={`relative flex aspect-[4/3] w-full max-w-sm items-center justify-center overflow-hidden rounded-[2rem] border-[10px] border-wall transition-colors duration-500 ${
                  mood === 'lit' ? 'window-glow bg-lamp' : mood === 'dim' ? 'bg-room' : 'bg-deep'
                }`}
              >
                <span aria-hidden="true" className="absolute inset-y-0 left-1/2 w-2 -translate-x-1/2 bg-wall/50" />
                <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 bg-wall/50" />
                {listening && (
                  <span aria-hidden="true" className="absolute bottom-3 left-1/2 flex h-10 -translate-x-1/2 items-end gap-1.5">
                    {[0.6, 0.9, 1, 0.9, 0.6].map((f, i) => (
                      <span key={i} className={`w-2 rounded-full transition-[height] duration-150 ${mood === 'lit' ? 'bg-sky/60' : 'bg-mint'}`} style={{ height: `${Math.max(6, Math.min(40, det.level * 60 * f))}px` }} />
                    ))}
                  </span>
                )}
                <span className={`relative ${heardRecently ? 'pop-in' : ''}`}>
                  <Ghost size={150} mood={heardRecently ? 'heard' : listening ? 'awake' : 'sleep'} />
                </span>
              </div>
              <p className={`text-5xl font-extrabold leading-tight ${heardRecently ? 'text-lamp' : listening ? 'text-mint' : 'text-haze'}`}>
                {listening ? (heardRecently ? t('heard', { name: names[heardRecently.id] ?? '' }) : t('listening')) : t('paused')}
              </p>
              {listening && !det.bgReady && <p className="text-lg text-haze">{t('learningRoom')}</p>}
              {listening && det.hearing.length > 0 && (
                <p className="max-w-sm text-base text-haze" aria-live="off">
                  👂 {t('hearingNow')}: {det.hearing.map((x) => `${x.label} ${Math.round(x.score * 100)}%`).join(' · ')}
                </p>
              )}
              {det.modelState === 'loading' && <p className="text-lg text-haze">{t('loadingModel', { pct: Math.round((det.modelProgress ?? 0) * 100) })}</p>}
              {det.modelState === 'error' && <p className="rounded-2xl bg-coral/20 p-3">{t('modelFailed', { msg: det.modelError ?? '' })}</p>}
              {micMessage && (
                <p role="alert" className="rounded-2xl bg-coral/20 p-3">
                  {micMessage}
                </p>
              )}
              {listening ? (
                <Button variant="secondary" size="lg" icon={<Icon name="moon" />} onClick={stopListening}>
                  {t('stopListening')}
                </Button>
              ) : (
                <Button size="xl" className="w-full max-w-sm" loading={det.status === 'starting'} disabled={det.modelState !== 'ready'} icon={<Icon name="mic" />} onClick={() => void start()}>
                  {t('startListening')}
                </Button>
              )}
              {listening && <p className="max-w-sm text-sm text-haze">{t('keepOpen')}</p>}
            </section>

            <section className="flex flex-col gap-2" aria-label={t('todayHere')}>
              <h2 className="text-lg font-bold text-haze">{t('todayHere')}</h2>
              {mySounds.length + myMachines.length === 0 ? (
                <button type="button" onClick={() => setTab('sounds')} className="press rounded-2xl bg-card p-4 text-left text-lg">
                  {t('nothingTaught')} <span className="font-bold text-lamp">→</span>
                </button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {mySounds.map((s) => {
                    const snoozed = s.snoozed_until && Date.parse(s.snoozed_until) > now;
                    return (
                      <span key={s.id} className={`rounded-full px-4 py-2 text-lg font-semibold ${heardRecently?.id === s.id ? 'bg-lamp text-sky' : 'bg-card'}`}>
                        {snoozed ? '💤' : '🔔'} {s.name} · {soundStats[s.id]?.count ?? 0}
                      </span>
                    );
                  })}
                  {myMachines.map((m) => {
                    const st = machineState(m);
                    return (
                      <span key={m.id} className={`rounded-full px-4 py-2 text-lg font-semibold ${st.state === 'RUNNING' ? 'bg-lamp text-sky' : 'bg-card'}`}>
                        ⚙ {m.name} · {st.state === 'RUNNING' ? (st.since ? dur(now - st.since) : t('runningShort')) : t('restingShort')}
                      </span>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'sounds' && (
          <section key="sounds" className="page-in flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => void openSheet({ kind: 'teach' })} className="press flex flex-col items-center gap-2 rounded-3xl bg-lamp p-5 text-sky">
                <Icon name="mic" size={36} />
                <span className="text-xl font-extrabold">{t('teachSound')}</span>
              </button>
              <button type="button" onClick={() => void openSheet({ kind: 'calibrate' })} className="press flex flex-col items-center gap-2 rounded-3xl bg-card p-5">
                <Icon name="machine" size={36} className="text-lamp" />
                <span className="text-xl font-extrabold">{t('watchMachine')}</span>
              </button>
            </div>
            <p className="text-base text-haze">{t('sharedSoundsHint')}</p>
            {mySounds.length === 0 && <p className="rounded-2xl bg-card p-4 text-lg text-haze">{t('teachHowTo')}</p>}
            {mySounds.map((s) => {
              const st = soundStats[s.id];
              const sim = det.sims[s.id];
              const taughtElsewhere = s.device_id && s.device_id !== identity.deviceId ? devices.find((d) => d.id === s.device_id)?.name : null;
              return (
                <article key={s.id} className={`flex flex-col gap-2 rounded-3xl p-4 transition-colors ${heardRecently?.id === s.id ? 'bg-lamp/25' : 'bg-card'}`}>
                  <h3 className="text-2xl font-bold leading-tight">🔔 {s.name}</h3>
                  <p className="text-haze">
                    {st?.last ? t('lastHeard', { ago: ago(st.last, now) }) : t('neverHeard')} · {t('heardToday', { n: st?.count ?? 0 })}
                  </p>
                  {taughtElsewhere && <p className="text-sm text-mint">{t('learnedFrom', { name: taughtElsewhere })}</p>}
                  {!s.builtin && (
                    <Button size="sm" variant="secondary" className="self-start" icon={<Icon name="plus" size={18} />} onClick={() => void openSheet({ kind: 'more', sound: s })}>
                      {t('addSample')}
                    </Button>
                  )}
                  {s.builtin && <p className="text-sm text-mint">{t('readyMadeNote')}</p>}
                  {s.builtin && <p className="text-sm text-haze">{t('readyListensFor', { labels: readySound(s.builtin)?.labels.join(' · ') ?? '' })}</p>}
                  {listening && sim !== undefined && (
                    <>
                      <div className="relative h-2.5 rounded-full bg-sky" aria-hidden="true">
                        <div className="h-full rounded-full bg-mint/80 transition-[width] duration-150" style={{ width: `${Math.max(0, Math.min(100, sim * 100))}%` }} />
                        <div className="absolute top-[-4px] h-[18px] w-[3px] bg-lamp" style={{ left: `${s.threshold * 100}%` }} />
                      </div>
                      <p className="text-sm text-haze">{t('meterNow', { now: Math.round(Math.max(0, sim) * 100), need: Math.round(s.threshold * 100) })}</p>
                    </>
                  )}
                </article>
              );
            })}
            {myMachines.map((m) => {
              const st = machineState(m);
              const run = st.state === 'RUNNING';
              return (
                <article key={m.id} className="flex items-center gap-3 rounded-3xl bg-card p-4">
                  <h3 className="min-w-0 flex-1 truncate text-2xl font-bold">⚙ {m.name}</h3>
                  <span className={`whitespace-nowrap rounded-full px-3 py-1 text-lg font-bold ${run ? 'bg-lamp text-sky' : 'bg-sky text-haze'}`}>
                    {run ? t('runningShort') : t('restingShort')}
                    {st.since ? ` · ${dur(now - st.since)}` : ''}
                  </span>
                </article>
              );
            })}
            {manageOpen ? (
              <section className="flex flex-col gap-3 rounded-3xl border-2 border-wall p-3">
                <HomeDataProvider sensor={identity}>
                  <SoundsTab />
                </HomeDataProvider>
                <Button variant="secondary" onClick={() => { setManageOpen(false); void reloadItems(); }}>{t('done')}</Button>
              </section>
            ) : (
              <Button variant="secondary" size="lg" icon={<Icon name="settings" />} onClick={() => setManageOpen(true)}>
                {t('manageSoundsHere')}
              </Button>
            )}
          </section>
        )}

        {tab === 'ask' && (
          <section key="ask" className="page-in h-[calc(100dvh-230px)] min-h-[380px]">
            <HomeDataProvider sensor={identity}>
              <ChatPanel compact />
            </HomeDataProvider>
          </section>
        )}

        {tab === 'settings' && (
          <section key="settings" className="page-in flex flex-col gap-5">
            <RenameThisBetaal current={myName} onSave={async (name) => { await renameDevice(identity.deviceId, name); await reloadDevices(); }} />
            <div className="flex flex-col gap-2 rounded-3xl bg-card p-5">
              <p className="text-lg font-semibold">{t('language')}</p>
              <LangSwitch />
              <p className="mt-2 text-lg font-semibold">{t('textSize')}</p>
              <Segmented<TextSize>
                label={t('textSize')}
                value={size}
                onChange={setSize}
                options={[
                  { value: 'normal', label: 'A' },
                  { value: 'large', label: 'A+' },
                  { value: 'huge', label: 'A++' },
                ]}
              />
            </div>
            {me && (
              <div className="flex flex-col gap-3 rounded-3xl bg-card p-5">
                <h2 className="text-xl font-bold">{t('alertsOnThisPhone')}</h2>
                <AlertPrefsEditor device={me} onSaved={() => void reloadDevices()} />
                <div className="flex items-center justify-between gap-3 rounded-2xl bg-sky p-3">
                  <span className="font-semibold">{t('flashlight')}</span>
                  {settings.torch === 'on' ? (
                    <span className="font-bold text-mint">{t('torchOn')}</span>
                  ) : settings.torch === 'unavailable' ? (
                    <span className="text-haze">{t('torchUnavailable')}</span>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => void enableTorch()}>
                      {t('enableTorch')}
                    </Button>
                  )}
                </div>
              </div>
            )}
            <div className="flex flex-col gap-2 rounded-3xl bg-card p-5">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold">
                  {t('voiceTitle')}: <span className={speech === 'ready' ? 'text-mint' : speech === 'blocked' ? 'text-coral' : 'text-haze'}>{t(`voice_${speech}` as Key)}</span>
                </span>
                <Button size="sm" variant="secondary" onClick={() => unlockSpeech(t('voiceHello'), VOICE[lang])}>
                  {t('testVoice')}
                </Button>
              </div>
              {!hasVoiceFor(VOICE[lang]) && lang !== 'en' && <p className="text-sm text-lamp">{t('noVoiceForLang', { lang: LANG_NAMES[lang] })}</p>}
              <Button
                variant="moon"
                icon={<Icon name="bell" size={20} />}
                onClick={() => {
                  unlockSpeech(' ', VOICE[lang]);
                  raise({ id: crypto.randomUUID(), severity: 'warning', message: t('testAlertMsg'), subject: 'Betaal', createdAt: Date.now(), source: myName, roomId: identity.deviceId });
                }}
              >
                {t('testAlert')}
              </Button>
              <p className="text-sm text-haze">{brain.isBrain ? t('brainHere') : brain.brainName ? t('brainThere', { name: brain.brainName }) : t('brainNone')}</p>
              {listening && <p className="font-mono text-xs text-haze">{t('perfLine', { ms: det.perf.ms, dropped: det.perf.dropped })}</p>}
              {beat?.ok && Math.abs(beat.offsetMs) > 5_000 && <p className="text-sm text-lamp">{t('clockOff', { s: Math.round(beat.offsetMs / 1000) })}</p>}
            </div>
            <div className="rounded-3xl bg-card p-5">
              <Diagnostics identity={identity} beat={beat} pending={pending} onReset={onReset} />
            </div>
            <nav className="flex justify-center gap-4 text-haze">
              <Link to="/dashboard" className="underline">
                {t('openDashboard')}
              </Link>
              <Link to="/spike" className="underline">
                {t('testPage')}
              </Link>
            </nav>
            <p className="text-center text-xs text-haze/60">Build {__BUILD_ID__}</p>
          </section>
        )}
      </div>

      <nav aria-label={t('mainNav')} className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-wall bg-deep/95 px-2 pb-[max(env(safe-area-inset-bottom),10px)] pt-1.5 backdrop-blur">
        {(
          [
            ['listen', 'wave', 'tabListen'],
            ['sounds', 'bell', 'tabTeach'],
            ['ask', 'chat', 'tabAsk'],
            ['settings', 'settings', 'navSettings'],
          ] as const
        ).map(([id, icon, key]) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => {
              haptic();
              setTab(id);
              window.scrollTo({ top: 0 });
            }}
            className={`press flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-sm font-bold ${tab === id ? 'text-lamp' : 'text-haze'}`}
          >
            <Icon name={icon} size={28} />
            {t(key)}
          </button>
        ))}
      </nav>

      <Sheet open={sheet?.kind === 'teach' || sheet?.kind === 'more'} onClose={() => setSheet(null)} title={sheet?.kind === 'more' ? t('addSampleTo', { name: sheet.sound.name }) : t('teachTitle')}>
        {(sheet?.kind === 'teach' || sheet?.kind === 'more') && (
          <TeachPanel
            key={sheet.kind === 'more' ? sheet.sound.id : `new:${sheet.name ?? ''}`}
            capture={det.captureSample}
            existingName={sheet.kind === 'more' ? sheet.sound.name : undefined}
            initialName={sheet.kind === 'teach' ? sheet.name : undefined}
            onSave={async (soundName, samples) => {
              if (sheet.kind === 'more') {
                const s = sheet.sound;
                const n = s.samples ?? 3;
                const mean = s.mean.map((v, i) => Math.round(((v * n + samples.reduce((acc, e) => acc + (e[i] ?? 0), 0)) / (n + samples.length)) * 1e5) / 1e5);
                await updateSound(s.id, { mean, samples: n + samples.length });
                toast(t('sampleAdded', { name: s.name }));
              } else {
                const { mean, threshold } = prototypeFrom(samples);
                await saveSound({ id: crypto.randomUUID(), home_id: identity.homeId, device_id: identity.deviceId, name: soundName, mean, threshold, cooldown_ms: 3000, samples: samples.length });
                toast(t('teachSaved', { name: soundName }));
              }
              await reloadItems();
              setSheet(null);
            }}
          />
        )}
      </Sheet>
      <Sheet open={sheet?.kind === 'calibrate'} onClose={() => setSheet(null)} title={t('calibTitle')}>
        {sheet?.kind === 'calibrate' && (
          <CalibratePanel
            motion={det.motion}
            rms={det.rms}
            startMotion={det.startMotion}
            measure={det.captureVibration}
            onSave={async (machineName, th) => {
              await saveMachine({ id: crypto.randomUUID(), home_id: identity.homeId, device_id: identity.deviceId, name: machineName, rated_watts: null, on_threshold: th.on, off_threshold: th.off });
              await reloadItems();
              setSheet(null);
              toast(t('calibSaved', { name: machineName }));
            }}
          />
        )}
      </Sheet>
    </main>
  );
}

/** Rename this Betaal from the phone itself (rename_device allows the phone's own device). */
function RenameThisBetaal({ current, onSave }: { current: string; onSave: (name: string) => Promise<void> }) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setName(current);
  }, [current, dirty]);
  const clean = name.trim().slice(0, 40);
  return (
    <form
      className="flex flex-col gap-2 rounded-3xl bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!clean || clean === current) return;
        setBusy(true);
        void onSave(clean)
          .then(() => {
            setDirty(false);
            toast(t('renamedTo', { name: clean }));
          })
          .catch((err: Error) => toast(t('saveFailed', { msg: err.message }), { tone: 'error' }))
          .finally(() => setBusy(false));
      }}
    >
      <label htmlFor="betaal-name" className="text-lg font-semibold">
        {t('thisBetaalName')}
      </label>
      <div className="flex gap-2">
        <input
          id="betaal-name"
          value={name}
          maxLength={40}
          autoComplete="off"
          enterKeyHint="done"
          onChange={(e) => {
            setName(e.target.value);
            setDirty(true);
          }}
          className="min-h-12 min-w-0 flex-1 rounded-2xl border-2 border-wall bg-sky px-4 text-lg text-moon focus:border-lamp focus:outline-none"
        />
        <Button type="submit" loading={busy} disabled={!clean || clean === current}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}
