# Requirements: 02 Rule engine

## Introduction
The rule engine turns detector events (taught sound heard, machine RUNNING/IDLE) into alerts. It is the heart of Betaal's promise that **the AI never makes live decisions**: rules are structured data, the engine is a pure, deterministic, property-tested function in `packages/core/rules`. The LLM (spec 06) only produces rules in this format.

## Glossary
- **Sound**: a taught sound with a stable `soundId`.
- **Machine**: a vibration-calibrated device with a stable `machineId`.
- **Run**: the period from a machine's IDLE→RUNNING transition to its next RUNNING→IDLE transition.
- **Session** (count rules): a burst of sound events; ends after `resetAfterMinutes` without that sound.

## Requirement 1: Rule schema
1. THE SYSTEM SHALL define rules as a zod discriminated union on `kind`, shared by client, API and tests.
2. Every rule SHALL have: `id`, `name`, `enabled`, `severity` (`info|warning|critical`), `kind`, and kind-specific fields:
   - `sound_heard` {soundId} — e.g. doorbell → alert every time.
   - `sound_count` {soundId, count (1–20), resetAfterMinutes (default 20)} — e.g. "after 3 cooker whistles".
   - `running_too_long` {machineId, maxMinutes (1–600)} — e.g. "pump runs > 15 min".
   - `stopped_early` {machineId, expectedMinutes (1–600), tolerancePercent (default 15)} — e.g. "washer stops before 70 min".
   - `cycle_done` {machineId, minRunMinutes (default 2)} — e.g. "tell me when the washer finishes".
3. IF a rule fails schema validation THEN THE SYSTEM SHALL reject it with a field-level error message.

## Requirement 2: Pure engine
1. THE SYSTEM SHALL expose `step(state, input, rules) -> { state, alerts }` where `input` is a detector event or a `tick {ts}`; no I/O, no clock reads, no randomness.
2. THE SYSTEM SHALL expose `initialEngineState()` and SHALL make state JSON-serialisable (so it can be persisted and restored).
3. WHEN an input's timestamp is older than the last processed timestamp THE SYSTEM SHALL ignore it (no alerts, no state change).
4. WHEN a rule is disabled or removed THE SYSTEM SHALL never emit alerts for it.

## Requirement 3: Rule semantics
1. `sound_heard`: WHEN a sound event for soundId arrives THE SYSTEM SHALL emit one alert.
2. `sound_count`: THE SYSTEM SHALL count sound events in the current session; WHEN the count reaches `count` THE SYSTEM SHALL emit one alert and reset the count to 0; WHEN no event for that sound arrives for `resetAfterMinutes` THE SYSTEM SHALL reset the count (on the next event or tick).
3. `running_too_long`: WHILE a machine run is active and its duration first exceeds `maxMinutes` THE SYSTEM SHALL emit exactly one alert for that run (checked on events and ticks).
4. `stopped_early`: WHEN a run ends with duration < `expectedMinutes × (1 − tolerancePercent/100)` THE SYSTEM SHALL emit one alert including the actual duration.
5. `cycle_done`: WHEN a run ends with duration ≥ `minRunMinutes` THE SYSTEM SHALL emit one alert including the duration.
6. Each alert SHALL contain `{ruleId, kind, severity, ts, data}` where `data` holds the relevant numbers (count, durationMinutes, expectedMinutes).

## Requirement 4: Human-readable rules
1. THE SYSTEM SHALL provide `describeRule(rule, names, lang)` returning one sentence in `en`, `hi` or `kn` (e.g. "Alert me after 3 cooker whistles").
2. THE SYSTEM SHALL provide `alertMessage(alert, rule, names, lang)` returning the spoken/shown alert sentence (e.g. "Cooker whistled 3 times. Turn off the stove.").

## Requirement 5: Usage stats (for dashboard & cost)
1. THE SYSTEM SHALL provide pure helpers over an event list: per-sound counts per day, per-machine run list (start, end, minutes), total runtime per day.
2. THE SYSTEM SHALL provide `estimateCost(runtimeMinutes, ratedWatts, tariffPerKwh)` returning rupees (labelled estimate in UI).
