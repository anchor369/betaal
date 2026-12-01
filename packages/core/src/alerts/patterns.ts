/**
 * Accessible alert patterns and the critical-alert repeat scheduler.
 *
 * Pure module: no browser APIs. The web app turns these numbers into
 * screen flashes, torch blinks, vibration and voice.
 *
 * Spec: .kiro/specs/04-accessible-alerts (Requirements 2 and 5).
 */

export type AlertSeverity = 'critical' | 'warning' | 'info' | 'success';

export interface TorchBlink {
  /** Torch on for this many milliseconds. */
  onMs: number;
  /** Then off for this many milliseconds. */
  offMs: number;
}

export interface AlertPattern {
  /** One cycle of torch blinks (repeated by the caller until ack or timeout). */
  torch: TorchBlink[];
  /** Pause between torch cycles, in milliseconds. */
  cycleGapMs: number;
  /** `navigator.vibrate` pattern for one cycle (alternating on/off ms). */
  vibrate: number[];
  /** Stop blinking after this long even if nobody acknowledges. */
  lightTimeoutMs: number;
  /** Interval between full repeats (light, vibration, voice, push). 0 = never repeats. */
  repeatMs: number;
  /** Maximum number of repeats after the first alert. */
  maxRepeats: number;
  /** Screen flash pulses per second; 0 = steady colour. */
  flashPerSecond: number;
}

const fastBlink: TorchBlink = { onMs: 150, offMs: 150 };
const blink: TorchBlink = { onMs: 250, offMs: 250 };
const longBlink: TorchBlink = { onMs: 400, offMs: 400 };

const PATTERNS: Record<AlertSeverity, AlertPattern> = {
  critical: {
    torch: [fastBlink, fastBlink, fastBlink],
    cycleGapMs: 700,
    vibrate: [200, 100, 200, 100, 200],
    lightTimeoutMs: 30_000,
    repeatMs: 60_000,
    maxRepeats: 5,
    flashPerSecond: 3,
  },
  warning: {
    torch: [blink, blink],
    cycleGapMs: 1_000,
    vibrate: [300, 150, 300],
    lightTimeoutMs: 30_000,
    repeatMs: 0,
    maxRepeats: 0,
    flashPerSecond: 0,
  },
  info: {
    torch: [longBlink],
    cycleGapMs: 1_500,
    vibrate: [400],
    lightTimeoutMs: 30_000,
    repeatMs: 0,
    maxRepeats: 0,
    flashPerSecond: 0,
  },
  success: {
    torch: [longBlink],
    cycleGapMs: 1_500,
    vibrate: [400],
    lightTimeoutMs: 30_000,
    repeatMs: 0,
    maxRepeats: 0,
    flashPerSecond: 0,
  },
};

/** The light / vibration / repeat pattern for a severity. */
export function patternFor(severity: AlertSeverity): AlertPattern {
  return PATTERNS[severity];
}

/** ntfy priority: critical 5, warning 4, info and success 3. */
export function ntfyPriority(severity: AlertSeverity): 3 | 4 | 5 {
  if (severity === 'critical') return 5;
  if (severity === 'warning') return 4;
  return 3;
}

/** ntfy emoji tag shown on the notification. */
export function ntfyTag(severity: AlertSeverity): string {
  switch (severity) {
    case 'critical':
      return 'rotating_light';
    case 'warning':
      return 'warning';
    case 'success':
      return 'white_check_mark';
    case 'info':
      return 'ghost';
  }
}

export interface RepeatableAlert {
  severity: AlertSeverity;
  /** When the alert was first raised (UTC ms). */
  createdAt: number;
}

/**
 * When should this alert repeat next?
 *
 * Repeats happen at `createdAt + k * repeatMs` for k = 1..maxRepeats.
 * Returns the first such time strictly after `now`, or null when:
 *  - the severity never repeats,
 *  - the alert was acknowledged at or before `now`,
 *  - all repeats are used up.
 */
export function nextRepeat(alert: RepeatableAlert, now: number, ackedAt?: number | null): number | null {
  const { repeatMs, maxRepeats } = patternFor(alert.severity);
  if (repeatMs <= 0 || maxRepeats <= 0) return null;
  if (ackedAt != null && ackedAt <= now) return null;

  const elapsed = now - alert.createdAt;
  const k = elapsed < 0 ? 1 : Math.floor(elapsed / repeatMs) + 1;
  if (k > maxRepeats) return null;

  const at = alert.createdAt + k * repeatMs;
  if (ackedAt != null && ackedAt <= at) return null;
  return at;
}
