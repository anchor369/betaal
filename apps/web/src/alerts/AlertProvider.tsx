import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { nextRepeat, patternFor, type AlertSeverity } from '@betaal/core';
import { sendNtfy } from './ntfy';
import { cancelSpeech, enqueueSpeech } from './speak';
import { playAlarm } from './chime';
import { probeTorch, requestBlink, stopTorch } from './torch';
import { vibrateLoop } from './vibrate';
import type { AlertSettings, AlertSync, BetaalAlert } from './types';

const SETTINGS_KEY = 'betaal.alertSettings.v1';
const SEEN_KEY = 'betaal.seenAlerts.v1';

const PRIORITY: Record<AlertSeverity, number> = { critical: 3, warning: 2, success: 1, info: 1 };

const DEFAULT_SETTINGS: AlertSettings = {
  lang: 'en-IN',
  silent: false,
  ntfyTopic: '',
  torch: 'off',
  speakMode: 'heard',
  sound: true,
  vibrate: true,
  torchPref: true,
  volume: 'normal',
  quiet: { on: false, start: 22 * 60, end: 6 * 60 },
};

/** Inside quiet hours (which may wrap past midnight)? */
export function inQuietHours(q: AlertSettings['quiet'], now = new Date()): boolean {
  if (!q.on) return false;
  const m = now.getHours() * 60 + now.getMinutes();
  return q.start <= q.end ? m >= q.start && m < q.end : m >= q.start || m < q.end;
}

function loadSettings(): AlertSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<AlertSettings>) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Dedup: each alert id is shown at most once per device (per browser session). */
function markSeen(id: string): boolean {
  try {
    const seen = new Set<string>(JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? '[]') as string[]);
    if (seen.has(id)) return false;
    seen.add(id);
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-200)));
    return true;
  } catch {
    return true;
  }
}

interface AlertContextValue {
  /** Oldest unacknowledged alert, shown full-screen. */
  current: BetaalAlert | null;
  /** How many more alerts wait behind the current one. */
  waiting: number;
  settings: AlertSettings;
  updateSettings: (patch: Partial<AlertSettings>) => void;
  /** Raise an alert detected on THIS device (also pushes to ntfy). */
  raise: (alert: BetaalAlert) => void;
  acknowledge: (id: string) => void;
  /** "Got it to all": acknowledge every waiting alert on every device. */
  acknowledgeAll: () => void;
  /** Every alert waiting on this device, most urgent first. */
  queue: BetaalAlert[];
  /** Ask for camera permission and test the torch. Call only from a button tap. */
  enableTorch: () => Promise<boolean>;
}

const AlertContext = createContext<AlertContextValue | null>(null);

export function useAlerts(): AlertContextValue {
  const ctx = useContext(AlertContext);
  if (!ctx) throw new Error('useAlerts must be used inside <AlertProvider>');
  return ctx;
}

interface Running {
  controller: AbortController;
  repeatTimer?: number;
}

export function AlertProvider({ children, sync }: { children: ReactNode; sync?: AlertSync }) {
  const [settings, setSettings] = useState<AlertSettings>(loadSettings);
  const [queue, setQueue] = useState<BetaalAlert[]>([]);
  const settingsRef = useRef(settings);
  const running = useRef(new Map<string, Running>());
  const acked = useRef(new Set<string>());

  useEffect(() => {
    settingsRef.current = settings;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }, [settings]);

  const updateSettings = useCallback((patch: Partial<AlertSettings>) => {
    setSettings((s) => ({ ...s, ...patch }));
  }, []);

  /** Fire every output channel once for this alert. */
  const fireChannels = useCallback((alert: BetaalAlert, push: boolean) => {
    const s = settingsRef.current;
    const p = patternFor(alert.severity);
    const prev = running.current.get(alert.id);
    prev?.controller.abort();
    const controller = new AbortController();
    running.current.set(alert.id, { controller, repeatTimer: prev?.repeatTimer });

    // Screen flash is always on (AlertTakeover). Everything else follows this device's choices.
    const quiet = alert.severity !== 'critical' && inQuietHours(s.quiet);
    if (s.vibrate) vibrateLoop(alert.vibe?.length ? alert.vibe : p.vibrate, p.cycleGapMs, p.lightTimeoutMs, controller.signal);

    if (s.torch === 'on' && s.torchPref) {
      void requestBlink(p.torch, p.cycleGapMs, p.lightTimeoutMs, controller.signal).then((ok) => {
        if (!ok) setSettings((cur) => ({ ...cur, torch: 'unavailable' }));
      });
    }

    if (!s.silent && !quiet && s.sound) playAlarm(alert.severity, s.volume, controller.signal);

    // `speak` on the alert = "this device heard it" (default true for alerts raised here).
    const heardHere = alert.speak !== false;
    const mayTalk = s.speakMode === 'all' || (s.speakMode === 'heard' && heardHere);
    if (!s.silent && !quiet && mayTalk) {
      // Let the alarm finish first so the sentence is not drowned out.
      const delay = s.sound ? (alert.severity === 'critical' ? 1900 : 900) : 0;
      window.setTimeout(() => {
        if (controller.signal.aborted) return;
        enqueueSpeech({ id: alert.id, text: alert.message, lang: s.lang, fallbackEn: alert.spokenEn, priority: PRIORITY[alert.severity] });
      }, delay);
    }
    if (push && s.ntfyTopic) void sendNtfy(s.ntfyTopic, alert.severity, alert.message);
  }, []);

  /** Critical alerts repeat every 60 s, at most 5 times, until acknowledged. */
  const scheduleRepeat = useCallback(
    (alert: BetaalAlert, push: boolean) => {
      const at = nextRepeat(alert, Date.now());
      if (at === null) return;
      const timer = window.setTimeout(() => {
        if (acked.current.has(alert.id)) return;
        fireChannels(alert, push);
        scheduleRepeat(alert, push);
      }, Math.max(0, at - Date.now()));
      const r = running.current.get(alert.id);
      if (r) r.repeatTimer = timer;
    },
    [fireChannels],
  );

  const queueRef = useRef<BetaalAlert[]>([]);
  useEffect(() => void (queueRef.current = queue), [queue]);
  const lastSpokenByGroup = useRef(new Map<string, number>());

  const show = useCallback(
    (alert: BetaalAlert, push: boolean) => {
      if (acked.current.has(alert.id) || !markSeen(alert.id)) return;
      // Same rule again while its card is still up: merge ("×3") instead of stacking.
      const same = alert.group ? queueRef.current.find((a) => a.group === alert.group) : undefined;
      let merged = alert;
      if (same) {
        merged = { ...alert, count: (same.count ?? 1) + 1 };
        acked.current.add(same.id);
        const r = running.current.get(same.id);
        r?.controller.abort();
        if (r?.repeatTimer) window.clearTimeout(r.repeatTimer);
        running.current.delete(same.id);
        cancelSpeech(same.id);
        // The older copy is folded into this card: mark it seen for the whole home.
        void sync?.acknowledge(same.id, Date.now());
      }
      setQueue((q) =>
        [...q.filter((a) => a.id !== same?.id), merged].sort((a, b) => PRIORITY[b.severity] - PRIORITY[a.severity] || a.createdAt - b.createdAt),
      );
      // Speak a merged repeat at most every 30 s.
      const g = alert.group;
      const quietRepeat = !!(same && g && Date.now() - (lastSpokenByGroup.current.get(g) ?? 0) < 30_000);
      if (g && !quietRepeat) lastSpokenByGroup.current.set(g, Date.now());
      fireChannels(quietRepeat ? { ...merged, speak: false } : merged, push);
      scheduleRepeat(merged, push);
    },
    [fireChannels, scheduleRepeat, sync],
  );

  const stop = useCallback((id: string) => {
    acked.current.add(id);
    const r = running.current.get(id);
    if (r) {
      r.controller.abort();
      if (r.repeatTimer) window.clearTimeout(r.repeatTimer);
      running.current.delete(id);
    }
    cancelSpeech(id);
    setQueue((q) => {
      const next = q.filter((a) => a.id !== id);
      if (next.length === 0) void stopTorch();
      return next;
    });
  }, []);

  const raise = useCallback((alert: BetaalAlert) => show(alert, true), [show]);

  const acknowledge = useCallback(
    (id: string) => {
      stop(id);
      void sync?.acknowledge(id, Date.now());
    },
    [stop, sync],
  );

  const acknowledgeAll = useCallback(() => {
    for (const a of queueRef.current) {
      stop(a.id);
      void sync?.acknowledge(a.id, Date.now());
    }
    void stopTorch();
  }, [stop, sync]);

  useEffect(() => {
    if (!sync) return;
    return sync.subscribe(
      (remote) => show(remote, false),
      (id) => stop(id),
    );
  }, [sync, show, stop]);

  useEffect(
    () => () => {
      for (const r of running.current.values()) {
        r.controller.abort();
        if (r.repeatTimer) window.clearTimeout(r.repeatTimer);
      }
    },
    [],
  );

  const enableTorch = useCallback(async () => {
    const ok = await probeTorch();
    setSettings((s) => ({ ...s, torch: ok ? 'on' : 'unavailable' }));
    return ok;
  }, []);

  const value = useMemo<AlertContextValue>(
    () => ({
      current: queue[0] ?? null,
      waiting: Math.max(0, queue.length - 1),
      settings,
      updateSettings,
      raise,
      acknowledge,
      acknowledgeAll,
      queue,
      enableTorch,
    }),
    [queue, settings, updateSettings, raise, acknowledge, acknowledgeAll, enableTorch],
  );

  return <AlertContext.Provider value={value}>{children}</AlertContext.Provider>;
}
