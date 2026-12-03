import { useState } from 'react';
import { describeRule, type Rule } from '@betaal/core';
import { useI18n } from '../i18n';
import { deleteRule, deleteSound, saveRule, saveSound } from '../lib/data';
import { READY_SOUNDS, type ReadySound } from '../lib/readySounds';
import { Switch, useToast } from '../ui';
import { useHome, type HomeData } from './HomeData';

/** Switch a ready-made sound on (sound + an alert for it) or off (both removed). Used by Manage and the chat. */
export async function setReadySound(h: HomeData, r: ReadySound, on: boolean, lang: 'en' | 'hi' | 'kn'): Promise<void> {
  if (!h.homeId) return;
  const existing = h.sounds.find((s) => s.builtin === r.key);
  if (on) {
    if (existing) return;
    const id = crypto.randomUUID();
    await saveSound({ id, home_id: h.homeId, device_id: null, name: r.name[lang], mean: [], threshold: r.threshold, cooldown_ms: 5000, builtin: r.key, vibe: r.vibe, listen_on: null, samples: 0 });
    const rule = { id: crypto.randomUUID(), name: '', enabled: true, severity: r.severity, kind: 'sound_heard', soundId: id } as Rule;
    await saveRule(h.homeId, { ...rule, name: describeRule(rule, { [id]: r.name.en }, 'en') });
  } else if (existing) {
    for (const { rule } of h.rules) if ('soundId' in rule && rule.soundId === existing.id) await deleteRule(rule.id);
    await deleteSound(existing.id);
  }
  await Promise.all([h.reload('items'), h.reload('rules')]);
}

/**
 * Ready-made sounds: one switch each, no teaching. Switching one on adds the sound for every
 * Betaal and an alert for it ("tell me when …"), so it works straight away. Off removes both.
 */
export function ReadySoundsList() {
  const { t, lang } = useI18n();
  const { toast } = useToast();
  const h = useHome();
  const [busy, setBusy] = useState<string | null>(null);

  const rowFor = (r: ReadySound) => h.sounds.find((s) => s.builtin === r.key);

  const toggle = async (r: ReadySound, on: boolean) => {
    if (!h.homeId) return;
    setBusy(r.key);
    try {
      await setReadySound(h, r, on, lang);
      toast(t(on ? 'readyOnToast' : 'readyOffToast', { name: r.name[lang] }));
    } catch (e) {
      toast(t('saveFailed', { msg: (e as Error).message }), { tone: 'error' });
    }
    setBusy(null);
  };

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h2 className="text-xl font-bold">{t('readyTitle')}</h2>
        <p className="text-base text-haze">{t('readyHint')}</p>
        <p className="text-base text-haze">{t('readyTestHint')}</p>
      </div>
      <ul className="stagger grid gap-2 sm:grid-cols-2">
        {READY_SOUNDS.map((r) => {
          const on = !!rowFor(r);
          return (
            <li key={r.key} className={`flex items-center gap-3 rounded-2xl px-4 py-2 ${on ? 'bg-room' : 'bg-card'}`}>
              <span className="text-3xl" aria-hidden="true">
                {r.emoji}
              </span>
              <div className="min-w-0 flex-1">
                <Switch checked={on} onChange={(v) => busy === null && void toggle(r, v)} label={r.name[lang]} hint={busy === r.key ? '…' : r.severity === 'critical' ? t('readyUrgent') : undefined} />
                <p className="text-sm text-haze">
                  {t('readyListensFor', { labels: r.labels.slice(0, 3).join(' · ') })} ·{' '}
                  <a href={`https://freesound.org/search/?q=${encodeURIComponent(TEST_QUERY[r.key] ?? r.name.en)}`} target="_blank" rel="noreferrer" className="font-semibold text-lamp underline">
                    {t('findTestSound')}
                  </a>
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Search words for a free example clip (freesound.org, Creative Commons) to test each sound. */
const TEST_QUERY: Record<string, string> = {
  smoke: 'smoke alarm beeping',
  baby: 'baby crying',
  shout: 'man shouting',
  glass: 'glass breaking',
  doorbell: 'doorbell ding dong',
  knock: 'knocking on door',
  cooker: 'pressure cooker whistle',
  beep: 'microwave beep',
  water: 'tap water running',
  phone: 'old telephone ringing',
  dog: 'dog barking',
  siren: 'ambulance siren',
};
