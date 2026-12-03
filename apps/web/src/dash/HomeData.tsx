import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Rule } from '@betaal/core';
import { DEFAULT_DEVICE_PREFS, useAlerts, type BetaalAlert, type DevicePrefs } from '../alerts';
import { useHomeAlertSync } from '../alerts/supabaseSync';
import { useI18n } from '../i18n';
import { alertText, itemIdOf } from '../lib/alertText';
import {
  acknowledgeAlert,
  getHome,
  listAlerts,
  listEventsSince,
  listFeedback,
  listMachines,
  listRules,
  listSounds,
  registerDashboard,
  startOfMonth,
  startOfToday,
  watchTable,
  type AlertRow,
  type FeedbackRow,
  type FullEventRow,
  type HomeRow,
  type MachineRow,
  type SoundRow,
  type StoredRule,
} from '../lib/data';
import { findHome, listDevices, myRole, savedSensor, startHeartbeat, type DeviceRow, type SensorIdentity } from '../lib/home';
import { fuseSoundEvents } from './stats';
import { isVibe, VIBES } from '../lib/readySounds';
import { supabaseConfigured } from '../lib/supabase';
import { useGuardianRunner } from '../alerts/useGuardianRunner';
import { isOnline } from '../lib/home';

/**
 * Everything the dashboard pages show, loaded once and kept live with Supabase realtime
 * (plus a slow poll and a reload when the tab comes back). Also registers this browser as
 * a dashboard device, so it has its own alert settings and shows online.
 */

export type HomeStatus = 'loading' | 'nohome' | 'ready' | 'error' | 'unconfigured';

export interface HomeData {
  status: HomeStatus;
  error: string;
  homeId: string | null;
  home: HomeRow | null;
  devices: DeviceRow[];
  sensors: DeviceRow[];
  sounds: SoundRow[];
  machines: MachineRow[];
  rules: StoredRule[];
  alerts: AlertRow[];
  today: FullEventRow[];
  monthMachine: FullEventRow[];
  feedback: FeedbackRow[];
  names: Record<string, string>;
  ruleMap: Map<string, Rule>;
  live: boolean;
  now: number;
  myDeviceId: string | null;
  /** 'owner' can do everything; 'sensor' (a Betaal phone opening the dashboard) cannot add Betaals or change home settings. */
  role: 'owner' | 'sensor' | null;
  isOwner: boolean;
  /** This phone is also a Betaal of this home. */
  sensorHere: SensorIdentity | null;
  /** Newest event (drives the ghost's flight to a room). */
  lastEvent: FullEventRow | null;
  reload: (what?: 'all' | 'items' | 'rules' | 'devices' | 'alerts' | 'home' | 'feedback') => Promise<void>;
  ack: (id: string) => Promise<void>;
  setHomeId: (id: string | null) => void;
}

const Ctx = createContext<HomeData | null>(null);

export function useHome(): HomeData {
  const c = useContext(Ctx);
  if (!c) throw new Error('useHome must be used inside <HomeDataProvider>');
  return c;
}

export function devicePrefsOf(d: DeviceRow | undefined | null, kind: 'sensor' | 'dashboard'): DevicePrefs {
  const raw = (d?.alert_prefs ?? {}) as Partial<DevicePrefs>;
  const base = kind === 'dashboard' ? { ...DEFAULT_DEVICE_PREFS, speak: 'never' as const } : DEFAULT_DEVICE_PREFS;
  return { ...base, ...raw };
}

/**
 * `sensor`: used inside a Betaal phone (its Ask tab). The phone is already a device with its own
 * heartbeat, alerts and Guardian, so none of the dashboard side effects run.
 */
export function HomeDataProvider({ children, sensor }: { children: ReactNode; sensor?: SensorIdentity }) {
  const { lang } = useI18n();
  const { updateSettings } = useAlerts();
  const [status, setStatus] = useState<HomeStatus>(supabaseConfigured ? 'loading' : 'unconfigured');
  const [error, setError] = useState('');
  const [homeId, setHomeId] = useState<string | null>(null);
  const [home, setHome] = useState<HomeRow | null>(null);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [sounds, setSounds] = useState<SoundRow[]>([]);
  const [machines, setMachines] = useState<MachineRow[]>([]);
  const [rules, setRules] = useState<StoredRule[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [today, setToday] = useState<FullEventRow[]>([]);
  const [monthMachine, setMonthMachine] = useState<FullEventRow[]>([]);
  const [feedback, setFeedback] = useState<FeedbackRow[]>([]);
  const [live, setLive] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [myDeviceId, setMyDeviceId] = useState<string | null>(null);
  const [lastEvent, setLastEvent] = useState<FullEventRow | null>(null);
  const [role, setRole] = useState<'owner' | 'sensor' | null>(null);

  // Which home? (null → sign in or start a new one)
  useEffect(() => {
    if (!supabaseConfigured) return;
    if (sensor) {
      setHomeId(sensor.homeId);
      return;
    }
    findHome()
      .then((h) => {
        if (h) setHomeId(h);
        else setStatus('nohome');
      })
      .catch((e: Error) => {
        setError(e.message);
        setStatus('error');
      });
  }, [sensor?.homeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const hRef = useRef<string | null>(null);
  hRef.current = homeId;

  const reload = useCallback<HomeData['reload']>(async (what = 'all') => {
    const h = hRef.current;
    if (!h) return;
    const jobs: Promise<unknown>[] = [];
    const all = what === 'all';
    if (all || what === 'home') jobs.push(getHome(h).then(setHome));
    if (all || what === 'devices') jobs.push(listDevices(h).then(setDevices));
    if (all || what === 'items') jobs.push(Promise.all([listSounds(h), listMachines(h)]).then(([s, m]) => (setSounds(s), setMachines(m))));
    if (all || what === 'rules') jobs.push(listRules(h).then(setRules));
    if (all || what === 'alerts') jobs.push(listAlerts(h, 60).then(setAlerts));
    if (all || what === 'feedback') jobs.push(listFeedback(h, Date.now() - 30 * 86_400_000).then(setFeedback).catch(() => setFeedback([])));
    if (all) jobs.push(Promise.all([listEventsSince(h, startOfToday()), listEventsSince(h, startOfMonth(), 'machine')]).then(([d, m]) => (setToday(d), setMonthMachine(m))));
    try {
      await Promise.all(jobs);
      setStatus('ready');
    } catch (e) {
      setError((e as Error).message);
      setStatus((s) => (s === 'ready' ? s : 'error'));
    }
  }, []);

  // Load + live updates for the chosen home.
  useEffect(() => {
    if (!homeId) return;
    setStatus('loading');
    void reload('all');
    if (sensor) setMyDeviceId(sensor.deviceId);
    else
      registerDashboard(homeId)
        .then(setMyDeviceId)
        .catch(() => setMyDeviceId(null));
    myRole(homeId).then(setRole).catch(() => setRole(null));
    const offs = [
      watchTable<FullEventRow>(homeId, 'events', (c) => {
        const row = c.row;
        if (c.type !== 'INSERT' || !row) return;
        setToday((p) => (Date.parse(row.ts) >= startOfToday() ? [...p.filter((e) => e.id !== row.id), row] : p));
        if (row.type === 'machine') setMonthMachine((p) => [...p.filter((e) => e.id !== row.id), row]);
        setLastEvent(row);
      }, setLive),
      watchTable<AlertRow>(homeId, 'alerts', (c) => {
        const row = c.row;
        if (!row) return;
        setAlerts((p) => [row, ...p.filter((a) => a.id !== row.id)].sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)).slice(0, 60));
      }),
      watchTable(homeId, 'devices', () => void reload('devices')),
      watchTable(homeId, 'sounds', () => void reload('items')),
      watchTable(homeId, 'machines', () => void reload('items')),
      watchTable(homeId, 'rules', () => void reload('rules')),
      watchTable(homeId, 'homes', () => void reload('home')),
      watchTable(homeId, 'feedback', () => void reload('feedback')),
    ];
    const poll = window.setInterval(() => {
      void reload('devices');
      void reload('alerts');
    }, 20_000);
    const onVis = () => document.visibilityState === 'visible' && void reload('all');
    document.addEventListener('visibilitychange', onVis);
    return () => {
      offs.forEach((o) => o());
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [homeId, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  // This dashboard shows online, like a Betaal (a Betaal phone already beats on its own).
  useEffect(() => (myDeviceId && !sensor ? startHeartbeat(myDeviceId) : undefined), [myDeviceId, sensor]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, []);

  // After midnight "today" is a new day: reload so counts and the status line start fresh.
  const dayRef = useRef(new Date().toDateString());
  useEffect(() => {
    const d = new Date(now).toDateString();
    if (d !== dayRef.current) {
      dayRef.current = d;
      void reload('all');
    }
  }, [now, reload]);

  // Apply this dashboard's alert settings and the home's quiet hours.
  const me = devices.find((d) => d.id === myDeviceId);
  const prefsKey = JSON.stringify(me?.alert_prefs ?? {});
  useEffect(() => {
    if (sensor) return;
    const p = devicePrefsOf(me, 'dashboard');
    updateSettings({ speakMode: p.speak, sound: p.sound, vibrate: p.vibrate, torchPref: p.torch, volume: p.volume });
  }, [prefsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const quietKey = JSON.stringify(home?.prefs?.quiet ?? null);
  useEffect(() => {
    if (!sensor && home?.prefs?.quiet) updateSettings({ quiet: home.prefs.quiet });
  }, [quietKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const names = useMemo(() => {
    const n: Record<string, string> = {};
    for (const s of sounds) n[s.id] = s.name;
    for (const m of machines) n[m.id] = m.name;
    return n;
  }, [sounds, machines]);
  const ruleMap = useMemo(() => new Map(rules.map((r) => [r.rule.id, r.rule])), [rules]);
  const sensors = useMemo(() => devices.filter((d) => d.kind === 'sensor'), [devices]);
  // Same doorbell heard by two Betaals = one event on screen (see fuseSoundEvents).
  const todayFused = useMemo(() => fuseSoundEvents(today), [today]);

  // Alerts from Betaals flash here too (silently by default); "Got it" anywhere clears everywhere.
  const render = useCallback(
    (row: AlertRow): BetaalAlert => {
      const { message, subject } = alertText(row, ruleMap, names, lang);
      const rule = row.rule_id ? ruleMap.get(row.rule_id) : undefined;
      return {
        id: row.id,
        severity: row.severity,
        message,
        subject,
        createdAt: Date.parse(row.ts),
        speak: false,
        source: devices.find((d) => d.id === row.device_id)?.name,
        group: row.rule_id ?? undefined,
        roomId: row.device_id ?? undefined,
        vibe: (() => {
          const sid = rule && 'soundId' in rule ? rule.soundId : null;
          const v = sid ? sounds.find((x) => x.id === sid)?.vibe : null;
          return isVibe(v) ? VIBES[v].pattern : undefined;
        })(),
        wrong: rule && 'soundId' in rule && rule.soundId && homeId ? { homeId, soundId: rule.soundId, deviceId: row.device_id ?? null, alertId: row.id } : undefined,
        spokenEn: rule ? alertText(row, ruleMap, names, 'en').message : undefined,
      };
    },
    [ruleMap, names, lang, devices, sounds, homeId],
  );
  useHomeAlertSync(sensor ? null : homeId, render);

  // With no Betaal online, an open dashboard runs Routine Guardian and escalation instead.
  const noBetaalOnline = !sensors.some((d) => isOnline(d.last_seen, now));
  useGuardianRunner({ active: !sensor && status === 'ready' && noBetaalOnline, homeId, home, sounds, names });

  const ack = useCallback(async (id: string) => {
    setAlerts((p) => p.map((a) => (a.id === id ? { ...a, acknowledged_at: new Date().toISOString() } : a)));
    await acknowledgeAlert(id, Date.now());
  }, []);

  const value = useMemo<HomeData>(
    () => ({
      status,
      error,
      homeId,
      home,
      devices,
      sensors,
      sounds,
      machines,
      rules,
      alerts,
      today: todayFused,
      monthMachine,
      feedback,
      names,
      ruleMap,
      live,
      now,
      myDeviceId,
      role,
      isOwner: role === 'owner',
      sensorHere: (() => {
        const sns = savedSensor();
        return sns && sns.homeId === homeId ? sns : null;
      })(),
      lastEvent,
      reload,
      ack,
      setHomeId: (id) => {
        setHomeId(id);
        if (!id) setStatus('nohome');
      },
    }),
    [status, error, homeId, home, devices, sensors, sounds, machines, rules, alerts, todayFused, monthMachine, feedback, names, ruleMap, live, now, myDeviceId, role, lastEvent, reload, ack],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Which Betaal (room) an item belongs to: machines by their phone; sounds by where they were taught. */
export function roomOfItem(id: string, sounds: SoundRow[], machines: MachineRow[]): string | null {
  return machines.find((m) => m.id === id)?.device_id ?? sounds.find((s) => s.id === id)?.device_id ?? null;
}

export { itemIdOf };
