import { supabase } from './supabase';

const HOME_KEY = 'betaal.homeId.v1';
const DEVICE_KEY = 'betaal.device.v1';
/** The Betaal this phone was, kept after unpairing so re-pairing restores the same Betaal. */
const PREV_DEVICE_KEY = 'betaal.device.prev.v1';

export interface SensorIdentity {
  homeId: string;
  deviceId: string;
  name: string;
}

export interface DeviceRow {
  id: string;
  name: string;
  kind: 'sensor' | 'dashboard';
  last_seen: string;
  /** Pairing time (migration 005): the oldest online Betaal becomes the home brain. */
  created_at?: string;
  /** devices.alert_prefs (migration 005); `{}` until someone sets it. */
  alert_prefs?: Record<string, unknown> | null;
}

/** A device counts as online if it sent a heartbeat in the last 90 s. */
export const ONLINE_WINDOW_MS = 90_000;

export function isOnline(lastSeen: string, now = Date.now()): boolean {
  return now - Date.parse(lastSeen) < ONLINE_WINDOW_MS;
}

/** Sign in anonymously once per browser; the session is kept in localStorage. */
export async function ensureAnonSession(): Promise<string> {
  const sb = supabase();
  const { data } = await sb.auth.getSession();
  if (data.session) return data.session.user.id;
  const { data: signed, error } = await sb.auth.signInAnonymously();
  if (error || !signed.user) throw new Error(error?.message ?? 'Anonymous sign-in failed. Is it enabled in Supabase Auth settings?');
  return signed.user.id;
}

/**
 * The signed-in person's home, or null if they have none yet (a new device: the
 * dashboard then offers "Sign in with email" or "Start a new home"). Never creates one.
 */
export async function findHome(): Promise<string | null> {
  const sb = supabase();
  const userId = await ensureAnonSession();
  const saved = localStorage.getItem(HOME_KEY);
  if (saved) {
    const { data } = await sb.from('homes').select('id').eq('id', saved).maybeSingle();
    if (data) return saved;
  }
  const { data: owned } = await sb.from('home_members').select('home_id').eq('user_id', userId).eq('role', 'owner').limit(1).maybeSingle();
  if (owned?.home_id) {
    localStorage.setItem(HOME_KEY, owned.home_id as string);
    return owned.home_id as string;
  }
  // A Betaal phone opening the dashboard: show its own home (read and manage, no owner-only actions).
  const sensor = savedSensor();
  if (sensor) {
    const { data } = await sb.from('homes').select('id').eq('id', sensor.homeId).maybeSingle();
    if (data) return sensor.homeId;
  }
  return null;
}

export async function createHome(name: string): Promise<string> {
  await ensureAnonSession();
  const { data: created, error } = await supabase().rpc('create_home', { home_name: name.trim() || 'My home' });
  if (error || !created) throw new Error(error?.message ?? 'Could not create a home');
  localStorage.setItem(HOME_KEY, created as string);
  return created as string;
}

export function forgetHome(): void {
  localStorage.removeItem(HOME_KEY);
}

/** The owner's home: reuse the saved one, else one we own, else create "My home". */
export async function getOrCreateHome(): Promise<string> {
  const sb = supabase();
  const userId = await ensureAnonSession();

  const saved = localStorage.getItem(HOME_KEY);
  if (saved) {
    const { data } = await sb.from('homes').select('id').eq('id', saved).maybeSingle();
    if (data) return saved;
  }

  const { data: owned } = await sb
    .from('home_members')
    .select('home_id')
    .eq('user_id', userId)
    .eq('role', 'owner')
    .limit(1)
    .maybeSingle();
  if (owned?.home_id) {
    localStorage.setItem(HOME_KEY, owned.home_id as string);
    return owned.home_id as string;
  }

  const { data: created, error } = await sb.rpc('create_home', { home_name: 'My home' });
  if (error || !created) throw new Error(error?.message ?? 'Could not create a home');
  localStorage.setItem(HOME_KEY, created as string);
  return created as string;
}

/** 6-character code, valid 10 minutes, single use. Owner only. */
export async function createPairCode(homeId: string): Promise<{ code: string; expiresAt: number }> {
  const { data, error } = await supabase().rpc('create_pair_code', { target_home: homeId });
  if (error || !data) throw new Error(error?.message ?? 'Could not create a pairing code');
  return { code: data as string, expiresAt: Date.now() + 10 * 60_000 };
}

export function pairUrl(code: string): string {
  return `${window.location.origin}/s?pair=${encodeURIComponent(code)}`;
}

export type JoinError = 'invalid' | 'used' | 'expired' | 'auth' | 'unknown';

/** Join a home from a pairing code and register this phone as a sensor. */
export async function joinHome(code: string, deviceName: string): Promise<SensorIdentity | { error: JoinError; message: string }> {
  try {
    await ensureAnonSession();
  } catch (e) {
    return { error: 'auth', message: (e as Error).message };
  }
  // Send the Betaal this phone remembers: the server reuses it (same name and history)
  // instead of adding a duplicate, if it is still a Betaal of that home (migration 006).
  const prev = savedSensor()?.deviceId ?? previousSensorId();
  const { data, error } = await supabase().rpc('join_home', { pair_code: code, device_name: deviceName, prev_device: prev });
  if (error) {
    const m = error.message;
    const kind: JoinError = m.includes('expired') ? 'expired' : m.includes('used') ? 'used' : m.includes('invalid') ? 'invalid' : 'unknown';
    return { error: kind, message: m };
  }
  const row = (Array.isArray(data) ? data[0] : data) as { joined_home_id: string; joined_device_id: string } | undefined;
  if (!row) return { error: 'unknown', message: 'No device returned' };
  // The server may have picked the name ("Betaal 2") or kept this phone's existing one.
  const { data: dev } = await supabase().from('devices').select('name').eq('id', row.joined_device_id).maybeSingle();
  const name = (dev as { name?: string } | null)?.name ?? (deviceName || 'Betaal');
  const identity: SensorIdentity = { homeId: row.joined_home_id, deviceId: row.joined_device_id, name };
  localStorage.setItem(DEVICE_KEY, JSON.stringify(identity));
  localStorage.removeItem(PREV_DEVICE_KEY);
  return identity;
}

function previousSensorId(): string | null {
  return localStorage.getItem(PREV_DEVICE_KEY);
}

/** This phone's sensor identity, if it has been paired. */
export function savedSensor(): SensorIdentity | null {
  try {
    const raw = localStorage.getItem(DEVICE_KEY);
    return raw ? (JSON.parse(raw) as SensorIdentity) : null;
  } catch {
    return null;
  }
}

/** Keep the saved name in step with the server (renamed from a dashboard or the chat). */
export function updateSensorName(deviceId: string, name: string): void {
  const cur = savedSensor();
  if (cur && cur.deviceId === deviceId && cur.name !== name) localStorage.setItem(DEVICE_KEY, JSON.stringify({ ...cur, name }));
}

/** Stop being a Betaal on this phone. The id is remembered so a re-pair restores the same Betaal. */
export function forgetSensor(): void {
  const id = savedSensor()?.deviceId;
  if (id) localStorage.setItem(PREV_DEVICE_KEY, id);
  localStorage.removeItem(DEVICE_KEY);
}

/** The caller's role in a home: 'owner', 'sensor' or null (migration 006). */
export async function myRole(homeId: string): Promise<'owner' | 'sensor' | null> {
  const { data, error } = await supabase().rpc('my_role', { target_home: homeId });
  if (error) return null;
  return data === 'owner' || data === 'sensor' ? data : null;
}

/** `offsetMs` = server clock − this phone's clock (≈, half the round trip): a phone with a wrong clock is corrected. */
export type HeartbeatStatus = { ok: true; at: string; offsetMs: number } | { ok: false; message: string; lost: boolean };

/**
 * Mark this phone as seen (server clock) now, every 30 s, and when the tab comes back.
 * Reports each result so the sensor screen can show it. Returns a stop function.
 */
export function startHeartbeat(deviceId: string, onStatus?: (s: HeartbeatStatus) => void, everyMs = 30_000): () => void {
  const beat = async () => {
    try {
      const sent = Date.now();
      const { data, error } = await supabase().rpc('heartbeat', { device: deviceId });
      const got = Date.now();
      if (error) {
        onStatus?.({ ok: false, message: error.message, lost: error.message.includes('device not found') });
      } else {
        const server = Date.parse(String(data));
        onStatus?.({ ok: true, at: String(data), offsetMs: Number.isFinite(server) ? Math.round(server - (sent + got) / 2) : 0 });
      }
    } catch (e) {
      onStatus?.({ ok: false, message: (e as Error).message, lost: false });
    }
  };
  void beat();
  const id = window.setInterval(() => void beat(), everyMs);
  const onVisible = () => {
    if (document.visibilityState === 'visible') void beat();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.clearInterval(id);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

export async function listDevices(homeId: string): Promise<DeviceRow[]> {
  const { data, error } = await supabase()
    .from('devices')
    .select('*')
    .eq('home_id', homeId)
    .order('last_seen', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as DeviceRow[];
}

/** Live device changes (heartbeats, new pairings). Returns an unsubscribe function. */
export function watchDevices(homeId: string, onChange: () => void, onStatus?: (live: boolean) => void): () => void {
  const channel = supabase()
    .channel(`devices:${homeId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'devices', filter: `home_id=eq.${homeId}` }, onChange)
    .subscribe((status) => onStatus?.(status === 'SUBSCRIBED'));
  return () => {
    void supabase().removeChannel(channel);
  };
}

export interface EventRow {
  id: string;
  device_id: string | null;
  type: string;
  state: string | null;
  ts: string;
}

/** Newest events for the dashboard activity list. */
export async function listRecentEvents(homeId: string, limit = 10): Promise<EventRow[]> {
  const { data, error } = await supabase()
    .from('events')
    .select('id, device_id, type, state, ts')
    .eq('home_id', homeId)
    .order('ts', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as EventRow[];
}

/** Live new events. Returns an unsubscribe function. */
export function watchEvents(homeId: string, onInsert: (row: EventRow) => void): () => void {
  const channel = supabase()
    .channel(`events:${homeId}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'events', filter: `home_id=eq.${homeId}` }, (payload) =>
      onInsert(payload.new as EventRow),
    )
    .subscribe();
  return () => {
    void supabase().removeChannel(channel);
  };
}

export interface PairCodeStatus {
  used: boolean;
  deviceId: string | null;
  deviceName: string | null;
}

/** Has this pairing code been scanned yet? Owner only. */
export async function pairCodeStatus(code: string): Promise<PairCodeStatus> {
  const { data, error } = await supabase().rpc('pair_code_status', { pair_code: code });
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as { used: boolean; device_id: string | null; device_name: string | null } | undefined;
  return { used: row?.used ?? false, deviceId: row?.device_id ?? null, deviceName: row?.device_name ?? null };
}

/** Remove a device. The owner can remove any; a phone can remove itself. */
export async function removeDevice(deviceId: string): Promise<void> {
  const { error } = await supabase().rpc('remove_device', { device: deviceId });
  if (error) throw new Error(error.message);
}

export async function renameDevice(deviceId: string, name: string): Promise<void> {
  const { error } = await supabase().rpc('rename_device', { device: deviceId, new_name: name });
  if (error) throw new Error(error.message);
}
