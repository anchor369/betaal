import { useEffect, useMemo, useRef, useState } from 'react';
import { describeRule, finalizeCompiled, RuleSchema, type Rule } from '@betaal/core';
import { useI18n, VOICE } from '../i18n';
import { saveRule, type MachineRow, type SoundRow } from '../lib/data';
import { composerText, examplesFor, fill } from './composerText';

const MAX_CHARS = 300;
const MAX_ITEMS = 20;
const MAX_NAME = 80;
const CLIENT_TIMEOUT_MS = 26_000; // server tries several models within 22 s
const NEAR_LIMIT = 250;

// ── Minimal SpeechRecognition typings (not in this TS DOM lib) ──────────────
interface SpeechAlternativeLike {
  transcript: string;
}
interface SpeechResultLike {
  length: number;
  [index: number]: SpeechAlternativeLike;
}
interface SpeechResultEventLike {
  results: { length: number; [index: number]: SpeechResultLike };
}
interface SpeechErrorEventLike {
  error: string;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((e: SpeechResultEventLike) => void) | null;
  onerror: ((e: SpeechErrorEventLike) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

type Phase = 'idle' | 'sending' | 'confirm' | 'clarify';
type Item = { id: string; name: string };

function toItems(rows: Item[]): Item[] {
  return rows.slice(0, MAX_ITEMS).map((r) => ({ id: r.id, name: r.name.slice(0, MAX_NAME) }));
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function RuleComposer({
  homeId,
  sounds,
  machines,
  names,
  onSaved,
}: {
  homeId: string;
  sounds: SoundRow[];
  machines: MachineRow[];
  names: Record<string, string>;
  onSaved: () => void;
}) {
  const { lang } = useI18n();
  const s = composerText[lang];

  const [text, setText] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [question, setQuestion] = useState('');
  const [message, setMessage] = useState('');
  const [rule, setRule] = useState<Rule | null>(null);
  const [itemId, setItemId] = useState('');
  const [countText, setCountText] = useState('');
  const [minutesText, setMinutesText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [savedNote, setSavedNote] = useState(false);

  const [listening, setListening] = useState(false);
  const [micHint, setMicHint] = useState('');
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const micSupported = useMemo(() => getRecognitionCtor() !== null, []);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const requestId = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  const noItems = sounds.length === 0 && machines.length === 0;

  const stopMic = () => {
    const rec = recRef.current;
    recRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        /* already stopped */
      }
    }
    setListening(false);
  };

  // Unmount: abort speech and in-flight request.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestId.current += 1;
      abortRef.current?.abort();
      const rec = recRef.current;
      recRef.current = null;
      if (rec) {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          rec.abort();
        } catch {
          /* already stopped */
        }
      }
    };
  }, []);

  // Language change: stop listening, clear language-specific hints.
  useEffect(() => {
    stopMic();
    setMicHint('');
  }, [lang]);

  const toggleMic = () => {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setMicHint(s.micUnsupported);
      return;
    }
    setMicHint('');
    try {
      const rec = new Ctor();
      rec.lang = VOICE[lang];
      rec.interimResults = false;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      let gotText = false;
      let failed = false;
      rec.onstart = () => setListening(true);
      rec.onresult = (e) => {
        const transcript = e.results[0]?.[0]?.transcript ?? '';
        if (transcript.trim().length > 0) {
          gotText = true;
          setText(transcript.trim().slice(0, MAX_CHARS));
        }
      };
      rec.onerror = (e) => {
        failed = true;
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setMicHint(s.micDenied);
        else if (e.error === 'no-speech') setMicHint(s.micNothing);
        else if (e.error !== 'aborted') setMicHint(s.micError);
      };
      rec.onend = () => {
        if (recRef.current === rec) recRef.current = null;
        setListening(false);
        if (!gotText && !failed) setMicHint(s.micNothing);
      };
      recRef.current = rec;
      rec.start();
    } catch {
      recRef.current = null;
      setListening(false);
      setMicHint(s.micError);
    }
  };

  const errorMessage = (code: string | null): string => {
    switch (code) {
      case 'network':
        return s.errNetwork;
      case 'timeout':
        return s.errTimeout;
      case 'text_too_long':
        return fill(s.tooLong, { n: text.trim().length, max: MAX_CHARS });
      case 'server_not_configured':
        return s.errServer;
      case 'upstream_error':
      case 'bad_model_output':
        return s.errTryAgain;
      default:
        return s.errGeneric;
    }
  };

  const send = async () => {
    const trimmed = text.trim();
    if (trimmed.length === 0 || noItems || phase === 'sending') return;
    if (trimmed.length > MAX_CHARS) {
      setPhase('idle');
      setMessage(fill(s.tooLong, { n: trimmed.length, max: MAX_CHARS }));
      return;
    }
    stopMic();
    setMessage('');
    setSavedNote(false);
    setSaveError('');
    setPhase('sending');
    const myId = ++requestId.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, CLIENT_TIMEOUT_MS);

    const stale = () => !mounted.current || requestId.current !== myId;
    const failWith = (code: string | null, detail?: unknown) => {
      if (stale()) return;
      // The server's short diagnostic (Gemini status/code, never secrets) helps fix setup problems.
      const extra = typeof detail === 'string' && detail ? `\n(${detail.slice(0, 220)})` : '';
      setMessage(errorMessage(code) + extra);
      setPhase('idle');
    };

    try {
      let response: Response;
      try {
        response = await fetch('/api/compile-rule', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: trimmed, lang, sounds: toItems(sounds), machines: toItems(machines) }),
          signal: controller.signal,
        });
      } catch {
        failWith(timedOut ? 'timeout' : 'network');
        return;
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        failWith(timedOut ? 'timeout' : null);
        return;
      }
      if (stale()) return;
      if (!isRecord(body) || !response.ok || body.ok !== true) {
        failWith(isRecord(body) && typeof body.error === 'string' ? body.error : `HTTP ${response.status}`, isRecord(body) ? body.detail : undefined);
        return;
      }
      const result = finalizeCompiled(body.candidate, { sounds: toItems(sounds), machines: toItems(machines) }, crypto.randomUUID(), lang);
      if (!result.ok) {
        setQuestion(result.question);
        setRule(null);
        setPhase('clarify');
        return;
      }
      const r = result.rule;
      setRule(r);
      setItemId(r.kind === 'sound_heard' || r.kind === 'sound_count' ? r.soundId : r.machineId);
      setCountText(r.kind === 'sound_count' ? String(r.count) : '');
      setMinutesText(r.kind === 'running_too_long' ? String(r.maxMinutes) : r.kind === 'stopped_early' ? String(r.expectedMinutes) : '');
      setQuestion('');
      setPhase('confirm');
    } finally {
      window.clearTimeout(timer);
    }
  };

  // Local names for the sentence: the prop first, then the lists.
  const nameMap = useMemo(() => {
    const m: Record<string, string> = {};
    for (const i of [...sounds, ...machines]) m[i.id] = i.name;
    return { ...m, ...names };
  }, [sounds, machines, names]);

  const draft = useMemo((): Rule | null => {
    if (!rule) return null;
    const candidate: Record<string, unknown> = { ...rule };
    if (rule.kind === 'sound_heard' || rule.kind === 'sound_count') candidate.soundId = itemId;
    else candidate.machineId = itemId;
    if (rule.kind === 'sound_count') candidate.count = countText.trim() === '' ? Number.NaN : Number(countText);
    if (rule.kind === 'running_too_long') candidate.maxMinutes = minutesText.trim() === '' ? Number.NaN : Number(minutesText);
    if (rule.kind === 'stopped_early') candidate.expectedMinutes = minutesText.trim() === '' ? Number.NaN : Number(minutesText);
    const parsed = RuleSchema.safeParse(candidate);
    return parsed.success ? parsed.data : null;
  }, [rule, itemId, countText, minutesText]);

  const save = async () => {
    if (!draft || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      await saveRule(homeId, { ...draft, name: describeRule(draft, nameMap, 'en') });
      if (!mounted.current) return;
      setPhase('idle');
      setRule(null);
      setText('');
      setMessage('');
      setSavedNote(true);
      onSaved();
    } catch (e) {
      if (mounted.current) setSaveError(e instanceof Error ? e.message : s.errGeneric);
    }
    if (mounted.current) setSaving(false);
  };

  const cancel = () => {
    setPhase('idle');
    setRule(null);
    setSaveError('');
  };

  const pickExample = (sentence: string) => {
    setText(sentence.slice(0, MAX_CHARS));
    setMessage('');
    setSavedNote(false);
    inputRef.current?.focus();
  };

  const examples = examplesFor(lang, sounds[0]?.name, machines[0]?.name);
  const field = 'h-12 rounded-xl bg-dusk px-3 text-mist';
  const sending = phase === 'sending';
  const itemOptions = rule && (rule.kind === 'sound_heard' || rule.kind === 'sound_count') ? sounds : machines;

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-night p-4">
      <h3 className="text-lg font-bold">{s.title}</h3>

      {noItems && <p className="text-diya">{s.needItem}</p>}

      <label htmlFor="composer-text" className="text-ash">
        {s.label}
      </label>
      <div className="flex items-start gap-2">
        <textarea
          id="composer-text"
          ref={inputRef}
          value={text}
          maxLength={MAX_CHARS}
          rows={2}
          onChange={(e) => setText(e.target.value)}
          placeholder={s.placeholder}
          aria-label={s.label}
          className="min-h-12 flex-1 rounded-xl bg-dusk px-3 py-2 text-base text-mist placeholder:text-ash"
        />
        <button
          type="button"
          onClick={toggleMic}
          disabled={!micSupported}
          aria-pressed={listening}
          className={`h-12 min-w-12 rounded-xl px-3 font-bold disabled:opacity-40 ${listening ? 'bg-sindoor text-night' : 'border border-ash text-mist'}`}
        >
          {listening ? `⏹ ${s.micListening}` : `🎤 ${s.micStart}`}
        </button>
      </div>
      {!micSupported && <p className="text-ash">{s.micUnsupported}</p>}
      {micHint && (
        <p role="status" className="text-diya">
          {micHint}
        </p>
      )}
      {text.length >= NEAR_LIMIT && (
        <p className="text-sm text-ash">
          {text.length}/{MAX_CHARS}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void send()}
          disabled={noItems || sending || text.trim().length === 0}
          className="h-12 rounded-xl bg-ghost px-5 font-bold text-night disabled:opacity-40"
        >
          {sending ? s.thinking : s.send}
        </button>
      </div>

      {examples.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-ash">{s.examplesLabel}</span>
          <div className="flex flex-wrap gap-2">
            {examples.map((ex) => (
              <button key={ex} type="button" onClick={() => pickExample(ex)} className="min-h-11 rounded-xl bg-dusk px-3 py-2 text-left text-mist">
                {ex}
              </button>
            ))}
          </div>
        </div>
      )}

      <div aria-live="polite">
        {savedNote && <p className="rounded-xl bg-jade/20 p-3 font-bold text-jade">{s.saved}</p>}
        {phase === 'clarify' && (
          <div role="status" className="flex flex-col gap-1 rounded-xl bg-dusk p-3">
            <span className="text-sm font-bold text-diya">❓ {s.clarifyTitle}</span>
            <p className="text-lg">{question}</p>
          </div>
        )}
      </div>

      {message && (
        <p role="alert" className="whitespace-pre-line rounded-xl bg-sindoor/20 p-3">
          ⚠ {message}
        </p>
      )}

      {phase === 'confirm' && rule && (
        <form
          className="flex flex-col gap-3 rounded-xl bg-dusk p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <h4 className="font-bold text-ghost">{s.confirmTitle}</h4>
          <p className="text-lg font-bold" aria-live="polite">
            {draft ? describeRule(draft, nameMap, lang) : s.invalidHint}
          </p>
          <label className="flex flex-col gap-1">
            <span className="text-ash">{s.itemLabel}</span>
            <select value={itemId} onChange={(e) => setItemId(e.target.value)} className={field}>
              {itemOptions.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </label>
          {rule.kind === 'sound_count' && (
            <label className="flex flex-col gap-1">
              <span className="text-ash">{s.countLabel}</span>
              <input type="number" min={1} max={20} value={countText} onChange={(e) => setCountText(e.target.value)} className={field} />
            </label>
          )}
          {(rule.kind === 'running_too_long' || rule.kind === 'stopped_early') && (
            <label className="flex flex-col gap-1">
              <span className="text-ash">{rule.kind === 'running_too_long' ? s.maxMinutesLabel : s.expectedMinutesLabel}</span>
              <input type="number" min={1} max={600} value={minutesText} onChange={(e) => setMinutesText(e.target.value)} className={field} />
            </label>
          )}
          {!draft && <p className="text-diya">⚠ {s.invalidHint}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={!draft || saving} className="h-12 rounded-xl bg-ghost px-5 font-bold text-night disabled:opacity-40">
              {saving ? s.saving : s.save}
            </button>
            <button type="button" onClick={cancel} disabled={saving} className="h-12 rounded-xl border border-ash px-4 disabled:opacity-40">
              {s.cancel}
            </button>
          </div>
          {saveError && (
            <p role="alert" className="rounded-xl bg-sindoor/20 p-3">
              ⚠ {saveError}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
