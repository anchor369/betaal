# Requirements: 05 Dashboard

## Introduction
The dashboard (`/`) runs on the owner's phone or laptop. It shows every Betaal sensor in the home, what each is watching, what happened today, alerts, rules and settings. It must be understandable at a glance by a non-technical family member.

## Requirement 1: Home overview
1. THE SYSTEM SHALL show one card per watched item (sound or machine) with: name, live state chip (word + icon + colour, never colour alone), last event time, today's count (sounds) or today's runtime and number of runs (machines).
2. THE SYSTEM SHALL show each sensor device with online/offline status (offline if `last_seen` > 90 s ago) and a warning on items whose device is offline.
3. THE SYSTEM SHALL update live via Supabase realtime without page reload.

## Requirement 2: Timeline
1. THE SYSTEM SHALL show a timeline of today's events and alerts (newest first, grouped by hour), filterable by item.

## Requirement 3: Alerts list
1. THE SYSTEM SHALL list recent alerts with severity, sentence, time and acknowledged state; unacknowledged alerts can be acknowledged from the list.

## Requirement 4: Rules
1. THE SYSTEM SHALL list rules as human sentences (`describeRule`) with enable/disable toggles and delete.
2. THE SYSTEM SHALL provide a structured "Add rule" form (pick kind, item, numbers) — the fallback for spec 06's plain-language input.

## Requirement 5: Cost & usage (estimates)
1. WHERE a machine has `rated_watts` THE SYSTEM SHALL show today's and this month's estimated energy (kWh) and cost (₹) using the home tariff, clearly labelled "estimate".
2. THE SYSTEM SHALL let the owner edit rated watts per machine (with common presets: washing machine 500 W, mixer 750 W, water pump 750 W, wet grinder 150 W) and the home tariff (default ₹7/kWh).

## Requirement 6: Settings & pairing
1. THE SYSTEM SHALL provide: home name, language (English / हिन्दी / ಕನ್ನಡ) for all UI and alert text, Silent (Deaf) mode, ntfy topic, tariff, and "Add a Betaal" (pairing QR from spec 03).

## Requirement 7: First-run experience
1. WHEN a home has no sensors THE SYSTEM SHALL show a 3-step empty state: "1. Find an old phone · 2. Scan this QR with it · 3. Put it near your machine", with the QR visible.
