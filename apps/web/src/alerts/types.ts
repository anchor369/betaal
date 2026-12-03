import type { AlertSeverity } from '@betaal/core';

export type VoiceLang = 'en-IN' | 'hi-IN' | 'kn-IN';

/** One alert as shown on a device. `message` is already in the home's language. */
export interface BetaalAlert {
  id: string;
  severity: AlertSeverity;
  message: string;
  /** Sound or machine name, e.g. "Cooker". */
  subject?: string;
  /** UTC ms. */
  createdAt: number;
  /**
   * Speak it on this device? The Betaal that heard the sound speaks; other phones and
   * dashboards flash and vibrate silently (no echo from three devices). Default true.
   */
  speak?: boolean;
  /** The same sentence in English, spoken if this device has no voice for its language. */
  spokenEn?: string;
  /** Name of the Betaal that heard it, shown on the takeover ("Kitchen Betaal"). */
  source?: string;
  /** Alerts with the same group (the rule id) merge into one card: "Doorbell ×3". */
  group?: string;
  /** This sound's own vibration rhythm (ms on/off), so it can be told apart without looking. */
  vibe?: number[];
  /** How many alerts this card stands for (set by the provider when merging). */
  count?: number;
  /** Room (Betaal) id where it happened, so the house can light that room. */
  roomId?: string;
  /** Set for alerts about a sound: lets the takeover offer "Not the cooker" (spec 08 feedback). */
  wrong?: WrongTarget;
}

/** Who should learn from a "Not the …" tap: the sound, and the Betaal that heard it. */
export interface WrongTarget {
  homeId: string;
  soundId: string;
  deviceId: string | null;
  alertId: string;
}

export interface AlertSettings {
  lang: VoiceLang;
  /** Deaf mode: no voice; light, vibration and screen stay on. */
  silent: boolean;
  ntfyTopic: string;
  /** 'on' after the user enabled it and the torch worked; 'unavailable' after a failure. */
  torch: 'off' | 'on' | 'unavailable';
  /** Per-device choices (devices.alert_prefs), editable from any device of the home. */
  speakMode: SpeakMode;
  sound: boolean;
  vibrate: boolean;
  /** Use the flashlight when it is enabled on this phone. */
  torchPref: boolean;
  volume: 'normal' | 'loud';
  /** Home-wide quiet hours: only Urgent alerts make sound. Minutes after midnight. */
  quiet: { on: boolean; start: number; end: number };
}

export type SpeakMode = 'never' | 'heard' | 'all';

/** What is stored in devices.alert_prefs. */
export interface DevicePrefs {
  speak: SpeakMode;
  sound: boolean;
  vibrate: boolean;
  torch: boolean;
  volume: 'normal' | 'loud';
}

export const DEFAULT_DEVICE_PREFS: DevicePrefs = { speak: 'heard', sound: true, vibrate: true, torch: true, volume: 'normal' };

/**
 * Cross-device sync (Supabase realtime). Implemented in spec 03; the provider
 * works locally without it.
 */
export interface AlertSync {
  /** Subscribe to alerts raised and acknowledged on other devices. Returns an unsubscribe function. */
  subscribe(onRemoteAlert: (alert: BetaalAlert) => void, onRemoteAck: (id: string) => void): () => void;
  /** Mark an alert acknowledged for the whole home. */
  acknowledge(id: string, at: number): Promise<void>;
}
