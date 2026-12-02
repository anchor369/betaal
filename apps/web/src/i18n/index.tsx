import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Lang } from '@betaal/core';
import { useAlerts, type VoiceLang } from '../alerts';
import { en, type Dict } from './en';
import { hi } from './hi';
import { kn } from './kn';

export type { Lang };
export type Key = keyof Dict;

const DICTS: Record<Lang, Dict> = { en, hi, kn };
const KEY = 'betaal.lang.v1';
export const VOICE: Record<Lang, VoiceLang> = { en: 'en-IN', hi: 'hi-IN', kn: 'kn-IN' };
export const LANG_NAMES: Record<Lang, string> = { en: 'English', hi: 'हिन्दी', kn: 'ಕನ್ನಡ' };

function load(): Lang {
  const v = localStorage.getItem(KEY);
  return v === 'hi' || v === 'kn' ? v : 'en';
}

/** Replace {name} placeholders. Unknown keys are left out, never shown raw. */
export function format(template: string, vars: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : ''));
}

interface I18n {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: Key, vars?: Record<string, string | number>) => string;
}

const Ctx = createContext<I18n | null>(null);

/** One language setting per device for UI text, spoken alerts and alert sentences. */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(load);
  const { updateSettings } = useAlerts();

  useEffect(() => {
    localStorage.setItem(KEY, lang);
    document.documentElement.lang = lang;
    updateSettings({ lang: VOICE[lang] });
  }, [lang, updateSettings]);

  const setLang = useCallback((l: Lang) => setLangState(l), []);
  const t = useCallback((key: Key, vars?: Record<string, string | number>) => format(DICTS[lang][key] ?? en[key], vars), [lang]);
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const c = useContext(Ctx);
  if (!c) throw new Error('useI18n must be used inside <I18nProvider>');
  return c;
}

export function LangSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <div role="group" aria-label={t('language')} className="flex gap-1 rounded-xl bg-night p-1">
      {(['en', 'hi', 'kn'] as const).map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={lang === l}
          onClick={() => {
            localStorage.setItem('betaal.langManual', '1');
            setLang(l);
          }}
          className={`h-11 min-w-11 rounded-lg px-3 font-bold ${lang === l ? 'bg-ghost text-night' : 'text-ash'}`}
        >
          {LANG_NAMES[l]}
        </button>
      ))}
    </div>
  );
}

/** "5 min ago" style, in the current language. */
export function useAgo() {
  const { t } = useI18n();
  return useCallback(
    (ms: number, now: number) => {
      const s = Math.max(0, Math.round((now - ms) / 1000));
      if (s < 45) return t('justNow');
      if (s < 3600) return t('minAgo', { n: Math.round(s / 60) });
      if (s < 86400) return t('hAgo', { n: Math.floor(s / 3600) });
      return t('dAgo', { n: Math.floor(s / 86400) });
    },
    [t],
  );
}

/** "12 min" / "1 h 5 min", in the current language. */
export function useDuration() {
  const { t } = useI18n();
  return useCallback(
    (ms: number) => {
      const min = Math.max(0, Math.round(ms / 60_000));
      if (min < 60) return t('minutesShort', { n: min });
      return t('hoursShort', { h: Math.floor(min / 60), m: min % 60 });
    },
    [t],
  );
}
