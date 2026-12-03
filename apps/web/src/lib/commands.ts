import { supabase } from './supabase';
import { setDevicePrefs } from './data';

/**
 * One-off commands from a dashboard to a Betaal phone over Realtime Broadcast (`cmd:<homeId>`).
 * Used for "teach this sound on the Kitchen Betaal" from the chat. Nothing is stored; if the
 * phone is closed the command is simply missed (the chat says so).
 */
export interface TeachCommand {
  type: 'teach';
  deviceId: string;
  name: string;
}

/**
 * Ask a Betaal to teach a sound. Written into that device's row (`alert_prefs.teach_request`),
 * which every Betaal already watches (poll + realtime), so it arrives even when a Broadcast
 * channel can't be opened. A quick Broadcast is also tried for an instant banner.
 */
export async function sendCommand(homeId: string, cmd: TeachCommand, currentPrefs: Record<string, unknown> | null | undefined): Promise<void> {
  const request: TeachRequest = { id: crypto.randomUUID(), name: cmd.name.slice(0, 40), at: Date.now() };
  await setDevicePrefs(cmd.deviceId, { ...(currentPrefs ?? {}), teach_request: request });
  void broadcastOnce(homeId, { ...cmd, requestId: request.id }).catch(() => {});
}

export interface TeachRequest {
  id: string;
  name: string;
  at: number;
}

/** A teach request from the device row, if it is fresh (10 min) and not yet shown on this phone. */
export function pendingTeach(prefs: Record<string, unknown> | null | undefined, now = Date.now()): TeachRequest | null {
  const r = prefs?.teach_request as Partial<TeachRequest> | undefined;
  if (!r || typeof r.id !== 'string' || typeof r.name !== 'string' || typeof r.at !== 'number') return null;
  if (Math.abs(now - r.at) > 10 * 60_000) return null;
  if (seenTeach().includes(r.id)) return null;
  return { id: r.id, name: r.name.slice(0, 40), at: r.at };
}
const SEEN_KEY = 'betaal.teachSeen.v1';
function seenTeach(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
export function markTeachSeen(id: string): void {
  localStorage.setItem(SEEN_KEY, JSON.stringify([...seenTeach().filter((x) => x !== id), id].slice(-20)));
}

async function broadcastOnce(homeId: string, payload: TeachCommand & { requestId: string }): Promise<void> {
  // This client already listens on the topic (a Betaal's Ask tab): don't open and then remove a
  // second copy of it, which would also drop the listener. The device row still carries it.
  if (supabase().getChannels().some((c) => c.topic === `realtime:cmd:${homeId}`)) return;
  const ch = supabase().channel(`cmd:${homeId}`, { config: { broadcast: { self: false } } });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('timeout')), 4_000);
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          window.clearTimeout(timer);
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          window.clearTimeout(timer);
          reject(new Error(status));
        }
      });
    });
    await ch.send({ type: 'broadcast', event: payload.type, payload });
  } finally {
    void supabase().removeChannel(ch);
  }
}

export function listenCommands(homeId: string, onTeach: (c: TeachCommand & { requestId?: string }) => void): () => void {
  const ch = supabase()
    .channel(`cmd:${homeId}`, { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'teach' }, ({ payload }) => {
      const c = payload as TeachCommand & { requestId?: string };
      if (c && c.type === 'teach' && typeof c.deviceId === 'string' && typeof c.name === 'string') onTeach({ ...c, name: c.name.slice(0, 40) });
    })
    .subscribe();
  return () => void supabase().removeChannel(ch);
}
