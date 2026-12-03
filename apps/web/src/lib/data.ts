import { RuleSchema, type Lang, type Rule } from '@betaal/core';
import { supabase } from './supabase';

/** Data access for sounds, machines, rules, alerts, events and the home row. All rows are scoped by RLS. */

export interface HomePrefs {
  quiet?: { on: boolean; start: number; end: number };
  /** Routine Guardian: sounds that should happen by a time of day (lib/guardian.ts). */
  routines?: import('./guardian').Routine[];
  /** Push unacknowledged alerts to the family's phones after N minutes. */
  escalate?: import('./guardian').Escalation;
}

export interface HomeRow {
  id: string;
  name: string;
  tariff_per_kwh: number;
  ntfy_topic: string | null;
  lang: Lang;
  prefs: HomePrefs;
  /** Saved home-brain state (spec 07, migration 005). */
  engine_state?: unknown;
  brain_device?: string | null;
}

export interface SoundRow {
  id: string;
  home_id: string;
  device_id: string | null;
  name: string;
  mean: number[];
  threshold: number;
  cooldown_ms: number;
  created_at: string;
  /** Null = every Betaal listens for it (shared sounds). */
  listen_on?: string[] | null;
  samples?: number;
  snoozed_until?: string | null;
  /** Ready-made sound key (lib/readySounds.ts), null for taught sounds (migration 007). */
  builtin?: string | null;
  /** Vibration rhythm key (lib/readySounds.ts VIBES), null = by urgency (migration 007). */
  vibe?: string | null;
}

export interface MachineRow {
  id: string;
  home_id: string;
  device_id: string | null;
  name: string;
  rated_watts: number | null;
  on_threshold: number | null;
  off_threshold: number | null;
  created_at: string;
}

export interface RuleRow {
  id: string;
  home_id: string;
  body: unknown;
  enabled: boolean;
  created_at: string;
}

export interface AlertRow {
  id: string;
  home_id: string;
  rule_id: string | null;
  device_id: string | null;
  kind: string | null;
  severity: 'critical' | 'warning' | 'info' | 'success';
  message: string;
  data: Record<string, unknown> | null;
  ts: string;
  acknowledged_at: string | null;
}

export interface FullEventRow {
  id: string;
  device_id: string | null;
  type: string;
  ref_id: string;
  state: string | null;
  confidence: number | null;
  ts: string;
}

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

// ── Home ─────────────────────────────────────────────────────────────────────

export async function getHome(homeId: string): Promise<HomeRow> {
  const { data, error } = await supabase().from('homes').select('*').eq('id', homeId).single();
  fail(error);
  const row = data as HomeRow;
  return {
    ...row,
    tariff_per_kwh: Number(row.tariff_per_kwh),
    lang: (['en', 'hi', 'kn'].includes(row.lang) ? row.lang : 'en') as Lang,
    prefs: (row.prefs ?? {}) as HomePrefs,
  };
}

export async function updateHome(homeId: string, patch: Partial<Pick<HomeRow, 'name' | 'tariff_per_kwh' | 'ntfy_topic' | 'lang' | 'prefs'>>): Promise<void> {
  // RLS lets only the owner update a home; a blocked update returns no rows, not an error.
  const { data, error } = await supabase().from('homes').update(patch).eq('id', homeId).select('id');
  fail(error);
  if (!data || data.length === 0) throw new Error(OWNER_ONLY);
}

/** Message for an action only the home's owner may do (shown in a toast). */
export const OWNER_ONLY = 'Only the home owner can change this. Sign in with the owner’s email in Settings.';

// ── Sounds & machines ────────────────────────────────────────────────────────

export async function listSounds(homeId: string): Promise<SoundRow[]> {
  const { data, error } = await supabase().from('sounds').select('*').eq('home_id', homeId).order('created_at');
  fail(error);
  return (data ?? []) as SoundRow[];
}

export async function listMachines(homeId: string): Promise<MachineRow[]> {
  const { data, error } = await supabase().from('machines').select('*').eq('home_id', homeId).order('created_at');
  fail(error);
  return ((data ?? []) as MachineRow[]).map((m) => ({
    ...m,
    on_threshold: m.on_threshold === null ? null : Number(m.on_threshold),
    off_threshold: m.off_threshold === null ? null : Number(m.off_threshold),
  }));
}

/** Only the mean embedding is stored: raw audio never leaves the phone. */
export async function saveSound(row: Omit<SoundRow, 'created_at'>): Promise<void> {
  const { error } = await supabase().from('sounds').upsert(row, { onConflict: 'id' });
  fail(error);
}

export async function updateSound(id: string, patch: Partial<Pick<SoundRow, 'name' | 'threshold' | 'listen_on' | 'snoozed_until' | 'mean' | 'samples' | 'vibe'>>): Promise<void> {
  const { error } = await supabase().from('sounds').update(patch).eq('id', id);
  fail(error);
}

export async function deleteSound(id: string): Promise<void> {
  const { error } = await supabase().from('sounds').delete().eq('id', id);
  fail(error);
}

export async function saveMachine(row: Omit<MachineRow, 'created_at'>): Promise<void> {
  const { error } = await supabase().from('machines').upsert(row, { onConflict: 'id' });
  fail(error);
}

export async function updateMachine(id: string, patch: Partial<Pick<MachineRow, 'name' | 'rated_watts' | 'on_threshold' | 'off_threshold'>>): Promise<void> {
  const { error } = await supabase().from('machines').update(patch).eq('id', id);
  fail(error);
}

export async function deleteMachine(id: string): Promise<void> {
  const { error } = await supabase().from('machines').delete().eq('id', id);
  fail(error);
}

// ── Rules ────────────────────────────────────────────────────────────────────

export interface StoredRule {
  rule: Rule;
  createdAt: string;
}

/** Rules are validated with the shared zod schema; the row's `enabled` column wins over the body. */
export function parseRuleRow(row: RuleRow): StoredRule | null {
  const parsed = RuleSchema.safeParse({ ...(row.body as object), id: row.id, enabled: row.enabled });
  return parsed.success ? { rule: parsed.data, createdAt: row.created_at } : null;
}

export async function listRules(homeId: string): Promise<StoredRule[]> {
  const { data, error } = await supabase().from('rules').select('*').eq('home_id', homeId).order('created_at');
  fail(error);
  return ((data ?? []) as RuleRow[]).map(parseRuleRow).filter((r): r is StoredRule => r !== null);
}

export async function saveRule(homeId: string, rule: Rule): Promise<void> {
  const valid = RuleSchema.parse(rule);
  const { error } = await supabase()
    .from('rules')
    .upsert({ id: valid.id, home_id: homeId, body: valid, enabled: valid.enabled }, { onConflict: 'id' });
  fail(error);
}

export async function setRuleEnabled(id: string, enabled: boolean): Promise<void> {
  const { error } = await supabase().from('rules').update({ enabled }).eq('id', id);
  fail(error);
}

export async function deleteRule(id: string): Promise<void> {
  const { error } = await supabase().from('rules').delete().eq('id', id);
  fail(error);
}

// ── Alerts & events ──────────────────────────────────────────────────────────

export async function listAlerts(homeId: string, limit = 30): Promise<AlertRow[]> {
  const { data, error } = await supabase().from('alerts').select('*').eq('home_id', homeId).order('ts', { ascending: false }).limit(limit);
  fail(error);
  return (data ?? []) as AlertRow[];
}

/** Insert an alert unless a row with this (deterministic) id exists. True if this call inserted it. */
export async function insertAlertOnce(row: Omit<AlertRow, 'acknowledged_at'>): Promise<boolean> {
  const { data, error } = await supabase().from('alerts').upsert(row, { onConflict: 'id', ignoreDuplicates: true }).select('id');
  fail(error);
  return (data ?? []).length > 0;
}

/** Claim the escalation of an alert: true only for the one caller that marked it first. */
export async function claimEscalation(row: AlertRow, at: number): Promise<boolean> {
  const { data, error } = await supabase()
    .from('alerts')
    .update({ data: { ...(row.data ?? {}), escalated_at: new Date(at).toISOString() } })
    .eq('id', row.id)
    .is('acknowledged_at', null)
    .is('data->>escalated_at', null)
    .select('id');
  if (error) return false;
  return (data ?? []).length > 0;
}

/** Mark an alert acknowledged for the whole home. Retries once if the row has not synced yet. */
export async function acknowledgeAlert(id: string, at: number): Promise<void> {
  const iso = new Date(at).toISOString();
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data, error } = await supabase().from('alerts').update({ acknowledged_at: iso }).eq('id', id).is('acknowledged_at', null).select('id');
    if (!error && data && data.length > 0) return;
    // Already acknowledged elsewhere, or not written yet: check, then wait and retry.
    const { data: row } = await supabase().from('alerts').select('acknowledged_at').eq('id', id).maybeSingle();
    if (row && (row as { acknowledged_at: string | null }).acknowledged_at) return;
    await new Promise((r) => window.setTimeout(r, 3_000));
  }
}

export async function listEventsSince(homeId: string, sinceMs: number, type?: 'sound' | 'machine'): Promise<FullEventRow[]> {
  let q = supabase()
    .from('events')
    .select('id, device_id, type, ref_id, state, confidence, ts')
    .eq('home_id', homeId)
    .gte('ts', new Date(sinceMs).toISOString());
  if (type) q = q.eq('type', type);
  const { data, error } = await q.order('ts', { ascending: false }).limit(3000);
  fail(error);
  // Newest 3000 were fetched; return them oldest first.
  return ((data ?? []) as FullEventRow[]).reverse();
}

/** Start of this month in local time (ms). */
export function startOfMonth(now = Date.now()): number {
  const d = new Date(now);
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Events between two times (History page), oldest first. */
export async function listEventsBetween(homeId: string, fromMs: number, toMs: number): Promise<FullEventRow[]> {
  const { data, error } = await supabase()
    .from('events')
    .select('id, device_id, type, ref_id, state, confidence, ts')
    .eq('home_id', homeId)
    .gte('ts', new Date(fromMs).toISOString())
    .lt('ts', new Date(toMs).toISOString())
    .order('ts', { ascending: true })
    .limit(5000);
  fail(error);
  return (data ?? []) as FullEventRow[];
}

export async function listAlertsBetween(homeId: string, fromMs: number, toMs: number): Promise<AlertRow[]> {
  const { data, error } = await supabase()
    .from('alerts')
    .select('*')
    .eq('home_id', homeId)
    .gte('ts', new Date(fromMs).toISOString())
    .lt('ts', new Date(toMs).toISOString())
    .order('ts', { ascending: true })
    .limit(2000);
  fail(error);
  return (data ?? []) as AlertRow[];
}

// ── Devices: alert settings, dashboards ─────────────────────────────────────

export async function setDevicePrefs(deviceId: string, prefs: Record<string, unknown>): Promise<void> {
  const { error } = await supabase().rpc('set_device_prefs', { target_device: deviceId, prefs });
  fail(error);
}

const DASH_KEY = 'betaal.dashboardDevice.v1';

/** Register this browser as a dashboard device of the home (once; then reused). */
export async function registerDashboard(homeId: string): Promise<string> {
  let id = localStorage.getItem(DASH_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DASH_KEY, id);
  }
  const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
  const { data, error } = await supabase().rpc('register_dashboard', {
    target_home: homeId,
    device_name: mobile ? 'Phone dashboard' : 'Laptop dashboard',
    client_device: id,
  });
  if (error) {
    // Stale id from another home or account: start over once.
    if (/already used/.test(error.message)) {
      localStorage.removeItem(DASH_KEY);
      return registerDashboard(homeId);
    }
    throw new Error(error.message);
  }
  return data as string;
}

export function savedDashboardId(): string | null {
  return localStorage.getItem(DASH_KEY);
}

// ── Feedback and negative examples (docs/design/feedback-learning.md) ───────

export interface FeedbackRow {
  id: string;
  home_id: string;
  kind: 'wrong' | 'missed';
  alert_id: string | null;
  event_id: string | null;
  sound_id: string | null;
  device_id: string | null;
  created_at: string;
  handled_at: string | null;
}

export async function sendFeedback(row: Omit<FeedbackRow, 'created_at' | 'handled_at'>): Promise<void> {
  const { error } = await supabase().from('feedback').insert(row);
  fail(error);
}

export async function listFeedback(homeId: string, sinceMs: number): Promise<FeedbackRow[]> {
  const { data, error } = await supabase().from('feedback').select('*').eq('home_id', homeId).gte('created_at', new Date(sinceMs).toISOString()).order('created_at', { ascending: false }).limit(200);
  fail(error);
  return (data ?? []) as FeedbackRow[];
}

export async function markFeedbackHandled(id: string): Promise<void> {
  const { error } = await supabase().from('feedback').update({ handled_at: new Date().toISOString() }).eq('id', id).is('handled_at', null);
  fail(error);
}

export interface NegativeRow {
  id: string;
  sound_id: string;
  embedding: number[];
  created_at: string;
}

export async function listNegatives(homeId: string): Promise<NegativeRow[]> {
  const { data, error } = await supabase().from('sound_negatives').select('id, sound_id, embedding, created_at').eq('home_id', homeId).order('created_at').limit(500);
  fail(error);
  return (data ?? []) as NegativeRow[];
}

export async function addNegativeRow(homeId: string, soundId: string, embedding: number[], feedbackId: string): Promise<void> {
  const { error } = await supabase().from('sound_negatives').insert({ home_id: homeId, sound_id: soundId, embedding, feedback_id: feedbackId });
  fail(error);
}

// ── Realtime ─────────────────────────────────────────────────────────────────

type Table = 'sounds' | 'machines' | 'rules' | 'alerts' | 'events' | 'homes' | 'devices' | 'feedback' | 'sound_negatives' | 'chats' | 'chat_messages';

export interface Change<T> {
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  row: T | null;
  old: Partial<T> | null;
}

/** Watch one table for this home. Returns an unsubscribe function. */
export function watchTable<T>(homeId: string, table: Table, onChange: (c: Change<T>) => void, onStatus?: (live: boolean) => void): () => void {
  const filter = table === 'homes' ? `id=eq.${homeId}` : `home_id=eq.${homeId}`;
  const channel = supabase()
    .channel(`${table}:${homeId}:${Math.random().toString(36).slice(2, 8)}`)
    .on('postgres_changes', { event: '*', schema: 'public', table, filter }, (payload) => {
      const p = payload as unknown as { eventType: Change<T>['type']; new: T; old: Partial<T> };
      onChange({
        type: p.eventType,
        row: p.eventType === 'DELETE' ? null : p.new,
        old: p.old && Object.keys(p.old).length > 0 ? p.old : null,
      });
    })
    .subscribe((status) => onStatus?.(status === 'SUBSCRIBED'));
  return () => {
    void supabase().removeChannel(channel);
  };
}

/** Start of today in the user's local time zone (ms). */
export function startOfToday(now = Date.now()): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Local time-zone offset in minutes east of UTC (IST = 330), for the stats helpers. */
export function tzOffsetMinutes(now = Date.now()): number {
  return -new Date(now).getTimezoneOffset();
}
