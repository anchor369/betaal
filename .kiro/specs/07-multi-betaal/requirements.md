# Requirements Document

07 Multi-Betaal

## Introduction
A home can have several Betaal sensor phones (for example Kitchen, Hall, Washer) plus dashboards. This feature makes them act as one: a sound taught on any Betaal is listened for by all, two phones hearing the same doorbell count once, one phone (the brain) runs the rule engine for the whole home, and many simultaneous alerts are shown in an orderly, acknowledgeable queue. The source brief is `docs/design/multi-betaal.md`.

Pure logic (fusion, election, alert ids, alert queue) lives in `packages/core/src/home/` and is the only part built by this spec. The runtime and screens are product requirements built separately in `apps/web`. Only labels, confidences, timestamps and device ids leave a phone; raw audio never does.

## Scope of this spec
This spec implements ONLY the pure core in `packages/core/src/home/` (`fuse.ts`, `brain.ts`, `alertId.ts`, `alertQueue.ts`, `order.ts` and the `index.ts` exports, re-exported from `packages/core/src/index.ts`), verified with vitest and fast-check property tests (fast-check 4: every `fc.float` bound is wrapped in `Math.fround(...)`).

The in-scope requirements are 1, 3, 5, 7 and 12. Requirements 2, 4, 6, 8, 9, 10 and 11 are runtime or UI work. They are kept here as the product requirements and are marked as implemented in `apps/web` by Claude, not in this spec's tasks.

Nothing in `apps/web`, `supabase/` or existing files of `packages/core/src/rules` and `detect` is touched by this spec. `apps/web/src/pages/HomePage.tsx` and `apps/web/src/dashboard/*` are superseded by `apps/web/src/dash/*`.

## Glossary
- **Betaal**: one sensor phone running the `/s` route.
- **Dashboard**: the `/` route on the owner's phone or laptop. It is not a sensor.
- **Home**: the set of Betaals and dashboards sharing one `homeId`.
- **Detection**: `{ soundId, deviceId, confidence, ts }`, one match of a taught sound on one Betaal (`ts` in UTC milliseconds).
- **Fusion**: the pure function in `home/fuse.ts` that groups Detections into clusters.
- **Cluster**: a group of Detections of one sound from different devices. Its id is `${soundId}:${firstTs}:${firstDeviceId}`.
- **Logical event**: the single sound event emitted for a Cluster.
- **FUSE_WINDOW_MS**: 4000 ms, the fusion window.
- **heardBy**: map of device id to the best confidence that device reported in a Cluster.
- **bestDevice**: the device in `heardBy` with the highest confidence (tie: smallest device id).
- **Brain**: the one Betaal that runs `step()` for all rules in the home.
- **Machine event**: an event from a machine (vibration) that belongs to the phone that calibrated it.
- **Alert id**: the value returned by `alertId(ruleId, triggerKey)`.
- **Card**: one entry in the alert queue, possibly coalescing several alerts.
- **Outbox**: the existing durable queue that inserts events into Supabase.
- **Broadcast**: Supabase Realtime Broadcast on channel `home:<homeId>`.
- **MAX_LAG_MS**: 10 000 ms, the largest lag for which a late event is still passed to the engine.
- **Order_Function**: the pure function `toEngineInput` in `home/order.ts`.

## Requirements

### Requirement 1: Shared sounds and fusion
**Status:** In scope: pure core in packages/core/src/home/ (fuse.ts).

**User Story:** As a household member, I want every Betaal to listen for every taught sound without double counting, so that "after 3 whistles" means 3 whistles even when two phones hear each one.

#### Acceptance Criteria

1. THE SYSTEM SHALL make a sound available for detection on every Betaal listed in `sounds.listen_on` (a null `listen_on` means all Betaals in the home).
2. WHEN a Detection arrives and an open Cluster of the same `soundId` exists that does not yet contain the Detection's `deviceId` and whose first Detection `ts` is within `FUSE_WINDOW_MS` (inclusive, 4000 ms) before or after the Detection's `ts`, THE Fusion SHALL add the Detection to that Cluster.
3. IF a Detection arrives from a device already contained in every otherwise matching open Cluster, THEN THE Fusion SHALL start a new Cluster for that Detection.
4. IF no open Cluster matches a Detection, THEN THE Fusion SHALL start a new Cluster.
5. WHEN the Fusion starts a new Cluster, THE Fusion SHALL emit one Logical event in the same call, without waiting for the window to elapse.
6. WHEN a Detection joins an existing Cluster, THE Fusion SHALL update `heardBy` and `bestDevice` and SHALL NOT emit a Logical event.
7. THE Fusion SHALL set `bestDevice` to the device with the highest confidence in `heardBy`, and, on equal confidence, to the smallest device id.
8. WHEN a Detection with a `ts` earlier than a Cluster's first `ts` arrives within the window, THE Fusion SHALL add it to that Cluster and SHALL NOT create a second Logical event for it.
9. WHEN several open Clusters could take a Detection, THE Fusion SHALL choose the Cluster whose first `ts` is nearest to the Detection's `ts`, then the earlier first `ts`, then the smaller Cluster id.
10. THE Fusion SHALL set each Cluster id to `${soundId}:${firstTs}:${firstDeviceId}`.
11. THE Fusion SHALL be a pure function that reads no clock and performs no I/O.
12. THE Fusion state SHALL be JSON-serialisable, and FOR ALL states, `JSON.parse(JSON.stringify(state))` SHALL be deeply equal to the state (round-trip property).
13. WHEN Clusters become older than the window relative to the newest input `ts`, THE Fusion SHALL prune them so that state size stays bounded.
14. THE caller of the Fusion SHALL remove duplicate deliveries of the same Detection by event id before calling the Fusion; THE Fusion SHALL NOT perform event-id deduplication.
15. FOR ALL sets of k distinct devices each reporting one Detection of one sound within one window, THE Fusion SHALL emit exactly 1 Logical event (property P1).
16. FOR ALL sequences of Detections from a single device, THE Fusion SHALL emit one Logical event per Detection (property P2).
17. FOR ALL Detection sequences, THE Fusion SHALL emit no more Logical events than Detections, and every Detection SHALL belong to exactly one Cluster (property P3).
18. FOR ALL Detection sets whose Clusters are separated by more than `FUSE_WINDOW_MS`, THE Fusion SHALL produce the same number of Logical events regardless of arrival order (property P4).
19. FOR ALL engine states reachable by `step()` (spec 02) and all Fusion states, `JSON.parse(JSON.stringify({ engine, fusion }))` SHALL be deeply equal to `{ engine, fusion }`, because the Brain saves both for failover (property).
20. IF an open Cluster exists whose `soundId`, first `ts` and first device id equal the Detection's `soundId`, `ts` and `deviceId`, THEN THE Fusion SHALL treat the Detection as a duplicate delivery, emit no Logical event, leave the state unchanged except `latestTs`, and keep the duplicate in the existing Cluster without counting it again. This check applies before any joining, and is a safety net, not a replacement for the caller's event-id deduplication (criterion 1.14).
21. THE Fusion SHALL keep Cluster ids in its state pairwise unique, for ids that contain no ':' (property).

### Requirement 2: Machines stay with their phone
**Status:** Implemented in apps/web by Claude (not in this spec's tasks).

**User Story:** As a household member, I want a machine tied to the phone that is on it, so that vibration events come from the right place.

#### Acceptance Criteria

1. THE SYSTEM SHALL record a machine as belonging to the Betaal that calibrated it.
2. THE SYSTEM SHALL pass Machine events to the rule engine without fusing them with events from any other device.
3. WHEN a Machine event is produced, THE SYSTEM SHALL tag it with the owning Betaal's device id.

### Requirement 3: Brain election
**Status:** In scope: pure core in packages/core/src/home/ (brain.ts).

**User Story:** As a household member, I want exactly one phone to decide for the home, so that I do not get duplicate alerts.

#### Acceptance Criteria

1. WHEN `electBrain(devices, now)` is called, THE Election SHALL return the id of the sensor with the earliest `created_at` among sensors whose `last_seen` is within 45 000 ms of `now`.
2. IF two eligible sensors have the same `created_at`, THEN THE Election SHALL return the one with the smallest id.
3. IF no sensor has `last_seen` within 45 000 ms of `now`, THEN THE Election SHALL return `null`.
4. THE Election SHALL ignore dashboards and sensors whose `last_seen` is older than 45 000 ms.
5. FOR ALL permutations of the same device list, THE Election SHALL return the same result (property).
6. FOR ALL device lists, adding an offline device or a dashboard SHALL NOT change the result (property).
7. FOR ALL non-null results, THE returned device SHALL be an online sensor in the list (property).
8. THE Election SHALL be a pure function, so that every device computes the same answer from the same list and `now`.

### Requirement 4: One engine per home
**Status:** Implemented in apps/web by Claude (not in this spec's tasks).

**Rationale:** With several phones, Broadcast delay (0.5 to 2 s), the Brain's own detections, its 15 s ticks (`ts = Date.now()`) and clock skew between phones mean remote events regularly arrive with a `ts` older than the engine's last input. `step()` ignores any input with `ts < state.lastTs`, so without the clamp in criterion 4.10 such events would be lost from counting.

**User Story:** As a household member, I want one rule engine for the whole home that survives a phone dying, so that counts and timers stay correct.

#### Acceptance Criteria

1. WHILE a Betaal is the Brain, THE Brain SHALL run `step()` for all rules of the home on Logical events and on all Machine events.
2. WHILE a Betaal is not the Brain, THE Betaal SHALL send its Detections and Machine events and SHALL NOT run `step()` for home rules.
3. WHEN the Brain's own detector produces a Detection, THE Brain SHALL pass it directly into the Fusion without a network hop.
4. THE SYSTEM SHALL carry Detections and Machine events between devices over Broadcast and over the Outbox inserts.
5. WHEN the same event id arrives over both Broadcast and the Outbox, THE Brain SHALL process it once.
6. IF a Broadcast message is missed, THEN THE Brain SHALL still receive the event from the Outbox inserts.
7. WHEN 30 s have elapsed since the last save, or after the Brain emits an alert, THE Brain SHALL save the engine state and the Fusion state to `homes.engine_state` and its device id to `homes.brain_device` through `set_home_runtime`.
8. THE SYSTEM SHALL store the Brain's runtime state in `homes.engine_state` (jsonb) and `homes.brain_device`, which migration `supabase/migrations/005_home_v2.sql` already adds, together with `events.cluster_id` and the RPC `set_home_runtime(target_home, new_engine_state, new_brain)`; THE Brain SHALL save through that RPC because sensors are not home owners and cannot update `homes` directly; THIS SPEC SHALL NOT add a new migration.
9. WHEN a Betaal becomes the Brain, THE Betaal SHALL load the saved engine state and Fusion state from `homes.engine_state`.
10. WHEN an event's `ts` is more than `MAX_LAG_MS` older than the engine's last input, THE Brain SHALL write it to the timeline only and SHALL NOT raise a live alert for it; WHEN an event is older than the engine's last input by at most `MAX_LAG_MS`, THE Brain SHALL pass it to `step()` through `toEngineInput` with its `ts` clamped to the engine's last input `ts`.
11. THE documentation SHALL state that events more than `MAX_LAG_MS` late (for example from a sensor that was offline for minutes) appear in the timeline but do not trigger live alerts.
12. THE alert payloads and events carried between devices SHALL contain only label, confidence, `ts` and device id, and SHALL NOT contain raw audio.

### Requirement 5: Deterministic alert ids
**Status:** In scope: pure core in packages/core/src/home/ (alertId.ts). Criteria 5.4 to 5.6 are applied by the runtime in apps/web; core only provides `alertId` and `machineTriggerKey`.

**User Story:** As a household member, I want one alert even if two phones briefly both act as brain, so that I am not alerted twice for the same thing.

#### Acceptance Criteria

1. WHEN `alertId(ruleId, triggerKey)` is called, THE Alert_Id_Function SHALL return a UUID-shaped string.
2. FOR ALL equal `(ruleId, triggerKey)` pairs, THE Alert_Id_Function SHALL return the same id (property).
3. FOR ALL different `(ruleId, triggerKey)` pairs, THE Alert_Id_Function SHALL return different ids, with no collision in 10 000 random cases, including strings that contain separator characters such as `:` and `|` (property).
4. THE Brain SHALL use the Cluster id as `triggerKey` for sound alerts.
5. THE Brain SHALL use the machine id combined with the run start `ts` as `triggerKey` for machine alerts.
6. WHEN two Brains produce an alert for the same `(ruleId, triggerKey)`, THE database upsert and the on-device `markSeen` SHALL collapse them into one alert.

### Requirement 6: Alert origin and who speaks
**Status:** Implemented in apps/web by Claude (not in this spec's tasks).

**User Story:** As a household member, I want the phone that heard the event to speak, so that I know where it happened and I am not talked over by several phones.

#### Acceptance Criteria

1. WHEN the Brain emits a sound alert, THE Brain SHALL set `alerts.device_id` to the Cluster's `bestDevice`.
2. WHEN the Brain emits a machine alert, THE Brain SHALL set `alerts.device_id` to the id of the phone that owns the machine.
3. WHEN an alert is delivered, THE SYSTEM SHALL flash the screen and vibrate on every device that has alerts enabled.
4. WHEN an alert is delivered, THE SYSTEM SHALL speak it only on the device whose id equals `alerts.device_id`. This is existing behaviour in `BetaalAlert.speak`.
5. WHILE several alerts are waiting to be spoken, THE SYSTEM SHALL queue speech by urgency without cutting off the alert being spoken. This is existing behaviour in `alerts/speak.ts`.

### Requirement 7: Alert queue model
**Status:** In scope: pure core in packages/core/src/home/ (alertQueue.ts).

**User Story:** As a household member, I want many simultaneous alerts shown in a predictable order without stacking duplicates, so that I can clear them quickly.

#### Acceptance Criteria

1. THE Alert_Queue SHALL order Cards by urgency (critical, then warning, then success and info equal), then oldest first, then by id, as a total order.
2. THE Alert_Queue SHALL provide the Card comparator in `packages/core/src/home/alertQueue.ts`; switching `AlertProvider` to it happens in apps/web, outside this spec.
3. WHEN an alert arrives for a rule that already has an unacknowledged Card, THE Alert_Queue SHALL update that Card's count, last time and latest sentence instead of adding a new Card.
4. THE Alert_Queue SHALL keep every underlying alert id on a coalesced Card.
5. WHEN a coalesced Card is acknowledged, THE Alert_Queue SHALL acknowledge all underlying alert ids of that Card.
6. WHEN an alert id that the queue already holds is delivered again, THE Alert_Queue SHALL leave its state unchanged.
7. THE SYSTEM SHALL speak at most one alert per rule within any 30 s period.
8. WHEN one Card is acknowledged, THE Alert_Queue SHALL remove exactly that Card.
9. WHEN "Got it to all" is chosen, THE Alert_Queue SHALL remove all Cards.
10. FOR ALL alert sequences, coalescing SHALL NOT remove or hide an unacknowledged alert of a different rule (property).
11. FOR ALL Card sets, the comparator SHALL be antisymmetric, transitive and total (property).
12. THE Alert_Queue SHALL be a pure function of its state and inputs.

### Requirement 8: Alert screens
**Status:** Implemented in apps/web by Claude (not in this spec's tasks).

**User Story:** As a deaf or hard-of-hearing user, I want clear, non-audio alert screens that show where the event happened, so that I can act on them.

#### Acceptance Criteria

1. THE alert takeover SHALL show the severity word, the item name, the sentence, the source Betaal with a "hear" pin, and "+N more" when N further Cards are waiting.
2. WHEN the user taps "+N more", THE SYSTEM SHALL list the waiting Cards, each with a "Got it" button, and a "Got it to all" button.
3. WHEN a Card has a count above 1, THE SYSTEM SHALL show text of the form "Doorbell heard x3, last 10 s ago", with the item name, count and elapsed time filled in.
4. THE SYSTEM SHALL show severity as a word and an icon, not by colour alone.
5. WHEN the user acknowledges a Card on one device, THE SYSTEM SHALL clear that Card on every device of the home.

### Requirement 9: Dashboard multi-Betaal views
**Status:** Implemented in apps/web by Claude (not in this spec's tasks).

**User Story:** As an owner, I want the dashboard to show which Betaal is involved, so that I know where things happen.

#### Acceptance Criteria

1. WHEN an unacknowledged alert exists, THE Dashboard SHALL show a banner that names the source Betaal.
2. THE Dashboard SHALL group item cards by Betaal (room), each group showing that Betaal's online or offline status.
3. WHEN a timeline entry comes from a Cluster, THE Dashboard SHALL show "heard by" followed by the names of the devices in `heardBy` (for example "heard by Kitchen, Hall").
4. THE Dashboard SHALL show all times in IST.
5. THE Dashboard views SHALL be provided by `apps/web/src/dash/*`, which supersedes `pages/HomePage.tsx` and `dashboard/*`.

### Requirement 10: Watchdog (Optional, P2)
**Status:** Optional. Implemented in apps/web by Claude (not in this spec's tasks).

**User Story:** As an owner, I want a warning when a needed Betaal stops listening, so that I do not rely on a dead sensor.

#### Acceptance Criteria

1. WHERE the watchdog is enabled, WHEN a needed sensor has `last_seen` older than 2 min, THE Brain SHALL raise a warning alert "<name> stopped listening".
2. WHERE the watchdog is enabled, a sensor SHALL count as needed IF it owns a machine or is the only sensor in the home.
3. WHERE the watchdog is enabled, WHILE no Brain is online, THE open Dashboard SHALL raise the warning alert instead.
4. WHERE the watchdog is enabled, THE SYSTEM SHALL use `deviceId:last_seen` as the `triggerKey`, so that each offline episode produces one alert id on every device.
5. WHERE the watchdog is enabled, WHEN a user acknowledges the warning on one device, THE SYSTEM SHALL clear it on every device.

### Requirement 11: Echo guard (Optional, P2)
**Status:** Optional. Implemented in apps/web by Claude (not in this spec's tasks).

**User Story:** As a household member, I want a phone not to hear its own voice as a sound, so that speech does not create false events.

#### Acceptance Criteria

1. WHERE the echo guard is enabled, WHILE a device is speaking an alert, THE device's detector SHALL ignore matches.
2. WHERE the echo guard is enabled, WHEN a device stops speaking, THE device's detector SHALL keep ignoring matches for 1.5 s.

### Requirement 12: Late events and engine input ordering
**Status:** In scope: pure core in packages/core/src/home/ (order.ts).

**User Story:** As a household member, I want events that arrive slightly late from other phones to still count in my rules, so that "after 3 whistles" is not missed because of network delay or clock skew.

#### Acceptance Criteria

1. THE SYSTEM SHALL define `MAX_LAG_MS` as 10 000 ms and a pure function `toEngineInput(event, engineLastTs, maxLagMs = MAX_LAG_MS)` for events of the form `{ ts: number, ... }`.
2. IF `event.ts < engineLastTs - maxLagMs`, THEN THE Order_Function SHALL return `null` (stale: timeline only, no live alert).
3. WHEN `event.ts >= engineLastTs - maxLagMs`, THE Order_Function SHALL return a copy of the event with `ts = max(event.ts, engineLastTs)`.
4. WHEN `event.ts >= engineLastTs` (an in-order event), THE Order_Function SHALL return the event's fields with `ts` unchanged.
5. THE Order_Function SHALL NOT mutate its input, and SHALL leave every field other than `ts` unchanged.
6. WHEN `event.ts` equals `engineLastTs - maxLagMs` exactly, THE Order_Function SHALL treat the event as not stale and return it with `ts = engineLastTs` (edge case, unit test).
7. FOR ALL events, `engineLastTs` and `maxLagMs`, THE result SHALL be `null` or have `ts >= engineLastTs`, and SHALL be `null` if and only if `event.ts < engineLastTs - maxLagMs` (property).
8. THE Order_Function SHALL be pure: no clock, no I/O.

## Out of scope
- Server-side fusion (Edge Functions).
- Per-phone sensitivity offsets for shared sounds (one threshold per sound).
