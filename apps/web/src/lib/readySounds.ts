import type { Lang } from '@betaal/core';
import { YAMNET_LABELS } from '../hooks/yamnetLabels';

/**
 * Ready-made sounds: no teaching. YAMNet already recognises 521 kinds of sound (AudioSet);
 * these are the ones that matter at home. A ready-made sound is stored as a normal `sounds`
 * row with `builtin = key` (migration 007), so rules, history, chat and money all work the same.
 * It fires when the highest YAMNet score among its classes reaches the sound's threshold.
 */

export interface ReadySound {
  key: string;
  labels: readonly string[];
  name: Record<Lang, string>;
  emoji: string;
  threshold: number;
  /** Suggested alert when switched on. */
  severity: 'info' | 'warning' | 'critical';
  vibe: VibeKey;
}

export const READY_SOUNDS: readonly ReadySound[] = [
  { key: 'smoke', labels: ['Smoke detector, smoke alarm', 'Fire alarm'], name: { en: 'Smoke / fire alarm', hi: 'धुआँ / आग का अलार्म', kn: 'ಹೊಗೆ / ಬೆಂಕಿ ಅಲಾರ್ಮ್' }, emoji: '🔥', threshold: 0.2, severity: 'critical', vibe: 'sos' },
  { key: 'baby', labels: ['Baby cry, infant cry', 'Crying, sobbing', 'Whimper'], name: { en: 'Baby crying', hi: 'बच्चे का रोना', kn: 'ಮಗು ಅಳುವುದು' }, emoji: '👶', threshold: 0.25, severity: 'warning', vibe: 'heartbeat' },
  { key: 'shout', labels: ['Screaming', 'Yell', 'Shout', 'Children shouting', 'Bellow'], name: { en: 'Someone shouting', hi: 'कोई चिल्ला रहा है', kn: 'ಯಾರೋ ಕೂಗುತ್ತಿದ್ದಾರೆ' }, emoji: '🗣️', threshold: 0.35, severity: 'critical', vibe: 'sos' },
  { key: 'glass', labels: ['Shatter', 'Glass', 'Breaking', 'Smash, crash'], name: { en: 'Glass breaking', hi: 'काँच टूटना', kn: 'ಗಾಜು ಒಡೆಯುವುದು' }, emoji: '🪟', threshold: 0.25, severity: 'critical', vibe: 'sos' },
  { key: 'doorbell', labels: ['Doorbell', 'Ding-dong', 'Chime'], name: { en: 'Doorbell', hi: 'दरवाज़े की घंटी', kn: 'ಬಾಗಿಲ ಗಂಟೆ' }, emoji: '🔔', threshold: 0.2, severity: 'info', vibe: 'double' },
  { key: 'knock', labels: ['Knock', 'Door', 'Tap'], name: { en: 'Knock at the door', hi: 'दरवाज़े पर खटखट', kn: 'ಬಾಗಿಲು ತಟ್ಟುವುದು' }, emoji: '🚪', threshold: 0.3, severity: 'info', vibe: 'triple' },
  { key: 'cooker', labels: ['Steam whistle', 'Whistle', 'Steam', 'Hiss'], name: { en: 'Whistle (pressure cooker)', hi: 'सीटी (प्रेशर कुकर)', kn: 'ವಿಸಿಲ್ (ಕುಕ್ಕರ್)' }, emoji: '🍲', threshold: 0.25, severity: 'warning', vibe: 'long' },
  { key: 'beep', labels: ['Beep, bleep', 'Buzzer', 'Alarm', 'Alarm clock'], name: { en: 'Appliance beeping', hi: 'मशीन की बीप', kn: 'ಯಂತ್ರದ ಬೀಪ್' }, emoji: '📟', threshold: 0.3, severity: 'info', vibe: 'triple' },
  { key: 'water', labels: ['Water tap, faucet', 'Sink (filling or washing)', 'Bathtub (filling or washing)', 'Water', 'Pour', 'Gush'], name: { en: 'Water running', hi: 'पानी चल रहा है', kn: 'ನೀರು ಹರಿಯುತ್ತಿದೆ' }, emoji: '🚰', threshold: 0.3, severity: 'info', vibe: 'wave' },
  { key: 'phone', labels: ['Telephone bell ringing', 'Ringtone', 'Telephone'], name: { en: 'Phone ringing', hi: 'फ़ोन बज रहा है', kn: 'ಫೋನ್ ರಿಂಗ್' }, emoji: '📞', threshold: 0.25, severity: 'info', vibe: 'double' },
  { key: 'dog', labels: ['Bark', 'Dog', 'Bow-wow', 'Yip'], name: { en: 'Dog barking', hi: 'कुत्ता भौंक रहा है', kn: 'ನಾಯಿ ಬೊಗಳುತ್ತಿದೆ' }, emoji: '🐕', threshold: 0.3, severity: 'info', vibe: 'double' },
  { key: 'siren', labels: ['Siren', 'Civil defense siren', 'Police car (siren)', 'Ambulance (siren)', 'Fire engine, fire truck (siren)', 'Emergency vehicle'], name: { en: 'Siren outside', hi: 'बाहर सायरन', kn: 'ಹೊರಗೆ ಸೈರನ್' }, emoji: '🚨', threshold: 0.25, severity: 'warning', vibe: 'sos' },
];

const INDEX = new Map(YAMNET_LABELS.map((l, i) => [l, i]));

/** YAMNet output indexes for a ready-made sound key (empty if unknown). */
export function classIndexes(key: string | null | undefined): number[] {
  const s = READY_SOUNDS.find((r) => r.key === key);
  return s ? s.labels.map((l) => INDEX.get(l)).filter((i): i is number => i !== undefined) : [];
}

export function readySound(key: string | null | undefined): ReadySound | undefined {
  return READY_SOUNDS.find((r) => r.key === key);
}

// ── Vibration language: each sound can have its own rhythm, so a Deaf user can tell
// which sound it was from the phone in their pocket, without looking. ──────────────────

export type VibeKey = 'single' | 'double' | 'triple' | 'long' | 'heartbeat' | 'wave' | 'sos';

export const VIBES: Record<VibeKey, { pattern: number[]; name: Record<Lang, string> }> = {
  single: { pattern: [400], name: { en: 'One buzz', hi: 'एक बार', kn: 'ಒಂದು ಸಲ' } },
  double: { pattern: [200, 120, 200], name: { en: 'Two short', hi: 'दो छोटे', kn: 'ಎರಡು ಚಿಕ್ಕ' } },
  triple: { pattern: [150, 100, 150, 100, 150], name: { en: 'Three quick', hi: 'तीन तेज़', kn: 'ಮೂರು ವೇಗದ' } },
  long: { pattern: [900], name: { en: 'One long', hi: 'एक लंबा', kn: 'ಒಂದು ಉದ್ದ' } },
  heartbeat: { pattern: [120, 100, 300, 500, 120, 100, 300], name: { en: 'Heartbeat', hi: 'धड़कन', kn: 'ಹೃದಯ ಬಡಿತ' } },
  wave: { pattern: [100, 60, 200, 60, 400], name: { en: 'Rising wave', hi: 'बढ़ती लहर', kn: 'ಏರುವ ಅಲೆ' } },
  sos: { pattern: [150, 100, 150, 100, 150, 250, 450, 150, 450, 150, 450, 250, 150, 100, 150, 100, 150], name: { en: 'SOS (urgent)', hi: 'SOS (ज़रूरी)', kn: 'SOS (ತುರ್ತು)' } },
};

export function isVibe(v: unknown): v is VibeKey {
  return typeof v === 'string' && v in VIBES;
}

export function previewVibe(v: VibeKey): void {
  if ('vibrate' in navigator) navigator.vibrate(VIBES[v].pattern);
}
