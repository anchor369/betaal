# Requirements: 03 Sensor app + home backend

## Introduction
Turn the spike into the real product flow: an owner creates a **home** on the dashboard, pairs an old phone by scanning a QR code, and that phone becomes a **Betaal sensor** that teaches/detects sounds and machine vibration, runs the rule engine locally, and syncs events and alerts to the home. No sign-up forms: Supabase anonymous sign-in.

## Requirement 1: Home & identity
1. WHEN the dashboard is opened for the first time THE SYSTEM SHALL sign in anonymously and create a home with a default name ("My home").
2. THE SYSTEM SHALL let a device join a home only through a valid pairing code (6 characters, expires after 10 minutes, single use).
3. Row-level security SHALL ensure a user can only read/write rows of homes they are a member of.

## Requirement 2: Pairing
1. WHEN the owner taps "Add a Betaal" THE SYSTEM SHALL show a QR code and the 6-character code, encoding `https://betaal.vercel.app/s?pair=CODE`.
2. WHEN a phone opens that link THE SYSTEM SHALL sign in anonymously, join the home, register itself as a sensor device with a name (default: "Betaal 1", editable), and open the sensor screen.
3. IF the code is invalid or expired THEN THE SYSTEM SHALL show a clear message and a "scan again" hint.

## Requirement 3: Sensor screen
1. THE SYSTEM SHALL show a large status area readable from 2 m: Betaal avatar, "Listening" / "Paused", and each watched item with its live state (sound: last heard time + today's count; machine: RUNNING/IDLE + time in state).
2. THE SYSTEM SHALL provide Teach sound and Calibrate machine flows (reusing spike logic from 01/01b), saving sounds and machines to the home.
3. THE SYSTEM SHALL hold a Screen Wake Lock while active and show a persistent banner if it is lost or if the phone is not charging (Battery Status API where available).
4. THE SYSTEM SHALL never upload raw audio; only embeddings of taught sounds (needed to share the sound with the home) and event metadata.

## Requirement 4: Detection → events → rules
1. WHEN a taught sound fires or a machine changes state THE SYSTEM SHALL create a detector event with a client-generated uuid and timestamp.
2. THE SYSTEM SHALL feed every event, and a tick every 15 s, into the rule engine (spec 02) running on the sensor, using the home's enabled rules that reference this device's sounds/machines.
3. THE SYSTEM SHALL write events and alerts to Supabase; WHILE offline THE SYSTEM SHALL queue them in IndexedDB and flush when back online without duplicates (upsert by uuid).
4. THE SYSTEM SHALL persist engine state locally so a page reload does not lose an in-progress count or run.

## Requirement 5: Heartbeat
1. THE SYSTEM SHALL update the device's `last_seen` every 30 s so the dashboard can show "online/offline".
