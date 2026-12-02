import type { VoiceLang } from './types';

/**
 * Spoken alerts.
 *
 * Why this is more than `speechSynthesis.speak()`:
 *  - Android Chrome refuses speech that does not follow a tap. Alerts come from the
 *    microphone, never from a tap, so the first speak must happen inside a tap
 *    (`unlockSpeech`, called from "Start listening" / "Test an alert").
 *  - Several alerts can arrive together. They are queued by urgency instead of each
 *    one cancelling the previous (only the last would be heard).
 *  - `cancel()` immediately followed by `speak()` drops the new sentence on some
 *    Android builds, and `onend` sometimes never fires: we pause briefly after a cancel
 *    and use a safety timer.
 *  - A phone may have no Kannada or Hindi voice. An English voice cannot read Kannada
 *    script, so we speak the English version of the sentence instead.
 */

export type SpeechStatus = 'unknown' | 'ready' | 'blocked' | 'unsupported';

export interface SpeechItem {
  /** Alert id: used to drop it from the queue when acknowledged. */
  id: string;
  text: string;
  lang: VoiceLang;
  /** Same sentence in English, spoken if this device has no voice for `lang`. */
  fallbackEn?: string;
  /** Higher is spoken first. */
  priority: number;
}

export function canSpeak(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/** Best voice for a language: exact match, then same base language. */
export function pickVoice(voices: SpeechSynthesisVoice[], lang: string): SpeechSynthesisVoice | undefined {
  const base = lang.slice(0, 2);
  const norm = (v: SpeechSynthesisVoice) => v.lang.replace('_', '-');
  return voices.find((v) => norm(v) === lang) ?? voices.find((v) => norm(v).startsWith(`${base}-`) || norm(v) === base);
}

let voices: SpeechSynthesisVoice[] = [];
let status: SpeechStatus = canSpeak() ? 'unknown' : 'unsupported';
const listeners = new Set<(s: SpeechStatus) => void>();
let queue: SpeechItem[] = [];
let current: { item: SpeechItem; utterance: SpeechSynthesisUtterance; timer: number } | null = null;
let lastCancelAt = 0;

function setStatus(s: SpeechStatus): void {
  if (s === status) return;
  status = s;
  listeners.forEach((l) => l(s));
}

export function getSpeechStatus(): SpeechStatus {
  return status;
}

export function onSpeechStatus(cb: (s: SpeechStatus) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

if (canSpeak()) {
  const refresh = () => {
    voices = window.speechSynthesis.getVoices();
  };
  refresh();
  window.speechSynthesis.addEventListener?.('voiceschanged', refresh);
}

/** Does this device have a voice that can read `lang`? (Voices can load late; re-checked each time.) */
export function hasVoiceFor(lang: VoiceLang): boolean {
  if (!canSpeak()) return false;
  if (voices.length === 0) voices = window.speechSynthesis.getVoices();
  return pickVoice(voices, lang) !== undefined;
}

function utter(text: string, lang: string): SpeechSynthesisUtterance {
  const u = new SpeechSynthesisUtterance(text);
  if (voices.length === 0) voices = window.speechSynthesis.getVoices();
  const voice = pickVoice(voices, lang) ?? pickVoice(voices, 'en-IN');
  u.lang = voice?.lang ?? lang;
  if (voice) u.voice = voice;
  u.rate = 0.95;
  return u;
}

/**
 * Call synchronously inside a tap handler. Speaks a short sentence (or a silent one)
 * so the browser lets Betaal speak later without a tap.
 */
export function unlockSpeech(text = ' ', lang: VoiceLang = 'en-IN'): void {
  if (!canSpeak()) return;
  const synth = window.speechSynthesis;
  const u = utter(text, hasVoiceFor(lang) ? lang : 'en-IN');
  if (!text.trim()) u.volume = 0;
  u.onstart = () => setStatus('ready');
  u.onend = () => setStatus('ready');
  u.onerror = (e) => setStatus(e.error === 'not-allowed' ? 'blocked' : 'ready');
  synth.resume();
  synth.speak(u);
}

function next(): void {
  if (current || queue.length === 0 || !canSpeak()) return;
  const wait = Math.max(0, lastCancelAt + 150 - Date.now());
  if (wait > 0) {
    window.setTimeout(next, wait);
    return;
  }
  queue.sort((a, b) => b.priority - a.priority);
  const item = queue.shift()!;
  const useLang = hasVoiceFor(item.lang) || !item.fallbackEn;
  const u = utter(useLang ? item.text : item.fallbackEn!, useLang ? item.lang : 'en-IN');
  const finish = () => {
    if (current?.utterance !== u) return;
    window.clearTimeout(current.timer);
    current = null;
    next();
  };
  u.onstart = () => setStatus('ready');
  u.onend = finish;
  u.onerror = (e) => {
    if (e.error === 'not-allowed') {
      setStatus('blocked');
      queue.unshift(item); // keep it: spoken once the user taps "let Betaal speak"
      if (current?.utterance === u) {
        window.clearTimeout(current.timer);
        current = null;
      }
      return;
    }
    finish();
  };
  // Some Android builds never fire onend: move on after a generous estimate.
  const timer = window.setTimeout(finish, 4_000 + u.text.length * 120);
  current = { item, utterance: u, timer };
  window.speechSynthesis.resume();
  window.speechSynthesis.speak(u);
}

/** Queue a sentence. If the same alert id is already queued, it is replaced. */
export function enqueueSpeech(item: SpeechItem): void {
  if (!canSpeak()) return;
  queue = [...queue.filter((q) => q.id !== item.id), item];
  next();
}

/** Drop one alert from the queue (and stop it if it is being spoken), or everything. */
export function cancelSpeech(id?: string): void {
  if (!canSpeak()) return;
  if (id === undefined) queue = [];
  else queue = queue.filter((q) => q.id !== id);
  if (current && (id === undefined || current.item.id === id)) {
    window.clearTimeout(current.timer);
    current = null;
    lastCancelAt = Date.now();
    window.speechSynthesis.cancel();
    window.setTimeout(next, 160);
  }
}

/** After the user taps "let Betaal speak": unlock and retry what was waiting. */
export function retryBlockedSpeech(lang: VoiceLang): void {
  unlockSpeech(' ', lang);
  window.setTimeout(next, 300);
}

/** Back-compat for the alerts demo page. */
export async function speak(text: string, lang: VoiceLang): Promise<void> {
  enqueueSpeech({ id: `demo-${Date.now()}`, text, lang, priority: 1 });
}

export function stopSpeaking(): void {
  cancelSpeech();
}
