---
inclusion: always
---

# Product: Betaal 👻

## One line
Betaal turns an old phone from the drawer into a ghost you can teach: it learns any sound or vibration in a home (cooker whistle, doorbell, washing machine, pump, mixer) and you tell it — in Kannada, Hindi or English — what to watch for.

## Story (use this framing everywhere: UI copy, README, video)
In the Indian folk tale *Vikram aur Betaal*, Betaal is a ghost who rides on King Vikram's shoulder and never stops talking. Our Betaal rides on your machines and speaks for them. We resurrect two dead things at once: the phone in the drawer, and the "dumb" machines that can't tell you anything.

Hackathon: Kiroween 2026, category **Resurrection**, bonus **Best Student Project**.

## Who it is for (in priority order)
1. **Deaf and hard-of-hearing people** who cannot hear the cooker whistle, doorbell or washing-machine beep. Alerts must work without sound: screen flash, phone flashlight blink, vibration.
2. **Indian households** juggling non-smart machines: pressure cooker, washing machine, overhead-tank water pump, mixer.
3. **Small shops/workshops** (scale story only — do not build features specifically for them).

## Core loop (everything must serve this)
1. **Raise** — scan a QR code on the dashboard with the old phone. No app install.
2. **Teach** — record a sound or vibration 3 times; name it ("cooker whistle").
3. **Instruct** — write or speak a rule: "Tell me after 3 cooker whistles", "Warn me if the pump runs more than 15 minutes", "Alert me if the washing machine stops before 70 minutes".
4. **Watch & Speak** — Betaal detects events, the rule engine decides, alerts fire (flash + vibrate + spoken + push).

## Product principles
- **The AI never makes live decisions.** The LLM only *compiles* a sentence into a structured rule. A deterministic, tested rule engine runs it.
- **Privacy by design.** Raw audio never leaves the sensor phone. Only event labels, confidences and timestamps are sent.
- **Honest numbers.** Anything estimated (₹ cost, energy) is labelled "estimate".
- **Accessible first.** Every alert has a non-audio form. Big text, high contrast, no information conveyed by colour alone.
- **One reliable feature beats three flaky ones.** If detection is unreliable, cut scope, do not add features.

## Out of scope (do not build)
WhatsApp bot, native Android app, MIMII dataset library, multi-user accounts, payments, factory/OEE features.
