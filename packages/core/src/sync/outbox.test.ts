import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  backoffMs,
  due,
  emptyOutbox,
  enqueue,
  markFailed,
  markSent,
  nextWake,
  MAX_BACKOFF_MS,
  type OutboxState,
  type OutboxTable,
} from './outbox';

interface Row {
  id: string;
  v: number;
}

describe('outbox – examples', () => {
  it('enqueue ignores a duplicate id', () => {
    let s = emptyOutbox<Row>();
    s = enqueue(s, 'events', 'a', { id: 'a', v: 1 }, 0);
    s = enqueue(s, 'events', 'a', { id: 'a', v: 2 }, 0);
    expect(s.items).toHaveLength(1);
    expect(s.items[0]?.row.v).toBe(1);
  });

  it('a failed item waits for its backoff before it is due again', () => {
    let s = enqueue(emptyOutbox<Row>(), 'events', 'a', { id: 'a', v: 1 }, 0);
    s = markFailed(s, ['a'], 1_000);
    expect(due(s, 1_500)).toHaveLength(0);
    expect(due(s, 2_000)).toHaveLength(1);
    expect(nextWake(s)).toBe(2_000);
  });

  it('backoff doubles and is capped at 60 s', () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([1000, 2000, 4000, 8000]);
    expect(backoffMs(30)).toBe(MAX_BACKOFF_MS);
  });

  it('markSent removes only the confirmed ids', () => {
    let s = emptyOutbox<Row>();
    for (const id of ['a', 'b', 'c']) s = enqueue(s, 'events', id, { id, v: 0 }, 0);
    s = markSent(s, ['b']);
    expect(s.items.map((i) => i.id)).toEqual(['a', 'c']);
  });
});

// ── Property: exactly-once on the server ─────────────────────────────
// Operations a sensor phone can experience, in any order.
type Op =
  | { kind: 'enqueue'; id: string; v: number }
  | { kind: 'flushOk' }
  | { kind: 'flushFail' } // request never reached the server
  | { kind: 'flushLostReply' } // server applied the upsert, but the phone saw an error
  | { kind: 'reload' } // page reload: state round-trips through IndexedDB (JSON)
  | { kind: 'wait'; ms: number };

const arbId = fc.constantFrom('e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8');
const arbOp: fc.Arbitrary<Op> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('enqueue' as const), id: arbId, v: fc.integer() }) },
  { weight: 2, arbitrary: fc.constant<Op>({ kind: 'flushOk' }) },
  { weight: 2, arbitrary: fc.constant<Op>({ kind: 'flushFail' }) },
  { weight: 2, arbitrary: fc.constant<Op>({ kind: 'flushLostReply' }) },
  { weight: 1, arbitrary: fc.constant<Op>({ kind: 'reload' }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('wait' as const), ms: fc.integer({ min: 0, max: 90_000 }) }) },
);

interface World {
  outbox: OutboxState<Row>;
  server: Map<string, Row>; // upsert keyed by id
  serverWrites: Map<string, number>;
  firstRow: Map<string, Row>; // what the phone first enqueued per id
  now: number;
}

function upsert(w: World, rows: { id: string; table: OutboxTable; row: Row }[]) {
  for (const r of rows) {
    if (!w.server.has(r.id)) w.server.set(r.id, r.row); // ignoreDuplicates upsert
    w.serverWrites.set(r.id, (w.serverWrites.get(r.id) ?? 0) + 1);
  }
}

function apply(w: World, op: Op): void {
  switch (op.kind) {
    case 'enqueue': {
      const row = { id: op.id, v: op.v };
      if (!w.firstRow.has(op.id) && !w.server.has(op.id)) w.firstRow.set(op.id, row);
      if (!w.server.has(op.id)) w.outbox = enqueue(w.outbox, 'events', op.id, row, w.now);
      break;
    }
    case 'flushOk': {
      const batch = due(w.outbox, w.now);
      upsert(w, batch);
      w.outbox = markSent(w.outbox, batch.map((b) => b.id));
      break;
    }
    case 'flushFail': {
      const batch = due(w.outbox, w.now);
      w.outbox = markFailed(w.outbox, batch.map((b) => b.id), w.now);
      break;
    }
    case 'flushLostReply': {
      const batch = due(w.outbox, w.now);
      upsert(w, batch);
      w.outbox = markFailed(w.outbox, batch.map((b) => b.id), w.now);
      break;
    }
    case 'reload':
      w.outbox = JSON.parse(JSON.stringify(w.outbox)) as OutboxState<Row>;
      break;
    case 'wait':
      w.now += op.ms;
      break;
  }
}

/** Phone comes back online for good: keep flushing until empty. */
function drain(w: World): void {
  for (let i = 0; i < 1000 && w.outbox.items.length > 0; i++) {
    const wake = nextWake(w.outbox);
    if (wake !== null && wake > w.now) w.now = wake;
    apply(w, { kind: 'flushOk' });
  }
}

describe('outbox – properties', () => {
  it('every enqueued event reaches the server exactly once, with its first value, for any interleaving', () => {
    fc.assert(
      fc.property(fc.array(arbOp, { maxLength: 60 }), (ops) => {
        const w: World = { outbox: emptyOutbox(), server: new Map(), serverWrites: new Map(), firstRow: new Map(), now: 0 };
        for (const op of ops) apply(w, op);
        drain(w);

        expect(w.outbox.items).toHaveLength(0);
        expect([...w.server.keys()].sort()).toEqual([...w.firstRow.keys()].sort());
        for (const [id, row] of w.firstRow) expect(w.server.get(id)).toEqual(row);
      }),
      { numRuns: 500 },
    );
  });

  it('an item the server confirmed is never sent again', () => {
    fc.assert(
      fc.property(fc.array(arbOp, { maxLength: 60 }), (ops) => {
        const w: World = { outbox: emptyOutbox(), server: new Map(), serverWrites: new Map(), firstRow: new Map(), now: 0 };
        const confirmed = new Set<string>();
        for (const op of ops) {
          if (op.kind === 'flushOk') {
            const batch = due(w.outbox, w.now);
            for (const b of batch) expect(confirmed.has(b.id)).toBe(false);
            batch.forEach((b) => confirmed.add(b.id));
          }
          apply(w, op);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('nothing is ever sent before its backoff time', () => {
    fc.assert(
      fc.property(fc.array(arbOp, { maxLength: 40 }), (ops) => {
        const w: World = { outbox: emptyOutbox(), server: new Map(), serverWrites: new Map(), firstRow: new Map(), now: 0 };
        for (const op of ops) {
          for (const item of due(w.outbox, w.now)) expect(item.nextAttemptAt).toBeLessThanOrEqual(w.now);
          apply(w, op);
        }
      }),
    );
  });
});
