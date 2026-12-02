# Design brief: many Betaals in one home (input for spec 07)

Status: agreed with Akshat on 2026-12-02. Kiro turns this into `.kiro/specs/07-multi-betaal/` (requirements, design, tasks) and builds it.

## Decisions already made

1. **Sounds are shared.** A sound taught on any Betaal is listened for by every Betaal in the home. When two phones hear the same doorbell, it counts **once** (no double whistle counts).
2. **Machines stay with their phone.** Vibration needs the phone on the machine, so a machine belongs to the phone that calibrated it.
3. **The Betaal that heard it speaks.** Every device flashes and vibrates; only the device recorded as the alert's `device_id` speaks it (already implemented on 2026-12-02 via `BetaalAlert.speak`).
4. **Speech is queued by urgency**, never cut off by the next alert (implemented 2026-12-02 in `alerts/speak.ts`).

## The problem in one picture

```
Kitchen Betaal ──hears whistle t=0.0s (conf 0.91)──┐
Hall Betaal    ──hears whistle t=0.4s (conf 0.62)──┼──► must be ONE whistle for "after 3 whistles"
Balcony Betaal ──(too far, hears nothing)          ┘
Washer Betaal  ──machine IDLE at t=2.0s ─────────────► cycle_done alert
→ two alerts within 2 s, three screens, one voice each
```

## Architecture

### 1. Fusion: detections → logical events (pure, `packages/core/src/home/fuse.ts`)
- Input: `Detection { soundId, deviceId, confidence, ts }`.
- Detections of the same sound from **different** devices within `FUSE_WINDOW_MS = 4000` of a cluster's first detection join that cluster.
- A second detection from a device **already in** the open cluster starts a new cluster (it is a new whistle; per-device debounce already removed echoes).
- A new cluster emits a logical event **immediately** (no waiting for the window: latency matters). Later joins only update `heardBy` (device → best confidence) and `bestDevice`.
- Late arrival: a detection with `ts` earlier than the cluster start but within the window joins it; it never creates a second event.
- Cluster id is deterministic: `${soundId}:${firstTs}:${firstDeviceId}`.
- Properties to test with fast-check:
  - P1: k distinct devices each detecting once within one window → exactly 1 logical event.
  - P2: detections from a single device are never merged (n detections → n events when spaced beyond the debounce).
  - P3: never more logical events than detections; every detection belongs to exactly one cluster.
  - P4: clusters further apart than the window are counted independently of arrival order.

### 2. Home brain: one engine per home (pure election in `packages/core/src/home/brain.ts`, runtime in `apps/web/src/sensor/useHomeBrain.ts`)
- Every sensor detects; **one** sensor (the brain) runs `step()` for **all** rules on fused sound events + all machine events.
- `electBrain(devices, now)`: among sensors with `last_seen` within 45 s, the one with the earliest `created_at` (tie-break: smallest id). Every device computes the same answer from the same list. Properties: only online sensors are chosen; result is independent of list order; adding an offline device never changes the result.
- Transport: Supabase Realtime **Broadcast** on channel `home:<homeId>` for low latency (detections and alerts, about 100 ms), plus the existing durable outbox inserts. The brain consumes both and de-duplicates by event id, so nothing is lost if a broadcast is missed.
- The brain's own detections go straight into fusion (no network hop).
- Failover: the brain saves engine + fusion state to `homes.engine_state jsonb` (and `homes.brain_device`) every 30 s and after every alert (migration `005_home_brain.sql`). A new brain loads it.
- Split brain safety: alert ids are deterministic (`alertId(ruleId, triggerKey)` → UUID-shaped hash; triggerKey = cluster id for sounds, run start for machines). Two brains for a moment produce the **same** alert id → DB upsert and on-device `markSeen` collapse them. Property: same inputs → same id; different (ruleId, key) → different ids (no collisions in 10k random cases).
- `alerts.device_id` = the hearing device: `bestDevice` of the cluster for sound alerts, the machine's phone for machine alerts. That device speaks.
- Late events: the engine drops inputs older than its last input. Accept that a sensor that was offline for minutes logs its events to the timeline but they do not trigger live alerts. Document it.

### 3. Many alerts at once: what happens on screen (pure model in `packages/core/src/home/alertQueue.ts`)
- Order: urgency (critical > warning > success = info), then oldest first (implemented in `AlertProvider` on 2026-12-02; move the comparator to core and test it).
- **Coalesce:** the same rule firing again while its last alert is still unacknowledged updates that card instead of stacking a new one: "Doorbell heard ×3 · last 10 s ago". Spoken at most once per 30 s per rule.
- Takeover shows: severity word, item, sentence, 📍 which Betaal heard it, "+N more". Tapping "+N more" opens a list of waiting alerts with "Got it" each and **"Got it to all"**.
- Dashboard: unacknowledged banner shows the source Betaal; item cards grouped by Betaal (room) with that Betaal's online status; timeline entries show "heard by Kitchen, Hall".
- Properties: coalescing never loses an unacknowledged alert of a different rule; queue order is a total order; acknowledging removes exactly that alert (or all, for "Got it to all").

### 4. Watchdog (P2, if time)
- If a sensor that is needed (it owns a machine, or it is the only sensor) has `last_seen` older than 2 min, the brain (or, if there is no online brain, any open dashboard) raises a **warning**: "Kitchen Betaal stopped listening". Deterministic id per offline episode (`deviceId:last_seen`) so every device shows the same alert and one "Got it" clears it.

### 5. Echo guard (P2, if time)
- While this device is speaking, and 1.5 s after, its detector ignores matches, so a phone does not count its own voice (or the next phone's voice) as a sound.

## Out of scope
- Server-side fusion (Edge Functions): adds latency and needs the internet; the brain works on the home Wi-Fi with Supabase only for sync.
- Per-phone sensitivity offsets for shared sounds (one threshold per sound for now).

## Demo script this enables (for the video)
Two phones (Kitchen, Hall) + laptop. Cooker whistles 3 times: both phones hear each whistle, the count stays 3, the **Kitchen** phone speaks "Cooker whistle heard 3 times. Turn off the stove.", the Hall phone and the laptop flash silently. Meanwhile the washer finishes: second alert queues behind ("+1 more"), "Got it to all" on the laptop clears all three screens.
