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
}

export interface AlertSettings {
  lang: VoiceLang;
  /** Deaf mode: no voice; light, vibration and screen stay on. */
  silent: boolean;
  ntfyTopic: string;
  /** 'on' after the user enabled it and the torch worked; 'unavailable' after a failure. */
  torch: 'off' | 'on' | 'unavailable';
}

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
