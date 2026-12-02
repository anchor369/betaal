import type { AlertSeverity } from '@betaal/core';

/**
 * Alert sounds made with Web Audio (no files): a soft two-note chime for info/done,
 * a double beep for "check this", a rising-falling siren for urgent alerts.
 * Browsers need one tap before audio may play; `unlockAudio` is called on the first tap.
 */
let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null;
  ctx ??= new AudioContext();
  return ctx;
}

export function unlockAudio(): void {
  const a = audio();
  if (a && a.state === 'suspended') void a.resume();
}

if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', unlockAudio, { once: true });
}

type Note = [freq: number, startS: number, durS: number];
const PATTERNS: Record<AlertSeverity, Note[]> = {
  info: [[659, 0, 0.18], [880, 0.2, 0.28]],
  success: [[523, 0, 0.16], [659, 0.17, 0.16], [784, 0.34, 0.3]],
  warning: [[880, 0, 0.16], [880, 0.24, 0.16], [660, 0.6, 0.16], [660, 0.84, 0.16]],
  critical: [[660, 0, 0.3], [990, 0.3, 0.3], [660, 0.6, 0.3], [990, 0.9, 0.3], [660, 1.2, 0.3], [990, 1.5, 0.3]],
};

export function playAlarm(severity: AlertSeverity, volume: 'normal' | 'loud', signal?: AbortSignal): void {
  const a = audio();
  if (!a || signal?.aborted) return;
  if (a.state === 'suspended') void a.resume();
  const gain = a.createGain();
  gain.gain.value = volume === 'loud' ? 0.5 : 0.22;
  gain.connect(a.destination);
  const t0 = a.currentTime + 0.02;
  const oscs: OscillatorNode[] = [];
  for (const [f, s, d] of PATTERNS[severity]) {
    const o = a.createOscillator();
    const env = a.createGain();
    o.type = severity === 'critical' ? 'square' : 'sine';
    o.frequency.value = f;
    env.gain.setValueAtTime(0, t0 + s);
    env.gain.linearRampToValueAtTime(1, t0 + s + 0.02);
    env.gain.linearRampToValueAtTime(0, t0 + s + d);
    o.connect(env).connect(gain);
    o.start(t0 + s);
    o.stop(t0 + s + d + 0.02);
    oscs.push(o);
  }
  signal?.addEventListener('abort', () => oscs.forEach((o) => { try { o.stop(); } catch { /* already stopped */ } }));
}
