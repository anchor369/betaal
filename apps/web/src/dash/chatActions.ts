import type { Key } from '../i18n';
import { sendCommand } from '../lib/commands';
import { setDevicePrefs, updateHome, updateSound } from '../lib/data';
import { DEFAULT_ESCALATION, fmtMinutes } from '../lib/guardian';
import { renameDevice } from '../lib/home';
import { isVibe, readySound, VIBES, type VibeKey } from '../lib/readySounds';
import { devicePrefsOf, type HomeData } from './HomeData';
import { setReadySound } from './ReadySounds';

/**
 * Things the chat can DO (with a confirm button), so nobody has to find the right setting.
 * Gemini only proposes an action with ids from the lists it was given; this file checks every
 * field against the home's real data, writes the sentence the person confirms, and runs it.
 */

export type ChatAction =
  | { kind: 'snooze'; soundId: string; minutes: number }
  | { kind: 'quiet'; on: boolean; start: number; end: number }
  | { kind: 'rename'; deviceId: string; name: string }
  | { kind: 'speak'; deviceId: string; mode: 'never' | 'heard' | 'all' }
  | { kind: 'vibe'; soundId: string; vibe: VibeKey }
  | { kind: 'ready'; key: string; on: boolean }
  | { kind: 'routine'; soundId: string; by: number; label: string }
  | { kind: 'escalate'; on: boolean; minutes: number }
  | { kind: 'teach'; deviceId: string; name: string }
  | { kind: 'sensitivity'; soundId: string; direction: 'picky' | 'eager'; to?: number };

/** What the chat must ask before it can act, with the choices to tap (answered locally). */
export interface ActionAsk {
  ask: string;
  /** The candidate field a tapped option fills in. */
  field?: 'soundId' | 'deviceId';
  options?: { id: string; name: string }[];
}

/** Lower-case letters and digits only (any script), so "Door bell" matches "doorbell". */
const norm = (v: string) => v.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Find the item the person meant. Gemini should send an id, but may send a name or nothing.
 * Tries: exact id, then a name equal to what Gemini sent, then names that appear in what the
 * person said. Returns one item, or the candidates when it is ambiguous (or none matched).
 */
function resolve<X extends { id: string; name: string }>(items: X[], sent: unknown, said: string): { one?: X; many: X[] } {
  if (typeof sent === 'string') {
    const byId = items.find((x) => x.id === sent);
    if (byId) return { one: byId, many: [] };
    const n = norm(sent);
    const byName = n ? items.filter((x) => norm(x.name) === n) : [];
    if (byName.length === 1) return { one: byName[0], many: [] };
    if (byName.length > 1) return { many: byName };
  }
  const text = norm(said);
  const inText = text ? items.filter((x) => norm(x.name).length >= 3 && text.includes(norm(x.name))) : [];
  if (inText.length === 1) return { one: inText[0], many: [] };
  return { many: inText };
}

/** "60%", "60 percent", "60 प्रतिशत", "ಶೇ 60" in what the person said. */
function percentIn(c: Record<string, unknown>, said: string): number | null {
  const p = Number(c.percent);
  if (Number.isFinite(p) && p > 0 && p <= 100) return p;
  const m = /(\d{1,3})\s*(%|percent|per cent|प्रतिशत|फ़ीसदी|फीसदी)/i.exec(said) ?? /(?:ಶೇ|ಶೇಕಡ)\s*(\d{1,3})/.exec(said);
  const v = m ? Number(m[1]) : NaN;
  return Number.isFinite(v) && v > 0 && v <= 100 ? v : null;
}

type T = (k: Key, v?: Record<string, string | number>) => string;

const hhmm = (v: unknown): number | null => {
  if (typeof v !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h < 24 && mi < 60 ? h * 60 + mi : null;
};
const str = (v: unknown, max = 40) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** A safe action from Gemini's candidate, or a question to ask (what was missing). */
export function parseAction(c: Record<string, unknown>, h: HomeData, t: T, said = ''): ChatAction | ActionAsk {
  const soundOpts = h.sounds.map((x) => ({ id: x.id, name: x.name }));
  const betaalOpts = h.sensors.map((x) => ({ id: x.id, name: x.name }));
  const rs = resolve(soundOpts, c.soundId, said);
  const rb = resolve(betaalOpts, c.deviceId, said);
  const sound = rs.one ? h.sounds.find((x) => x.id === rs.one!.id) : undefined;
  const betaal = rb.one ? h.sensors.find((x) => x.id === rb.one!.id) : undefined;
  const on = c.onOff !== 'off';
  // When it is ambiguous, offer only the matching ones ("door bell" or "Doorbell"), else all.
  const needSound: ActionAsk = { ask: t('actNeedSound'), field: 'soundId', options: (rs.many.length > 1 ? rs.many : soundOpts).slice(0, 8) };
  const needBetaal: ActionAsk = { ask: t('actNeedBetaal'), field: 'deviceId', options: (rb.many.length > 1 ? rb.many : betaalOpts).slice(0, 8) };
  switch (c.action) {
    case 'snooze_sound':
      if (!sound) return needSound;
      return { kind: 'snooze', soundId: sound.id, minutes: Math.min(24 * 60, Math.max(5, Number(c.minutes) || 60)) };
    case 'quiet_hours': {
      const start = hhmm(c.from) ?? 22 * 60;
      const end = hhmm(c.to) ?? 7 * 60;
      return { kind: 'quiet', on, start, end };
    }
    case 'rename_betaal': {
      const name = str(c.name);
      if (!betaal) return needBetaal;
      if (!name) return { ask: t('actNeedName') };
      return { kind: 'rename', deviceId: betaal.id, name };
    }
    case 'speak_mode':
      if (!betaal) return needBetaal;
      return { kind: 'speak', deviceId: betaal.id, mode: c.mode === 'never' || c.mode === 'all' ? c.mode : 'heard' };
    case 'vibration':
      if (!sound) return needSound;
      return { kind: 'vibe', soundId: sound.id, vibe: isVibe(c.vibe) ? c.vibe : 'double' };
    case 'ready_sound':
      if (!readySound(String(c.readyKey))) return { ask: t('actNeedReady') };
      return { kind: 'ready', key: String(c.readyKey), on };
    case 'routine': {
      if (!sound) return needSound;
      const by = hhmm(c.time);
      if (by === null) return { ask: t('actNeedTime') };
      return { kind: 'routine', soundId: sound.id, by, label: str(c.name, 60) ?? t('routineDefaultLabel', { name: sound.name }) };
    }
    case 'escalation':
      return { kind: 'escalate', on, minutes: [2, 5, 10, 15].reduce((best, m) => (Math.abs(m - (Number(c.minutes) || 5)) < Math.abs(best - (Number(c.minutes) || 5)) ? m : best), 5) };
    case 'teach': {
      const name = str(c.name);
      if (!betaal) return needBetaal;
      if (!name) return { ask: t('actNeedName') };
      return { kind: 'teach', deviceId: betaal.id, name };
    }
    case 'sensitivity': {
      if (!sound) return needSound;
      const pct = percentIn(c, said);
      const [lo, hi] = sound.builtin ? [0.15, 0.85] : [0.55, 0.95];
      const to = pct === null ? undefined : Math.round(Math.min(hi, Math.max(lo, pct / 100)) * 100) / 100;
      return { kind: 'sensitivity', soundId: sound.id, direction: c.direction === 'eager' ? 'eager' : 'picky', to };
    }
    default:
      return { ask: t('chatRephrase') } as ActionAsk;
  }
}

/** The sentence the person confirms: written by the app from checked data, never by the model. */
export function describeAction(a: ChatAction, h: HomeData, t: T, lang: 'en' | 'hi' | 'kn'): string {
  const sound = (id: string) => h.names[id] ?? '?';
  const dev = (id: string) => h.devices.find((d) => d.id === id)?.name ?? '?';
  switch (a.kind) {
    case 'snooze':
      return t('actSnooze', { name: sound(a.soundId), min: a.minutes });
    case 'quiet':
      return a.on ? t('actQuietOn', { from: fmtMinutes(a.start), to: fmtMinutes(a.end) }) : t('actQuietOff');
    case 'rename':
      return t('actRename', { old: dev(a.deviceId), name: a.name });
    case 'speak':
      return t('actSpeak', { name: dev(a.deviceId), mode: t(a.mode === 'never' ? 'speakNever' : a.mode === 'all' ? 'speakAll' : 'speakHeard') });
    case 'vibe':
      return t('actVibe', { name: sound(a.soundId), vibe: VIBES[a.vibe].name[lang] });
    case 'ready':
      return t(a.on ? 'actReadyOn' : 'actReadyOff', { name: readySound(a.key)!.name[lang] });
    case 'routine':
      return t('actRoutine', { label: a.label, name: sound(a.soundId), time: fmtMinutes(a.by) });
    case 'escalate':
      return a.on ? t('actEscOn', { min: a.minutes }) : t('actEscOff');
    case 'teach':
      return t('actTeach', { betaal: dev(a.deviceId), name: a.name });
    case 'sensitivity':
      if (a.to !== undefined) return t('actSensTo', { name: sound(a.soundId), pct: Math.round(a.to * 100) });
      return t(a.direction === 'picky' ? 'actPicky' : 'actEager', { name: sound(a.soundId) });
  }
}

/** Do it. Returns the success sentence; throws with a readable message on failure. */
export async function runAction(a: ChatAction, h: HomeData, t: T, lang: 'en' | 'hi' | 'kn'): Promise<string> {
  const homeId = h.homeId!;
  const prefs = h.home?.prefs ?? {};
  switch (a.kind) {
    case 'snooze':
      await updateSound(a.soundId, { snoozed_until: new Date(Date.now() + a.minutes * 60_000).toISOString() });
      await h.reload('items');
      break;
    case 'quiet':
      await updateHome(homeId, { prefs: { ...prefs, quiet: { on: a.on, start: a.start, end: a.end } } });
      await h.reload('home');
      break;
    case 'rename':
      await renameDevice(a.deviceId, a.name);
      await h.reload('devices');
      break;
    case 'speak': {
      const d = h.devices.find((x) => x.id === a.deviceId);
      await setDevicePrefs(a.deviceId, { ...devicePrefsOf(d, 'sensor'), speak: a.mode } as unknown as Record<string, unknown>);
      await h.reload('devices');
      break;
    }
    case 'vibe':
      await updateSound(a.soundId, { vibe: a.vibe });
      await h.reload('items');
      break;
    case 'ready':
      await setReadySound(h, readySound(a.key)!, a.on, lang);
      break;
    case 'routine': {
      const routines = [...(prefs.routines ?? []), { id: crypto.randomUUID(), label: a.label, soundIds: [a.soundId], by: a.by, days: [], on: true }];
      await updateHome(homeId, { prefs: { ...prefs, routines } });
      await h.reload('home');
      break;
    }
    case 'escalate':
      await updateHome(homeId, { prefs: { ...prefs, escalate: { ...(prefs.escalate ?? DEFAULT_ESCALATION), on: a.on, afterMin: a.minutes } } });
      await h.reload('home');
      if (a.on && !h.home?.ntfy_topic) return `${t('actDone')} ${t('escNeedTopic')}`;
      break;
    case 'teach':
      await sendCommand(homeId, { type: 'teach', deviceId: a.deviceId, name: a.name }, h.devices.find((d) => d.id === a.deviceId)?.alert_prefs);
      return t('actTeachSent', { betaal: h.devices.find((d) => d.id === a.deviceId)?.name ?? '?' });
    case 'sensitivity': {
      const s = h.sounds.find((x) => x.id === a.soundId)!;
      const [lo, hi] = s.builtin ? [0.15, 0.85] : [0.55, 0.95];
      const next = a.to ?? Math.min(hi, Math.max(lo, s.threshold + (a.direction === 'picky' ? 0.04 : -0.04)));
      await updateSound(s.id, { threshold: Math.round(next * 100) / 100 });
      await h.reload('items');
      break;
    }
  }
  return t('actDone');
}
