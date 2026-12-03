import { useEffect, useState } from 'react';
import type { AlertSeverity } from '@betaal/core';
import type { BetaalAlert } from './types';
import { useAlerts } from './AlertProvider';

const LABEL: Record<AlertSeverity, string> = {
  critical: 'URGENT',
  warning: 'CHECK THIS',
  info: 'HEADS UP',
  success: 'DONE',
};

const BG: Record<AlertSeverity, string> = {
  critical: 'bg-sindoor',
  warning: 'bg-diya',
  info: 'bg-jade',
  success: 'bg-jade',
};

function defaultAgo(s: number): string {
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

export interface TakeoverText {
  /** Word shown at the top for each severity. */
  labels?: Record<AlertSeverity, string>;
  gotIt?: string;
  more?: (n: number) => string;
  /** "Got it to all (3)" when several alerts wait. */
  gotItAll?: (n: number) => string;
  /** Seconds since the alert → "2 min ago". */
  ago?: (seconds: number) => string;
}

function Icon({ severity }: { severity: AlertSeverity }) {
  const common = { width: 120, height: 120, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (severity === 'success') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="10" />
        <path d="m7.5 12.5 3 3 6-6.5" />
      </svg>
    );
  }
  if (severity === 'warning') {
    return (
      <svg {...common}>
        <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4M12 17h.01" />
      </svg>
    );
  }
  if (severity === 'critical') {
    return (
      <svg {...common}>
        <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.9 1.9 0 0 0 3.4 0M2 4l2 1.5M22 4l-2 1.5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M12 2a7 7 0 0 0-7 7v11l2.5-2 2.5 2 2-2 2 2 2.5-2 2.5 2V9a7 7 0 0 0-7-7Z" />
      <path d="M9.5 10h.01M14.5 10h.01" />
    </svg>
  );
}

/**
 * Full-screen alert. Works without sound: colour + icon + word + sentence.
 * Critical alerts flash, unless the user prefers reduced motion (then a thick static border).
 */
export function AlertTakeover({ labels = LABEL, gotIt = 'Got it', more = (n) => `+${n} more`, gotItAll = (n) => `Got it to all (${n})`, ago = defaultAgo, notThis, onWrong }: TakeoverText & {
  /** "Not the {subject}" label; with onWrong, shown for alerts about a sound. */
  notThis?: (subject: string) => string;
  /** Report a false alarm; the alert is acknowledged after it resolves. */
  onWrong?: (a: BetaalAlert) => Promise<void>;
} = {}) {
  const { current, waiting, acknowledge, acknowledgeAll, queue } = useAlerts();
  const [now, setNow] = useState(() => Date.now());
  const [wrongBusy, setWrongBusy] = useState(false);

  useEffect(() => {
    if (!current) return;
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [current]);

  if (!current) return null;
  const { severity } = current;
  const flashing = severity === 'critical';

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="betaal-alert-text"
      className={`fixed inset-0 z-50 flex flex-col items-center justify-between p-6 text-night ${BG[severity]} ${flashing ? 'betaal-flash' : ''}`}
    >
      <div className="flex w-full items-center justify-between text-lg font-bold tracking-wide">
        <span>{labels[severity]}</span>
        {waiting > 0 && <span>{more(waiting)}</span>}
      </div>

      <div className="flex flex-col items-center gap-6 text-center">
        <Icon severity={severity} />
        {current.subject && (
          <p className="text-2xl font-bold uppercase">
            {current.subject}
            {(current.count ?? 1) > 1 && <span className="ml-3 rounded-full bg-night px-3 py-1 text-xl text-mist">×{current.count}</span>}
          </p>
        )}
        {!current.subject && (current.count ?? 1) > 1 && <p className="rounded-full bg-night px-3 py-1 text-xl font-bold text-mist">×{current.count}</p>}
        {current.source && <p className="text-lg font-bold opacity-80">📍 {current.source}</p>}
        <p id="betaal-alert-text" aria-live="assertive" className="font-heading text-4xl font-bold leading-tight sm:text-5xl">
          {current.message}
        </p>
        <p className="text-lg">{ago(Math.max(0, Math.round((now - current.createdAt) / 1000)))}</p>
      </div>

      <div className="flex w-full max-w-md flex-col gap-3">
        {waiting > 0 && (
          <ul className="flex flex-wrap justify-center gap-2" aria-label={more(waiting)}>
            {queue
              .filter((a) => a.id !== current.id)
              .slice(0, 3)
              .map((a) => (
                <li key={a.id} className="rounded-full bg-night/25 px-3 py-1 text-base font-bold">
                  {a.subject ?? a.message.slice(0, 28)}
                  {a.source ? ` · ${a.source}` : ''}
                </li>
              ))}
          </ul>
        )}
        <button
          type="button"
          autoFocus
          onClick={() => acknowledge(current.id)}
          className="press h-20 w-full rounded-2xl bg-night text-3xl font-bold text-mist shadow-lg focus:outline-none focus:ring-4 focus:ring-night/40"
        >
          {gotIt}
        </button>
        {current.wrong && onWrong && notThis && (
          <button
            type="button"
            disabled={wrongBusy}
            onClick={() => {
              setWrongBusy(true);
              void onWrong(current)
                .then(() => acknowledge(current.id))
                .catch(() => {})
                .finally(() => setWrongBusy(false));
            }}
            className="press flex h-14 w-full items-center justify-center gap-2 rounded-2xl border-4 border-night/60 text-xl font-bold disabled:opacity-60"
          >
            <span aria-hidden="true">🚩</span> {notThis(current.subject ?? '')}
          </button>
        )}
        {waiting > 0 && (
          <button type="button" onClick={acknowledgeAll} className="press h-14 w-full rounded-2xl border-4 border-night text-xl font-bold">
            {gotItAll(waiting + 1)}
          </button>
        )}
      </div>
    </div>
  );
}
