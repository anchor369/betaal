import { ntfyPriority, ntfyTag, type AlertSeverity } from '@betaal/core';

/** ntfy topics: letters, digits, dash and underscore, 1 to 64 characters. */
export const NTFY_TOPIC = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidTopic(topic: string): boolean {
  return NTFY_TOPIC.test(topic);
}

/**
 * Push an alert to every phone subscribed to the topic in the ntfy app.
 * Only the alert sentence is sent: never audio, never raw sensor data.
 */
export async function sendNtfy(topic: string, severity: AlertSeverity, message: string): Promise<boolean> {
  if (!isValidTopic(topic)) return false;
  try {
    const res = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
      method: 'POST',
      body: message,
      headers: {
        Title: 'Betaal',
        Priority: String(ntfyPriority(severity)),
        Tags: ntfyTag(severity),
      },
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** A random, hard-to-guess topic for a new home (topics are public on ntfy.sh). */
export function randomTopic(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  const suffix = Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 14);
  return `betaal-${suffix}`;
}
