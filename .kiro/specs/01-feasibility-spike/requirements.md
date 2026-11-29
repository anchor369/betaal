# Requirements: Feasibility Spike (Day 1 go/no-go)

## Introduction
Before building Betaal, prove that a browser on an old Android phone (Nothing Phone (1), Chrome) can reliably (a) recognise a taught household sound and (b) tell when a machine is running from vibration. This spike is throwaway-quality UI but production-quality detection math (which moves into `packages/core`). Its output is a go/no-go decision and measured numbers for the write-up.

## Requirement 1: Microphone capture
**User story:** As a builder, I want live audio frames from the phone mic so that I can compute features on-device.

#### Acceptance criteria
1. WHEN the user taps "Start listening" THE SYSTEM SHALL request microphone permission and start capturing audio at the device sample rate.
2. WHILE listening THE SYSTEM SHALL show a live level meter and the current top-3 YAMNet classes with scores, updated at least twice per second.
3. IF microphone permission is denied THEN THE SYSTEM SHALL show a clear message explaining how to enable it.
4. THE SYSTEM SHALL NOT upload, store or log raw audio samples.

## Requirement 2: Teach a sound (few-shot)
**User story:** As a user, I want to record a sound 3 times and give it a name so that Betaal recognises it later.

#### Acceptance criteria
1. WHEN the user taps "Teach" and enters a name THE SYSTEM SHALL record 3 samples of up to 3 seconds each.
2. WHEN 3 samples are recorded THE SYSTEM SHALL compute one embedding per sample and store the mean embedding (prototype) plus a similarity threshold in localStorage.
3. THE SYSTEM SHALL set the default threshold to the minimum pairwise cosine similarity among the 3 samples minus 0.05, clamped to [0.5, 0.95].
4. THE SYSTEM SHALL allow at least 5 taught sounds.

## Requirement 3: Recognise taught sounds
**User story:** As a user, I want Betaal to tell me when it hears a taught sound so that I can trust alerts.

#### Acceptance criteria
1. WHILE listening THE SYSTEM SHALL compare each new embedding with every prototype using cosine similarity.
2. WHEN similarity ≥ threshold for 2 consecutive frames THE SYSTEM SHALL emit one `sound_detected` event `{label, confidence, ts}`.
3. AFTER emitting an event for a label THE SYSTEM SHALL NOT emit another event for the same label until similarity has stayed below threshold for at least 1 second (debounce), so one cooker whistle counts once.
4. THE SYSTEM SHALL display a running count per label.

## Requirement 4: Vibration running/idle detection
**User story:** As a user, I want Betaal to know whether a machine is running from its vibration.

#### Acceptance criteria
1. WHEN the user taps "Start motion" THE SYSTEM SHALL subscribe to `devicemotion` and report the measured event rate (Hz).
2. THE SYSTEM SHALL compute RMS of acceleration magnitude (gravity removed) over a 2-second sliding window.
3. WHEN the user taps "Calibrate idle" and then "Calibrate running" THE SYSTEM SHALL record 10 seconds of each and set `onThreshold` and `offThreshold` between the two levels (hysteresis).
4. THE SYSTEM SHALL switch to RUNNING only after RMS > onThreshold for 3 s, and to IDLE only after RMS < offThreshold for 5 s.
5. THE SYSTEM SHALL display state, RMS and time in current state.

## Requirement 5: Keep alive
1. WHILE listening THE SYSTEM SHALL hold a Screen Wake Lock and show a visible warning if the lock is released.

## Requirement 6: Measurement log (for go/no-go)
1. THE SYSTEM SHALL let the user mark each real occurrence ("I heard a whistle" button) so true positives, false positives and misses can be counted.
2. THE SYSTEM SHALL export a JSON summary: per-label TP/FP/FN, motion Hz, average inference time per frame.

## Go / No-go criteria (decide by end of Day 1)
- **GO (full Betaal 2.0):** cooker whistle recall ≥ 90% with ≤ 1 false positive per 10 minutes in a normal kitchen; inference ≤ 300 ms/frame.
- **PARTIAL (reduce scope):** sound works only for loud/tonal sounds (whistle, doorbell, beeps) → keep those, use vibration for washer/mixer/pump.
- **NO-GO:** sound unusable → vibration-only Betaal (still Resurrection, still the same app shell).
