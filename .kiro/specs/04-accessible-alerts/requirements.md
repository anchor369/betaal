# Requirements: 04 Accessible alerts

## Introduction
Betaal is built first for Deaf and hard-of-hearing people, so **every alert must work without sound**. Alerts appear on the sensor phone (where the event happened) and on any open dashboard, and as a push notification via ntfy.

## Requirement 1: Alert takeover (screen)
1. WHEN an alert is raised THE SYSTEM SHALL show a full-screen takeover: severity colour (critical = sindoor, warning = diya, info/success = jade), large icon, the alert sentence in the home's language, and a single large "Got it" button.
2. THE SYSTEM SHALL flash the takeover background (3 pulses/s) for critical alerts, unless `prefers-reduced-motion` is set, in which case it SHALL show a steady colour with a thick static border instead.
3. WHEN "Got it" is tapped THE SYSTEM SHALL dismiss the takeover on this device and mark the alert acknowledged in Supabase; other devices showing the same alert SHALL dismiss it too (realtime).

## Requirement 2: Light & vibration
1. WHERE the device supports a camera torch THE SYSTEM SHALL blink the flashlight in a pattern by severity (critical: 3 fast blinks repeated; warning: 2 blinks; info: 1 blink) until acknowledged or 30 s.
2. WHERE `navigator.vibrate` is supported THE SYSTEM SHALL vibrate with the same pattern.
3. IF torch access fails THEN THE SYSTEM SHALL continue with screen + vibration and remember that torch is unavailable.

## Requirement 3: Voice
1. THE SYSTEM SHALL speak the alert sentence using `speechSynthesis` in the chosen language (`kn-IN`, `hi-IN`, `en-IN`), falling back to English if no voice exists for that language.
2. THE SYSTEM SHALL provide a per-home "Silent mode (Deaf mode)" toggle that disables voice and keeps light + vibration + screen.

## Requirement 4: Push (ntfy)
1. WHERE the home has an `ntfy_topic` THE SYSTEM SHALL POST each alert from the sensor phone to `https://ntfy.sh/<topic>` with title "Betaal", the sentence as body, priority (critical 5, warning 4, info 3) and an emoji tag.
2. THE SYSTEM SHALL let the owner set and test the topic from settings ("Send test alert").

## Requirement 5: Repeat for critical
1. WHILE a critical alert is unacknowledged THE SYSTEM SHALL repeat light, vibration, voice and push every 60 s, at most 5 times.

## Requirement 6: Permissions UX
1. THE SYSTEM SHALL request camera (torch) permission only from an explicit "Enable flashlight alerts" button with a one-line explanation, never on page load.
