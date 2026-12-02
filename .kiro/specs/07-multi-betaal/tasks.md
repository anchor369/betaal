# Implementation Plan: 07 Multi-Betaal

## Overview

This plan builds the pure core of Multi-Betaal in `packages/core/src/home/`: fusion of duplicate detections, brain election, deterministic alert ids, the alert queue and late-event admission. Each module gets unit tests and fast-check property tests, and the module group is re-exported from `packages/core/src/index.ts`. Runtime and UI work is not part of this plan.

## Notes

- Pure core only. No changes to `apps/web` or `supabase/`. Runtime and UI (requirements 2, 4, 6, 8, 9, 10, 11) are done by Claude outside this spec.
- Run one task at a time.
- Wrap every `fc.float` bound in `Math.fround(...)`. Fusion tests (`fuse.test.ts`, `failover.test.ts`) generate `soundId` and `deviceId` without ":" but keep "constructor", "__proto__" and "toString" in the id pool. The `alertId` tests keep separator-heavy strings.
- Read ids from maps with `Object.prototype.hasOwnProperty.call` and write them with spread computed keys.
- When a property test finds a real bug: fix the code, keep the counterexample as a unit test, and append an entry to `docs/pbt-findings.md` dated 2026-12-03 with "How found: fast-check". Never edit existing entries.
- Each task ends with `npm test --workspace packages/core` and `npm run typecheck --workspace packages/core` for its files. The last task runs both for the whole package.

## Tasks

- [x] 1. Fusion (`packages/core/src/home/fuse.ts`)
  - [x] 1.1 Create `packages/core/src/home/fuse.ts` with `Detection`, `Cluster`, `FusionState`, `LogicalEvent`, `FUSE_WINDOW_MS`, `FUSE_PRUNE_MS`, `initialFusionState` and `fuse` (duplicate check by fields in step 1b, nearest-cluster join, immediate event for a new cluster, pruning).
  - [x] 1.2 Write unit tests in `packages/core/src/home/fuse.test.ts` for the window boundary (4000 joins, 4001 opens), late arrival, device already in cluster, tie-breaks (cluster choice, `bestDevice`), duplicate delivery emitting no second event, the ":" example not being a duplicate, the 0/3000/6000 chain order dependence, and input not mutated.
  - [x] 1.3 Add property tests in `packages/core/src/home/fuse.test.ts` for Properties 1 to 5 (one event per multi-device sound, single device never merged, events never exceed detections with duplicates and unique ids, separated groups independent of arrival order, bestDevice and heardBy).
  - [x] 1.4 Add property tests in `packages/core/src/home/fuse.test.ts` for Properties 6 and 7 (state JSON round-trip and purity, pruning bound).
  - _Requirements: 1.2 to 1.18, 1.20, 1.21_
- [x] 2. Brain election (`packages/core/src/home/brain.ts`)
  - [x] 2.1 Create `packages/core/src/home/brain.ts` with `BrainCandidate`, `BRAIN_ONLINE_MS` and `electBrain`.
  - [x] 2.2 Write unit tests in `packages/core/src/home/brain.test.ts` for tie-break by smallest id, empty and all-offline list returning null, future `lastSeen` counting as online, dashboards ignored, and input not mutated.
  - [x] 2.3 Add property tests in `packages/core/src/home/brain.test.ts` for Properties 8 to 11 (online sensor or null, order independence, offline devices and dashboards never change the result, no online sensor precedes the winner).
  - _Requirements: 3.1 to 3.8_
- [x] 3. Deterministic alert ids (`packages/core/src/home/alertId.ts`)
  - [x] 3.1 Create `packages/core/src/home/alertId.ts` with `alertId` (128-bit hash of `JSON.stringify([ruleId, triggerKey])`, UUID shape with version 8 and variant 10xx) and `machineTriggerKey`.
  - [x] 3.2 Write unit tests in `packages/core/src/home/alertId.test.ts` for a known fixture string, the UUID regex and the `machineTriggerKey` format.
  - [x] 3.3 Add property tests in `packages/core/src/home/alertId.test.ts` for Properties 12 and 13 (deterministic and UUID-shaped, no collisions over 10 000 cases with separator-heavy strings).
  - _Requirements: 5.1 to 5.3_
- [x] 4. Alert queue (`packages/core/src/home/alertQueue.ts`)
  - [x] 4.1 Create `packages/core/src/home/alertQueue.ts` with `urgencyRank`, `compareCards`, `initialAlertQueue`, `enqueueAlert` (idempotence, coalescing, speech throttle), `acknowledgeCard`, `acknowledgeAll`, `topCard` and `moreCount`.
  - [x] 4.2 Write unit tests in `packages/core/src/home/alertQueue.test.ts` for a merge keeping card id and createdAt while raising severity and re-sorting, `speak: false` never speaking, acknowledging an unknown id being a no-op, `moreCount`, and input state not mutated.
  - [x] 4.3 Add property tests in `packages/core/src/home/alertQueue.test.ts` for Properties 14 to 18 (total order, no lost alerts, exact acknowledge, speech gap, idempotent enqueue).
  - _Requirements: 7.1, 7.3 to 7.12_
- [x] 5. Late-event admission (`packages/core/src/home/order.ts`)
  - [x] 5.1 Create `packages/core/src/home/order.ts` with `MAX_LAG_MS = 10_000` and `toEngineInput`.
  - [x] 5.2 Write unit tests in `packages/core/src/home/order.test.ts` for `MAX_LAG_MS === 10000` and the default parameter, the edge at exactly `maxLagMs` (clamped, not stale), one ms beyond (null), and a clamped event being processed by `step()` while the unclamped one is ignored.
  - [x] 5.3 Add property tests in `packages/core/src/home/order.test.ts` for Properties 20 and 21 (admission rule, pure copy).
  - _Requirements: 4.10, 12.1 to 12.8_
- [x] 6. Failover state
  - [x] 6.1 Write `packages/core/src/home/failover.test.ts` with Property 19 (JSON round-trip of `{ engine, fusion }` for engine states reachable by `step()` over rules built with `RuleSchema.parse`, and the same results after restore).
  - _Requirements: 1.12, 1.19_
- [ ] 7. Export and verify
  - [ ] 7.1 Create `packages/core/src/home/index.ts` with explicit named exports (types too), append `export * from './home/index'` to `packages/core/src/index.ts` (change nothing else there), and add a small test in `packages/core/src/home/index.test.ts` that `compareCards`, `fuse`, `electBrain`, `alertId`, `enqueueAlert` and `toEngineInput` are exported from the package index.
  - [ ] 7.2 Run `npm test --workspace packages/core` and `npm run typecheck --workspace packages/core`, fix failures, and make sure every real bug found by a property is logged in `docs/pbt-findings.md`.
  - _Requirements: 7.2_

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "3.1", "4.1", "5.1"] },
    { "id": 1, "tasks": ["1.2", "2.2", "3.2", "4.2", "5.2"] },
    { "id": 2, "tasks": ["1.3", "2.3", "3.3", "4.3", "5.3"] },
    { "id": 3, "tasks": ["1.4", "6.1"] },
    { "id": 4, "tasks": ["7.1"] },
    { "id": 5, "tasks": ["7.2"] }
  ]
}
```
