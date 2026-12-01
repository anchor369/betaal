/**
 * Offline outbox: a pure queue of rows waiting to be written to the server.
 *
 * Delivery is at-least-once; the server write is an upsert keyed by `id`,
 * so the server ends up with every row exactly once even if a request
 * succeeded but its response was lost.
 *
 * Pure module: the web app persists `OutboxState` in IndexedDB and performs
 * the network calls. Spec: .kiro/specs/03-sensor-app (Requirement 4.3).
 */

export type OutboxTable = 'events' | 'alerts';

export interface OutboxItem<Row> {
  id: string;
  table: OutboxTable;
  row: Row;
  attempts: number;
  /** Earliest time (ms) this item may be sent again. */
  nextAttemptAt: number;
}

export interface OutboxState<Row> {
  items: OutboxItem<Row>[];
}

export const MAX_BACKOFF_MS = 60_000;

export function emptyOutbox<Row>(): OutboxState<Row> {
  return { items: [] };
}

/** Retry delay after `attempts` failures: 1 s, 2 s, 4 s … capped at 60 s. */
export function backoffMs(attempts: number): number {
  if (attempts <= 0) return 0;
  return Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (attempts - 1));
}

/** Add a row. A second enqueue of the same id is ignored (keeps the first). */
export function enqueue<Row>(state: OutboxState<Row>, table: OutboxTable, id: string, row: Row, now: number): OutboxState<Row> {
  if (state.items.some((i) => i.id === id)) return state;
  return { items: [...state.items, { id, table, row, attempts: 0, nextAttemptAt: now }] };
}

/** Items ready to send now, oldest first, at most `max`. */
export function due<Row>(state: OutboxState<Row>, now: number, max = 50): OutboxItem<Row>[] {
  return state.items.filter((i) => i.nextAttemptAt <= now).slice(0, max);
}

/** The server confirmed these ids: remove them. */
export function markSent<Row>(state: OutboxState<Row>, ids: readonly string[]): OutboxState<Row> {
  const done = new Set(ids);
  return { items: state.items.filter((i) => !done.has(i.id)) };
}

/** Sending these ids failed (or the reply was lost): back off and keep them. */
export function markFailed<Row>(state: OutboxState<Row>, ids: readonly string[], now: number): OutboxState<Row> {
  const failed = new Set(ids);
  return {
    items: state.items.map((i) => {
      if (!failed.has(i.id)) return i;
      const attempts = i.attempts + 1;
      return { ...i, attempts, nextAttemptAt: now + backoffMs(attempts) };
    }),
  };
}

/** Earliest time anything can be sent, or null when empty. */
export function nextWake<Row>(state: OutboxState<Row>): number | null {
  if (state.items.length === 0) return null;
  return Math.min(...state.items.map((i) => i.nextAttemptAt));
}
