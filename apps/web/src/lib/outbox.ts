import { get, set } from 'idb-keyval';
import { due, emptyOutbox, enqueue, markFailed, markSent, nextWake, type OutboxState, type OutboxTable } from '@betaal/core';
import { supabase } from './supabase';

/** A row for the `events` or `alerts` table. Must carry its own client-generated uuid. */
export type OutboxRow = { id: string } & Record<string, unknown>;

const KEY = 'betaal.outbox.v1';

let state: OutboxState<OutboxRow> = emptyOutbox();
let loaded: Promise<void> | null = null;
let flushing = false;
let timer: number | undefined;

function load(): Promise<void> {
  loaded ??= get<OutboxState<OutboxRow>>(KEY).then((saved) => {
    if (saved?.items) state = saved;
  });
  return loaded;
}

async function save(): Promise<void> {
  await set(KEY, state);
}

function schedule(): void {
  window.clearTimeout(timer);
  const wake = nextWake(state);
  if (wake === null) return;
  timer = window.setTimeout(() => void flush(), Math.max(250, wake - Date.now()));
}

/** Queue a row; it is written to Supabase now if online, or later when back online. */
export async function queue(table: OutboxTable, row: OutboxRow): Promise<void> {
  await load();
  state = enqueue(state, table, row.id, row, Date.now());
  await save();
  void flush();
}

/** Send everything due. Safe to call often: upserts by id never duplicate rows. */
export async function flush(): Promise<void> {
  await load();
  if (flushing || !navigator.onLine) {
    schedule();
    return;
  }
  flushing = true;
  try {
    const batch = due(state, Date.now());
    for (const table of ['events', 'alerts'] as const) {
      const items = batch.filter((i) => i.table === table);
      if (items.length === 0) continue;
      const { error } = await supabase()
        .from(table)
        .upsert(items.map((i) => i.row), { onConflict: 'id', ignoreDuplicates: true });
      const ids = items.map((i) => i.id);
      state = error ? markFailed(state, ids, Date.now()) : markSent(state, ids);
      await save();
    }
  } catch {
    // network error: everything in this batch backs off
    state = markFailed(state, due(state, Date.now()).map((i) => i.id), Date.now());
    await save();
  } finally {
    flushing = false;
    schedule();
  }
}

export async function pendingCount(): Promise<number> {
  await load();
  return state.items.length;
}

/** Start flushing on load and whenever the phone comes back online. */
export function startOutbox(): () => void {
  const onOnline = () => void flush();
  window.addEventListener('online', onOnline);
  void flush();
  return () => {
    window.removeEventListener('online', onOnline);
    window.clearTimeout(timer);
  };
}

/** Drop everything waiting to send (used when this phone is unpaired or removed). */
export async function clearOutbox(): Promise<void> {
  await load();
  state = emptyOutbox();
  await save();
  window.clearTimeout(timer);
}
