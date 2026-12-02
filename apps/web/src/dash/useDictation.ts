import { useEffect, useRef, useState } from 'react';

/** Speak instead of typing (browser speech recognition, where available). */

interface Rec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function ctor(): (new () => Rec) | null {
  const w = window as unknown as Record<string, unknown>;
  return ((w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => Rec) | undefined) ?? null;
}

export type DictationError = 'denied' | 'nothing' | 'error' | 'unsupported' | '';

export function useDictation(lang: string, onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<DictationError>('');
  const rec = useRef<Rec | null>(null);
  const cb = useRef(onText);
  cb.current = onText;
  const supported = ctor() !== null;

  useEffect(() => () => rec.current?.abort(), []);

  const toggle = () => {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const C = ctor();
    if (!C) {
      setError('unsupported');
      return;
    }
    setError('');
    let got = false;
    let failed = false;
    try {
      const r = new C();
      r.lang = lang;
      r.interimResults = false;
      r.continuous = false;
      r.onresult = (e) => {
        const text = e.results[0]?.[0]?.transcript?.trim() ?? '';
        if (text) {
          got = true;
          cb.current(text);
        }
      };
      r.onerror = (e) => {
        failed = true;
        setError(e.error === 'not-allowed' || e.error === 'service-not-allowed' ? 'denied' : e.error === 'no-speech' ? 'nothing' : e.error === 'aborted' ? '' : 'error');
      };
      r.onend = () => {
        setListening(false);
        rec.current = null;
        if (!got && !failed) setError('nothing');
      };
      rec.current = r;
      r.start();
      setListening(true);
    } catch {
      setListening(false);
      setError('error');
    }
  };

  return { listening, error, supported, toggle };
}
