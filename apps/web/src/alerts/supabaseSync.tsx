import { createContext, useContext, useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { acknowledgeAlert, watchTable, type AlertRow } from '../lib/data';
import type { AlertSync, BetaalAlert } from './types';

/** Alerts older than this when they reach a device (e.g. flushed after a long outage) are listed, not flashed. */
const FRESH_MS = 10 * 60_000;

/**
 * Cross-device alerts over Supabase realtime: an alert raised on the sensor phone
 * flashes on every open dashboard, and "Got it" on any device clears it everywhere.
 */
export function supabaseAlertSync(homeId: string, render: (row: AlertRow) => BetaalAlert | null): AlertSync {
  return {
    subscribe(onRemoteAlert, onRemoteAck) {
      return watchTable<AlertRow>(homeId, 'alerts', (c) => {
        const row = c.row;
        if (!row) return;
        if (row.acknowledged_at) {
          onRemoteAck(row.id);
          return;
        }
        if (c.type === 'INSERT' && Date.now() - Date.parse(row.ts) < FRESH_MS) {
          const alert = render(row);
          if (alert) onRemoteAlert(alert);
        }
      });
    },
    acknowledge(id, at) {
      return acknowledgeAlert(id, at).catch(() => undefined);
    },
  };
}

export const SetAlertSyncContext = createContext<Dispatch<SetStateAction<AlertSync | undefined>> | null>(null);

/** Connect the app-wide AlertProvider to this home while the calling page is mounted. */
export function useHomeAlertSync(homeId: string | null, render: (row: AlertRow) => BetaalAlert | null): void {
  const setSync = useContext(SetAlertSyncContext);
  const renderRef = useRef(render);
  renderRef.current = render;
  useEffect(() => {
    if (!homeId || !setSync) return;
    const sync = supabaseAlertSync(homeId, (row) => renderRef.current(row));
    setSync(() => sync);
    return () => setSync(undefined);
  }, [homeId, setSync]);
}
