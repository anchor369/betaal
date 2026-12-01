# Bugfix spec 01b: Spike field-test fixes

## Context
Field test on 30 Nov 2026 (Nothing Phone (1), Chrome, WebGL backend):
- Inference ~85 ms/frame. Motion 60 Hz; bike idle RMS 0.0146 vs running 0.8492 → hysteresis works.
- Doorbell: TP 3, FP 2, FN 1. Cooker whistle (taught twice under the same name): TP 0, FN 6, 0 detections.
- UI shows corrupted characters ("? Learning background�", "? Sample 3/3 � Done!").

## Bug 1: Duplicate sound names share state
**Current:** Prototypes, debounce state, thresholds and metrics are keyed by `label`. Teaching "cooker whistle" twice created two prototypes that share one debounce state; on every frame one resets `consecutiveAbove` to 0, so the 2-frame confirmation never happens. Moving one threshold slider changes both.
**Expected:**
1. WHEN a sound is taught THE SYSTEM SHALL assign it a unique `id` (uuid) and key all state (debounce, threshold, cooldown, metrics, counts) by `id`.
2. WHEN the user teaches a name that already exists THE SYSTEM SHALL offer "Add samples to existing sound" (default) or "Create new sound with a different name"; adding samples recomputes that sound's prototype from all its samples.
3. THE SYSTEM SHALL migrate old localStorage entries (no `id`) by assigning ids and merging entries with identical labels.

## Bug 2: No way to remove or rename a sound
**Expected:** Each sound card SHALL have Rename and Delete (with confirm). Deleting removes its prototype, state and metrics.

## Bug 3: Double counting of multi-part sounds (e.g. "ding… dong")
**Expected:** Each sound SHALL have a `cooldownMs` (default 3000, adjustable 1000–10000 in the card). After a detection, no further detection for that sound fires until `cooldownMs` has elapsed AND similarity has dropped below threshold.

## Bug 4: Fragile default thresholds (often clamped to 0.95)
**Expected:** Default threshold = midpoint between (a) mean cosine similarity of the samples to their prototype and (b) cosine similarity of the prototype to the background mean (or 0.3 if no background yet), clamped to [0.70, 0.90].

## Bug 5: Hard to see why a sound did not fire
**Expected:** Under each sound, a debug line shows live `sim → sound`, `sim → background`, `margin`, and a reason chip: `FIRED`, `below threshold`, `blocked by background margin`, `cooldown`.

## Bug 6: Corrupted text encoding in UI
**Expected:** All source files are UTF-8; all user-visible strings render correctly (✓ … — • and emoji). No `?`/`�` artefacts anywhere in `apps/web/src`.

## Bug 7: Teach picks best sample by embedding energy
**Expected:** During the 3 s countdown, candidates store `{embedding, frameRms}` where `frameRms` is the RMS of the 15 600-sample audio frame; the sample with the highest `frameRms` is kept.

## Bug 8: Fallback linear resampler carries phase incorrectly
**Expected:** `frac` = position of the next output sample relative to the current chunk start; outputs at `frac + i*ratio` while `< chunk.length`; next `frac = frac + outLen*ratio − chunk.length`. Chunked resampling equals one-shot resampling.

## Bug 9: Background learned while target sound is present
**Expected:** The background status shows when it was learned; a hint tells the user to re-learn background in a quiet moment if a taught sound fired during background collection (detect: any sound's sim ≥ its threshold during collection → show warning).

## Unchanged behaviour (must not regress)
- Hysteresis motion detection and calibration.
- YAMNet loading (self-hosted, IndexedDB cache, WebGL→CPU fallback).
- 2-frame confirmation and background-margin rule (`shouldFire`).
- Export JSON format (may add fields, must not remove).
