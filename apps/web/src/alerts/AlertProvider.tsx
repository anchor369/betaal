import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { nextRepeat, patternFor, type AlertSeverity } from '@betaal/core';
import { sendNtfy } from './ntfy';
import { cancelSpeech, enqueueSpeech } from './speak';
import { blinkTorch, probeTorch } from './torch';
import { vibrateLoop } from './vibrate';
import type { AlertSettings, AlertSync, BetaalAlert } from './types';

const SETTINGS_KEY = 'betaal.alertSettings.v1';
const SEEN_KEY = 'betaal.seenAlerts.v1';

const PRIORITY: Record<AlertSeverity, number> = { critical: 3, warning: 2, success: 1, info: 1 };

const DEFAULT_SETTINGS: AlertSettings = { lang: 'en-IN', silent: false, ntfyTopic: '', torch: 'off' };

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

    vibrateLoop(p.vibrate, p.cycleGapMs, p.lightTimeoutMs, controller.signal);

    if (s.torch === 'on') {
      void blinkTorch(p.torch, p.cycleGapMs, p.lightTimeoutMs, controller.signal).then((ok) => {
        if (!ok) setSettings((cur) => ({ ...cur, torch: 'unavailable' }));
      });
    }

    if (!s.silent && alert.speak !== false) {
      enqueueSpeech({ id: alert.id, text: alert.message, lang: s.lang, fallbackEn: alert.spokenEn, priority: PRIORITY[alert.severity] });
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

  const show = useCallback(
    (alert: BetaalAlert, push: boolean) => {
      if (acked.current.has(alert.id) || !markSeen(alert.id)) return;
      setQueue((q) => [...q, alert].sort((a, b) => PRIORITY[b.severity] - PRIORITY[a.severity] || a.createdAt - b.createdAt));
      fireChannels(alert, push);
      scheduleRepeat(alert, push);
    },
    [fireChannels, scheduleRepeat],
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
    setQueue((q) => q.filter((a) => a.id !== id));
  }, []);

  const raise = useCallback((alert: BetaalAlert) => show(alert, true), [show]);

  const acknowledge = useCallback(
    (id: string) => {
      stop(id);
      void sync?.acknowledge(id, Date.now());
    },
    [stop, sync],
  );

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
      enableTorch,
    }),
    [queue, settings, updateSettings, raise, acknowledge, enableTorch],
  );

  return <AlertContext.Provider value={value}>{children}</AlertContext.Provider>;
}
