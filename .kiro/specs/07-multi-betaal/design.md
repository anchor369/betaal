# Design Document: 07 Multi-Betaal

## Overview

Several Betaal sensor phones in one home act as one. Sounds are shared, duplicate detections of one sound fuse into a single logical event, one elected phone (the brain) runs the rule engine for the whole home, and simultaneous alerts appear in an ordered, acknowledgeable queue.

This design builds ONLY the pure core in `packages/core/src/home/`. The runtime (`useHomeBrain`, Broadcast, saving state) and the screens (takeover, `apps/web/src/dash/*`, which supersedes `pages/HomePage.tsx` and `dashboard/*`) are implemented in apps/web by Claude, outside this spec, and are described here only as the interfaces the core serves. No new migration: `supabase/migrations/005_home_v2.sql` already adds `homes.engine_state jsonb`, `homes.brain_device`, `events.cluster_id` and the RPC `set_home_runtime(target_home, new_engine_state, new_brain)`; the brain saves through that RPC because sensors are not home owners. `sounds.listen_on` selects the Betaals that listen for a sound (null = all). The sensor route is `/s`. Source brief: `docs/design/multi-betaal.md`.

Key decisions:
- **Fusion is a pure reducer** over a JSON-serialisable state. A new cluster emits its event immediately (latency over waiting for the window). Later joins only update `heardBy`.
- **Election is a pure function** of the device list and `now`, so every device computes the same answer.
- **Alert ids are content hashes** of `(ruleId, triggerKey)`, so two brains that both fire produce the same id and the database upsert collapses them.
- **The alert queue is a pure reducer** that also owns the speech throttle (`lastSpokenAt`), so the UI does no ordering or coalescing logic.
- **Late events are clamped, not lost.** `toEngineInput` turns slightly late events into inputs the engine accepts, and marks very late ones as timeline only.
- **Prototype safety:** all maps keyed by ids that come from data (device ids, rule ids, sound ids) are read with `Object.prototype.hasOwnProperty.call` and written with `{ ...obj, [key]: value }`. A past fast-check failure showed that `soundId = "constructor"` read `Object.prototype.constructor` through `map[key]`. `rules/describe.ts` fixed it with `ownGet`. A computed key in an object literal creates an own property even for `"__proto__"`, so spread writes are safe. Tests fuzz `"constructor"`, `"__proto__"` and `"toString"`.

Research: none needed beyond the existing code. Supabase Realtime Broadcast and the `uuid` column type are already used by the project. The alert id must be accepted by Postgres `uuid`, which accepts any 8-4-4-4-12 hex string. Version and variant bits are set so that it also looks like a valid UUID.

## Architecture

```mermaid
flowchart LR
  subgraph Phones[Sensor phones]
    K[Kitchen detector]
    H[Hall detector]
    W[Washer machine monitor]
  end
  K -- own detection, direct --> F
  H -- Broadcast + Outbox --> D[dedupe by event id]
  W -- Broadcast + Outbox --> D
  D --> F[fuse: Detection to LogicalEvent]
  F -- LogicalEvent --> O[toEngineInput]
  D -- machine events --> O
  O --> B[Brain: step of spec 02]
  B -- alerts with alertId --> DB[(Supabase alerts upsert)]
  B -- engine and fusion state every 30 s, via set_home_runtime --> S[(homes.engine_state)]
  DB -- realtime --> Q[alertQueue: enqueueAlert]
  Q --> U[Takeover and dashboard]
  E[electBrain] -. decides which phone runs this chain .-> B
```

Only one phone runs the "Brain" box at a time (`electBrain`). Every phone runs the queue and UI for alerts it receives.

```mermaid
sequenceDiagram
  participant K as Kitchen
  participant H as Hall
  participant B as Brain
  K->>B: detection whistle t=0 conf 0.91
  Note over B: new cluster, event emitted now
  H->>B: detection whistle t=400 conf 0.62
  Note over B: joins cluster, no event, bestDevice stays Kitchen
  B->>B: step(engine, sound event)
  B-->>K: alert, device_id = Kitchen (Kitchen speaks)
```

### Module layout
```
packages/core/src/home/
  fuse.ts            // Detection, Cluster, FusionState, LogicalEvent, FUSE_WINDOW_MS, initialFusionState, fuse
  brain.ts           // BrainCandidate, BRAIN_ONLINE_MS, electBrain
  alertId.ts         // alertId, machineTriggerKey
  alertQueue.ts      // urgency rank, comparator, AlertQueueState, enqueueAlert, acknowledgeCard, acknowledgeAll
  order.ts           // MAX_LAG_MS, toEngineInput
  index.ts           // explicit named exports (types too), including MAX_LAG_MS and toEngineInput
  fuse.test.ts
  brain.test.ts
  alertId.test.ts
  alertQueue.test.ts
  order.test.ts
  failover.test.ts   // imports step, initialEngineState from ../rules/engine and RuleSchema from ../rules/schema (read-only use)
```
`packages/core/src/index.ts` adds `export * from './home/index'`. No browser APIs, no `Date.now`, no randomness, no I/O. Strict TypeScript, no `any`, named exports. `alertQueue.ts` imports `AlertSeverity` from `../alerts/patterns` (`'critical' | 'warning' | 'info' | 'success'`).

## Components and Interfaces

### fuse.ts
```ts
export const FUSE_WINDOW_MS = 4000
export const FUSE_PRUNE_MS = 2 * FUSE_WINDOW_MS

export interface Detection { soundId: string; deviceId: string; confidence: number; ts: number }
export interface Cluster {
  id: string; soundId: string; firstTs: number; firstDeviceId: string
  heardBy: Record<string, number>; bestDevice: string; detections: number
}
export interface FusionState { clusters: Cluster[]; latestTs: number }   // JSON-serialisable
export interface LogicalEvent {
  id: string; soundId: string; ts: number; deviceId: string; confidence: number
  heardBy: Record<string, number>; bestDevice: string   // ts/deviceId/confidence = the first detection
}
export function initialFusionState(): FusionState
export function fuse(state: FusionState, d: Detection):
  { state: FusionState; event: LogicalEvent | null; cluster: Cluster }
```

Algorithm for `fuse`:
1. `latestTs = max(state.latestTs, d.ts)`.
1b. A detection is a duplicate delivery if an open cluster `c` exists with `c.soundId === d.soundId && c.firstTs === d.ts && c.firstDeviceId === d.deviceId`. The comparison uses FIELDS, not the id string, because ids join fields with ":" and could collide as strings. On a duplicate return `{ state: { ...state, latestTs }, event: null, cluster: c }`. This runs before joining, so a re-delivered first detection cannot join a different nearby cluster.
2. Candidates are open clusters with the same `soundId`, `|d.ts - firstTs| <= FUSE_WINDOW_MS` (inclusive, either direction), and `d.deviceId` not an own key of `heardBy`.
3. If candidates exist, join the one with the smallest `|d.ts - firstTs|` (tie: smaller `firstTs`, then smaller `id`). Set `heardBy = { ...heardBy, [deviceId]: confidence }`, `detections += 1`, and `bestDevice` to the highest confidence (tie: smallest device id). Cluster `id` and `firstTs` never change. `event` is `null`. This also covers late arrival: an earlier `ts` inside the window joins and creates no second event.
4. Otherwise open a cluster with id `${soundId}:${firstTs}:${firstDeviceId}` (`firstTs = d.ts`, `firstDeviceId = d.deviceId`) and return its `LogicalEvent` immediately.
5. Prune clusters with `firstTs < latestTs - FUSE_PRUNE_MS`. The returned `cluster` is reported even if it is pruned at once. An ancient detection yields an event that `toEngineInput` turns into `null` (timeline only).

Assumptions and notes:
- The arrival delay of a detection is at most `FUSE_WINDOW_MS` relative to the newest `ts` seen. Older ones are treated as stale.
- Duplicates of a cluster-opening detection emit no second event (step 1b). The caller's event-id dedupe handles everything else: a re-delivered detection that had joined a cluster has no cluster of its own and is not caught by step 1b.
- Cluster ids in the state are pairwise unique, assuming `soundId` and `deviceId` contain no ":" (true for UUIDs).
- `fuse` never mutates its input; clusters are copied on change.
- **Why P4 needs conditions.** Chains of detections that are each within the window of the next can merge or split depending on arrival order, because the first arrival is the anchor. Example with distinct devices at `ts` 0, 3000, 6000: arrival order 0, 3000, 6000 gives two clusters (6000 is 6000 from the anchor 0). Arrival order 3000, 0, 6000 gives one cluster (both are within 3000 of the anchor 3000). So P4 is only claimed for groups whose span is at most `FUSE_WINDOW_MS` and whose nearest members of different groups are more than `FUSE_WINDOW_MS` apart, and, for arrival order, only under bounded lateness or a total span of at most `FUSE_PRUNE_MS` (pruning relative to the newest `ts` can drop an early cluster).

### brain.ts
```ts
export const BRAIN_ONLINE_MS = 45_000
export interface BrainCandidate { id: string; kind: 'sensor' | 'dashboard'; lastSeen: number; createdAt: number } // ms since epoch
export function electBrain(devices: BrainCandidate[], now: number): string | null
```
Online means `kind === 'sensor'` and `now - lastSeen <= BRAIN_ONLINE_MS`. A `lastSeen` in the future counts as online. The winner has the earliest `createdAt`, tie: smallest id by plain `<` string comparison (not `localeCompare`, which depends on locale). Returns `null` if the list is empty or no sensor is online. Does not mutate the input. The web layer converts ISO strings from the `devices` table to ms, and must add `created_at` to its select in `lib/home.ts` (`DeviceRow` currently has no `created_at`).

### alertId.ts
```ts
export function alertId(ruleId: string, triggerKey: string): string          // "xxxxxxxx-xxxx-8xxx-yxxx-xxxxxxxxxxxx"
export function machineTriggerKey(machineId: string, runStartTs: number): string   // `${machineId}:${runStartTs}`
```
`alertId` hashes the unambiguous string `JSON.stringify([ruleId, triggerKey])` with a 128-bit non-cryptographic hash implemented in the file (four 32-bit lanes, cyrb128 style, synchronous, no crypto API). The 128 bits are formatted as lowercase 8-4-4-4-12 hex with version nibble `8` and variant bits `10xx`, so Postgres `uuid` accepts it. JSON encoding removes separator ambiguity: `("a|b","c")` and `("a","b|c")` serialise differently. This is not a security feature; ids are only for dedupe.

`triggerKey` is the cluster id for sound alerts and `machineTriggerKey(machineId, runStartTs)` for machine alerts. The brain reads the run start from the engine state before calling `step`, because the engine clears `runs[m].startTs` on IDLE.

### alertQueue.ts
```ts
import type { AlertSeverity } from '../alerts/patterns'
export const SPEAK_MIN_GAP_MS = 30_000
export interface IncomingAlert {
  id: string; ruleId: string; severity: AlertSeverity; message: string
  subject?: string; source?: string; speak?: boolean; createdAt: number
}
export interface QueueCard {
  id: string; alertIds: string[]; ruleId: string; severity: AlertSeverity; message: string
  subject?: string; source?: string; createdAt: number; lastAt: number; count: number
}
export interface AlertQueueState { cards: QueueCard[]; lastSpokenAt: Record<string, number> } // cards always sorted by compareCards
export function initialAlertQueue(): AlertQueueState
export function urgencyRank(s: AlertSeverity): number   // critical 3 > warning 2 > success = info 1
export function compareCards(a: QueueCard, b: QueueCard): number  // rank desc, createdAt asc, id asc: a total order
export function enqueueAlert(state: AlertQueueState, alert: IncomingAlert, now: number):
  { state: AlertQueueState; speak: boolean; merged: boolean }
export function acknowledgeCard(state: AlertQueueState, id: string):
  { state: AlertQueueState; removedIds: string[] }   // id = card id or any underlying alert id
export function acknowledgeAll(state: AlertQueueState): { state: AlertQueueState; removedIds: string[] }
export function topCard(state: AlertQueueState): QueueCard | null
export function moreCount(state: AlertQueueState): number   // cards.length - 1, never negative
```

`enqueueAlert` rules:
1. If `alert.id` is already in some card's `alertIds`, return the state unchanged with `speak: false, merged: false` (idempotent).
2. Else if an unacknowledged card with the same `ruleId` exists, merge: append to `alertIds`, `count += 1`, `lastAt = max(lastAt, alert.createdAt)`. `message`, `subject` and `source` come from the alert with the latest `createdAt`. `severity` becomes the higher urgency. Card `id` and `createdAt` are kept so the card keeps its place; re-sort because severity can change. `merged: true`.
3. Else append a new card (`count 1`, `lastAt = createdAt`, `alertIds [id]`), `merged: false`.
4. `speak = alert.speak !== false && (no own lastSpokenAt[rule] || now - lastSpokenAt[rule] >= SPEAK_MIN_GAP_MS)`. When `speak` is true, set `lastSpokenAt[rule] = now`.

Never mutates the input state. Cards stay sorted. Rule ids and alert ids are read with `hasOwnProperty` and written with computed keys in a spread. `acknowledgeCard` on an unknown id is a no-op (`removedIds: []`). Acknowledging never touches `lastSpokenAt`. The text "x3, last 10 s ago" is formatted by the UI from `count` and `lastAt`, not by core. The spec 04 repeat scheduler is separate and is not throttled by `SPEAK_MIN_GAP_MS`. Core merges alerts of the same rule while a card is unacknowledged, with no time limit; any 2-minute grouping on screens is applied by the web layer.

### order.ts
```ts
export const MAX_LAG_MS = 10_000
export function toEngineInput<E extends { ts: number }>(event: E, engineLastTs: number, maxLagMs = MAX_LAG_MS): E | null
```
Returns `null` if `event.ts < engineLastTs - maxLagMs` (stale: timeline only, no live alert). Otherwise it returns a COPY `{ ...event, ts: Math.max(event.ts, engineLastTs) }`. It never mutates the input and leaves non-ts fields unchanged. An in-order event (`ts >= engineLastTs`) keeps its `ts`. The edge `event.ts === engineLastTs - maxLagMs` is NOT stale (clamped to `engineLastTs`).

Rationale: `step()` ignores inputs with `ts < state.lastTs`. With several phones, Broadcast delay (0.5 to 2 s), the brain's own detections, its 15 s ticks (`ts = Date.now()`) and clock skew make remote events regularly arrive with `ts < lastTs`, so they would be lost from counting. Clamping to `lastTs` lets `step()` process them (it accepts `ts == lastTs`). Cost: clamping moves an event by at most `maxLagMs`, so a machine run duration can be off by up to `maxLagMs`; this is accepted. A non-finite `ts` is dropped by the web layer before calling. `EngineState.lastTs` is 0 before the first input, so everything passes then.

## Data Models

| Where | Shape |
|---|---|
| Broadcast channel `home:<homeId>` | `detection` `{ id, soundId, deviceId, confidence, ts }`; `machine` `{ id, machineId, deviceId, state, ts }`; `alert` `{ ... }`. Only labels, confidence, timestamps and device ids. No audio. |
| `homes.engine_state jsonb` | `{ engine: EngineState, fusion: FusionState }`, saved through `set_home_runtime` |
| `homes.brain_device uuid` | id of the device that last saved the state |
| `events.cluster_id` | the Cluster id of the logical event |
| `alerts.id` | `alertId(ruleId, triggerKey)`, so an upsert collapses duplicates |
| `alerts.device_id` | cluster `bestDevice` (sound) or the owning device (machine). Only that device speaks (`BetaalAlert.speak`). |

### Runtime (implemented in apps/web by Claude, outside this spec)
- `apps/web/src/sensor/useHomeBrain.ts` runs election every few seconds from the devices list and on realtime changes. The brain runs `fuse` on every detection (own detections directly, others from Broadcast or the outbox), then passes every input through `toEngineInput(event, engine.lastTs)` before `step()` (spec 02); a `null` result means timeline only. It runs `step()` for sound events from `LogicalEvent` and for all machine events. It reads the machine run start from engine state before `step()`, dedupes inputs by event id, and saves `{ engine, fusion }` via `set_home_runtime` every 30 s and after every alert. A new brain loads the saved state.
- `AlertProvider` replaces its inline sort (`PRIORITY[b.severity] - PRIORITY[a.severity] || a.createdAt - b.createdAt`) with core `compareCards`, `enqueueAlert`, `acknowledgeCard` and `acknowledgeAll`. The takeover shows severity word, item, sentence, source, and a "+N more" list with "Got it" and "Got it to all". Acknowledging a card acknowledges all its `alertIds` in the database.
- Dashboard (`apps/web/src/dash/*`) groups item cards by Betaal. The banner and timeline show the source Betaal(s) ("heard by Kitchen, Hall").
- **Watchdog (optional):** the brain, or an open dashboard if no brain is online, raises a warning when a needed sensor has `last_seen` older than 2 min. Id: ``alertId("watchdog", `${deviceId}:${lastSeen}`)``.
- **Echo guard (optional):** the detector ignores matches while the device speaks and for 1.5 s after.

## Known limits

- **Cluster id depends on arrival order.** The first arrival is the anchor, so two brains during a brief split could compute different cluster ids, and so different alert ids for the same whistle. This is accepted: screens group same-rule alerts within 2 minutes and failover state removes the split afterwards. Core coalescing merges alerts of the same rule while a card is unacknowledged with no time limit; any 2-minute grouping on screens is applied by the web layer.
- **Stale events.** Stale handling is via `toEngineInput`: events more than `MAX_LAG_MS` (10 s) older than the engine's last input (for example from a sensor that was offline for minutes) appear in the timeline but trigger no live alert. Less-late events are clamped to the engine's last `ts` and counted.
- **Fusion lateness.** Fusion assumes a detection arrives at most `FUSE_WINDOW_MS` late relative to the newest `ts` seen.
- **Id separator.** Cluster ids assume `soundId` and `deviceId` contain no ":" (true for UUIDs). With ":" two different clusters could get the same id string, although duplicate detection still compares fields.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT applies: every module in `home/` is a pure function over generated data. The runtime, SQL and UI are outside this spec and are not covered by properties.

### Property 1: One event per multi-device sound (P1)
For any sound and any k >= 1 distinct devices each detecting it once, with all `ts` inside a span of at most `FUSE_WINDOW_MS`, feeding the detections in any arrival order yields exactly 1 logical event.

**Validates: Requirements 1.2, 1.4, 1.5, 1.6, 1.8, 1.15**

### Property 2: Single-device detections are never merged (P2)
For any sequence of n detections with pairwise distinct `ts` from a single device, `fuse` emits exactly n logical events.

**Validates: Requirements 1.3, 1.16**

### Property 3: Events never exceed detections and each detection has one cluster (P3)
For any detection sequence, the number of events is at most the number of detections. A duplicate delivery (same `soundId`, `deviceId` and `ts` as an existing cluster's opening detection) emits no event and leaves the clusters unchanged (except `latestTs`). When the `ts` span is below `FUSE_PRUNE_MS`, for sequences without duplicates the sum of `detections` over clusters in the final state equals the number of detections, and with duplicates the sum plus the number of duplicates equals the number of detections. Every returned `cluster.id` equals the id of an emitted event. Cluster ids in the state are pairwise unique (ids without ":").

**Validates: Requirements 1.5, 1.6, 1.17, 1.20, 1.21**

### Property 4: Separated groups are counted independently of arrival order (P4)
For any set of groups of detections of one sound, where each group has distinct devices and a `ts` span of at most `FUSE_WINDOW_MS`, and where the nearest members of different groups are more than `FUSE_WINDOW_MS` apart, the result is exactly one event per group, provided each detection arrives at most `FUSE_WINDOW_MS` late relative to the newest `ts` seen (bounded lateness, the assumption stated in the fuse notes). Arbitrary full shuffles are only claimed when the total `ts` span is at most `FUSE_PRUNE_MS` (at most 2 groups), because pruning relative to the newest `ts` can drop an early group's cluster when a much later group arrives first; with 3 or more groups an unbounded shuffle can yield extra events, and a unit test documents a concrete counterexample.

**Validates: Requirements 1.2, 1.4, 1.9, 1.18**

### Property 5: Best device and heardBy are correct
For any cluster built from any detection sequence, `bestDevice` is the key of `heardBy` with the highest confidence (tie: smallest id), `heardBy` holds one entry per distinct joined device, and the cluster id equals `${soundId}:${firstTs}:${firstDeviceId}` and never changes after creation. Device ids and sound ids contain no ":" but include `"constructor"`, `"__proto__"` and `"toString"`.

**Validates: Requirements 1.7, 1.10**

### Property 6: Fusion state round-trip and purity
For any detection sequence, `JSON.parse(JSON.stringify(state))` is deeply equal to the state at every step. Continuing from the round-tripped state gives the same results as continuing from the original, and `fuse` does not mutate its input state.

**Validates: Requirements 1.11, 1.12**

### Property 7: Pruning bounds the state
For any detection sequence, every cluster in the state has `firstTs >= latestTs - FUSE_PRUNE_MS`.

**Validates: Requirements 1.13**

### Property 8: Election returns an online sensor or null (B1)
For any device list and `now`, `electBrain` returns `null` or the id of a device with `kind` `sensor` and `now - lastSeen <= BRAIN_ONLINE_MS`.

**Validates: Requirements 3.3, 3.4, 3.7**

### Property 9: Election is order-independent (B2)
For any device list and any permutation of it, `electBrain` returns the same result. The input list is not mutated.

**Validates: Requirements 3.5, 3.8**

### Property 10: Offline devices and dashboards never change the result (B3)
For any device list, adding any offline sensor or any dashboard (online or not) leaves the result unchanged.

**Validates: Requirements 3.4, 3.6**

### Property 11: No online sensor precedes the winner (B4)
For any device list with a non-null result, no online sensor has an earlier `createdAt`, or an equal `createdAt` with a smaller id, than the winner.

**Validates: Requirements 3.1, 3.2**

### Property 12: Alert id is deterministic and UUID-shaped (A1)
For any `(ruleId, triggerKey)`, calling `alertId` twice returns the same string, and the string matches `/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/`.

**Validates: Requirements 5.1, 5.2**

### Property 13: Alert ids do not collide (A2)
For any two different `(ruleId, triggerKey)` pairs, drawn over 10 000 random cases with separator-heavy strings (`|`, `:`, `,`, `"`, `\` and unicode), the ids differ.

**Validates: Requirements 5.3**

### Property 14: Queue order is a total order (Q1)
For any cards, `compareCards` is antisymmetric, transitive and total, and returns 0 only for the same id. After any sequence of `enqueueAlert` calls the cards are sorted by `compareCards`. For distinct rule ids the resulting card list does not depend on arrival order.

**Validates: Requirements 7.1, 7.11**

### Property 15: Coalescing never loses an alert (Q2)
For any alert sequence, every distinct enqueued alert id appears in exactly one card's `alertIds` until acknowledged, and every `ruleId` with an unacknowledged alert has exactly one card. A merged card's `count` equals the length of its `alertIds`.

**Validates: Requirements 7.3, 7.4, 7.10**

### Property 16: Acknowledging removes exactly what it should (Q3)
For any queue and any alert id that is in a card, `acknowledgeCard` removes exactly that card, returns exactly its `alertIds`, and leaves every other card deeply equal. For any unknown id it is a no-op. `acknowledgeAll` empties the queue and returns every alert id. Neither changes `lastSpokenAt`.

**Validates: Requirements 7.5, 7.8, 7.9**

### Property 17: Speech is throttled per rule (Q4)
For any sequence of enqueues with non-decreasing `now`, the times at which `speak` is true for one rule are at least `SPEAK_MIN_GAP_MS` apart. An alert with `speak: false` never speaks.

**Validates: Requirements 7.7**

### Property 18: Enqueue is idempotent (Q5)
For any queue state and any alert, enqueueing the same alert twice gives the same state as enqueueing it once, and the second call returns `speak: false, merged: false`.

**Validates: Requirements 7.6**

### Property 19: Home runtime state round-trip (failover)
For every engine state reachable by `step()` (spec 02) from `initialEngineState()` over generated rules (every rule built with `RuleSchema.parse`) and event sequences (sound, machine_state and tick events with increasing `ts`), and every fusion state reachable by `fuse`, `JSON.parse(JSON.stringify({ engine, fusion }))` deep-equals `{ engine, fusion }`, and running the next inputs from the restored state gives the same alerts and events as from the original. Note that `firedThisRun` stores a run start `ts` per rule and is JSON-safe.

**Validates: Requirements 1.12, 1.19**

### Property 20: Late-event admission
For any event, `engineLastTs` and `maxLagMs`, the result of `toEngineInput` is `null` or has `ts >= engineLastTs`, and is `null` if and only if `event.ts < engineLastTs - maxLagMs`. An in-order event is returned with `ts` unchanged.

**Validates: Requirements 4.10, 12.2, 12.3, 12.4, 12.7**

### Property 21: toEngineInput is a pure copy
For any event, `engineLastTs` and `maxLagMs`, a non-null result has all non-`ts` fields equal to the input's, the input is not mutated, and the result is a different object from the input.

**Validates: Requirements 12.5, 12.8**

## Error Handling

- `fuse` never throws. It assumes finite `ts` and `confidence`; the web layer drops non-finite values before calling it. A stale detection is turned into `null` by `toEngineInput` (timeline only, Requirement 4.10).
- `electBrain` returns `null` for an empty or all-offline list. The web layer then runs no brain, and the watchdog (if enabled) lets a dashboard warn.
- `alertId` accepts any string and always returns a valid UUID-shaped id.
- `enqueueAlert` and `acknowledgeCard` return unchanged state for duplicates and unknown ids instead of throwing.
- Runtime (outside this spec): a missed Broadcast is covered by outbox inserts (event-id dedupe). A failed state save is retried at the next 30 s tick. A new brain with no saved state starts from `initialFusionState()` and the initial engine state.

## Requirements Coverage

Criteria of Requirements 1, 3, 5, 7 and 12 mapped to a property (P) or a named unit test (U, listed in Testing Strategy).

| Criterion | Covered by |
|---|---|
| 1.1 | Not core-testable: `sounds.listen_on` is applied in apps/web |
| 1.2 | P1, P4, U window boundary |
| 1.3 | P2, U device already in cluster opens a new cluster |
| 1.4 | P1, P4 |
| 1.5 | P1, P3 |
| 1.6 | P1, P3 |
| 1.7 | P5, U tie-breaks (bestDevice) |
| 1.8 | P1, U late arrival |
| 1.9 | P4, U tie-breaks (cluster choice) |
| 1.10 | P5 |
| 1.11 | P6, U fuse does not mutate input |
| 1.12 | P6, P19 |
| 1.13 | P7 |
| 1.14 | Not core-testable: caller dedupe by event id |
| 1.15 | P1 |
| 1.16 | P2 |
| 1.17 | P3 |
| 1.18 | P4, U chain 0, 3000, 6000 |
| 1.19 | P19 |
| 1.20 | P3, U duplicate delivery, U field comparison |
| 1.21 | P3 |
| 3.1 | P11, P8 |
| 3.2 | P11, U tie-breaks (election) |
| 3.3 | P8, U empty and all-offline list returns null |
| 3.4 | P8, P10 |
| 3.5 | P9 |
| 3.6 | P10 |
| 3.7 | P8 |
| 3.8 | P9, U electBrain does not mutate input |
| 5.1 | P12 |
| 5.2 | P12 |
| 5.3 | P13 |
| 5.4 to 5.6 | Not core-testable (runtime); core provides `alertId` and `machineTriggerKey` (U machineTriggerKey format) |
| 7.1 | P14 |
| 7.2 | U comparator exported from core index |
| 7.3 | P15, U merge keeps card id and createdAt |
| 7.4 | P15 |
| 7.5 | P16 |
| 7.6 | P18 |
| 7.7 | P17 |
| 7.8 | P16 |
| 7.9 | P16 |
| 7.10 | P15 |
| 7.11 | P14 |
| 7.12 | P14, U queue functions do not mutate input state |
| 12.1 | U `MAX_LAG_MS === 10000` and default parameter |
| 12.2 | P20 |
| 12.3 | P20, U clamped event |
| 12.4 | P20 |
| 12.5 | P21 |
| 12.6 | U edge at exactly maxLagMs |
| 12.7 | P20 |
| 12.8 | P21, U no mutation |

All in-scope criteria are mapped. Requirement 4.10 is covered by P20 as well.

## Testing Strategy

PBT library: **fast-check** with Vitest. Properties 1 to 21 each get a single property test with at least 100 runs. Each test carries the tag line `Feature: 07-multi-betaal, Property N: <title>`. Property 13 uses 10 000 runs. Every `fc.float` bound is wrapped in `Math.fround`.

Generators:
- Fusion tests (`fuse.test.ts`, `failover.test.ts`) generate `soundId` and `deviceId` WITHOUT ":" and keep `"constructor"`, `"__proto__"` and `"toString"` in the pool.
- The `alertId` tests keep separator-heavy strings (`|`, `:`, `,`, `"`, `\` and unicode), because `alertId` hashes `JSON.stringify([ruleId, triggerKey])`, which is unambiguous.
- Detection `ts` values are integers; shuffles use `fc.shuffledSubarray` or an index permutation.
- Group generators for Property 4 build groups from a base `ts`, offsets within the span, and gaps above the window between groups. Arrival orders are of two kinds: full shuffles for at most 2 groups with total span <= `FUSE_PRUNE_MS`, and a bounded-lateness order (sort by `ts` plus a jitter in [0, `FUSE_WINDOW_MS` / 2]) for any number of groups.
- `failover.test.ts` builds rules with `RuleSchema.parse` and runs `step` and `initialEngineState` from `../rules/engine` (read-only use).

Unit tests (examples and edges):
- Window boundary: a detection exactly 4000 ms from `firstTs` joins; 4001 ms opens a new cluster.
- Late arrival with an earlier `ts` joins and emits no event.
- A device already in a matching cluster opens a new cluster.
- Tie-breaks: cluster choice, `bestDevice` and election.
- Duplicate delivery emits no second event (a duplicate never opens its own cluster).
- The two detections `soundId "x:1"`, `ts 2`, device `"d"` and `soundId "x"`, `ts 1`, device `"2:d"` are NOT duplicates (field comparison). Each opens a cluster although their id strings are equal; this documents the ":" limitation.
- The chain 0, 3000, 6000 in two arrival orders documents the order dependence for P4.
- `fuse` does not mutate its input state; `electBrain` does not mutate its input list; the queue functions do not mutate the input state.
- `electBrain` returns `null` for an empty list and for an all-offline list.
- A future `lastSeen` counts as online.
- The comparator `compareCards` is exported from `packages/core/src/index.ts`.
- Merge keeps the card id and `createdAt`, raises severity, and re-sorts.
- A known `alertId` fixture string; `machineTriggerKey` returns `${machineId}:${runStartTs}`.
- `toEngineInput`: `MAX_LAG_MS === 10000` and the default `maxLagMs` equals it; the edge at exactly `maxLagMs` is not stale and is clamped; one ms beyond returns `null`.
- `order.test.ts` example: a clamped event is processed by `step()` (alerts produced) while the unclamped one is ignored (imports `step`, `initialEngineState` from `../rules/engine`).

Runtime, SQL and screens are outside this spec (apps/web and supabase are not touched by its tasks).

Before a task is done run `npm test --workspace packages/core` and `npm run typecheck --workspace packages/core` (nothing else; no web build because no web file changes).
