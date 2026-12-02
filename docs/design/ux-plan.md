# Betaal UX plan v2: the Haunted Dollhouse (Dec 3 rebuild)

Decided with Akshat (2026-12-03, 00:10 IST): visual direction **C · Haunted Dollhouse** (mockups: the "Betaal: two UI directions" canvas, Round 2). Must-haves: sounds shared across Betaals, manage everything from the dashboard, dated history, money tally, wrong-alert feedback, Tell Betaal chat with memory, plus the extras recommended below. Multi-Betaal behaviour: `multi-betaal.md`.

## 1. Look and motion

- **Night house under a moon.** Navy night `#12133A`, moonlight text `#F4F1DE`, lit windows `#FFC857`, alert coral `#FF5D73`, ghost mint glow `#8FE8C8`, muted `#B9B7E0` (all ≥ 4.5:1 on the night colour where used for text).
- **Type:** Anek (Latin, Devanagari, Kannada families share one voice), 16 px minimum body, 14 px minimum labels, big numbers in Anek's wide cut.
- **The house is the home screen.** Each Betaal is a **room** (its name is the room name). A room window glows when something there is active (a machine running, a sound in the last 5 min) and flashes coral during an alert.
- **The ghost moves.** It floats gently; on every event it **flies to that room's window** (CSS transform transition, 600 ms), peeks out, then drifts back. On an alert it stays in the room and its mouth opens. `prefers-reduced-motion` turns movement into a fade.
- **Every icon has a text label. One main action per screen. Tap targets ≥ 48 px** (64 px on the Betaal phone).

## 2. Interaction rules (everywhere)

1. Pressed state within 100 ms; buttons that wait show a spinner inside and keep their size.
2. Every save or action ends in a **toast** at the bottom ("Saved ✓", "Couldn't save. Retry"), announced to screen readers.
3. **Nothing opens off-screen.** Settings and editors are sheets/dialogs over the content, with focus moved in and returned on close.
4. **Undo** (5 s toast) for deleting rules, sounds, machines. Removing a Betaal phone keeps a confirm.
5. Optimistic updates with rollback.
6. 10 ms haptic tick on phones for primary actions.
7. Every screen has designed empty, loading, offline and error states.
8. **Text size button** (A / A+ / A++) in Settings for older eyes; remembered per device.

## 3. Pages

### Dashboard (any device; bottom tabs on phones, left rail on desktop)
| Page | What it shows |
|---|---|
| **Home** | Status sentence ("Cooker is on whistle 2 of 3"); unacknowledged alerts; the **dollhouse** (one clickable room per Betaal); the latest 3 events. Tapping a room opens its **device page**. |
| **History** | A date strip / calendar; for the chosen day: a **summary** (whistles 6, doorbell 3, washing machine 1 run · 68 min · ₹4.10) and the **timeline** grouped by hour with room filter; alerts show who acknowledged and when. Days with alerts carry a dot in the calendar. |
| **Manage** | Tabs: **Sounds** (shared; which Betaal taught it, listening on all/some Betaals, sensitivity slider, rename, add more samples, delete with undo, 7-day count), **Machines** (rename, power rating, which Betaal, recalibrate), **Rules** (sentences with switches, edit, delete), **Betaals** (cards → device page). |
| **Device page** | Room name, online/last seen, charging, listening speed, what it hears, its alert settings (section 4), Test this device, rename, remove. |
| **Money** | This month's estimated electricity cost per machine, a 30-day bar chart, today vs. average, tariff (₹/kWh) editable; all marked "estimate". |
| **Tell Betaal** | Chat with memory: make rules **and** ask questions ("how many times did the doorbell ring yesterday?", "how much did the washer cost this week?"). Option buttons for follow-ups; mic in en/hi/kn. |
| **Settings** | Account (email sign-in), Alerts for every device (section 4), Home (name, tariff, language), text size, quiet hours, phone notifications. |

### Betaal phone (minimal)
- **Listening** (default): its room as a lit window with the ghost, one status word, a strip of what it hears. Three big buttons: Teach a sound · Add a machine · Settings.
- **Teach / Add a machine**: full-screen steps with progress dots.
- **Settings sheet**: this phone's alert choices, language, text size, test, diagnostics, unpair.
- **Alert**: the dollhouse with the room flashing, the sentence, Got it, "N more waiting".

## 4. Alert settings per device (editable from any device)
Per device: **Speak** (never / alerts it heard / all), **Alarm sound** (chime or siren by urgency), **Vibrate**, **Flashlight** (phones with a torch), **Volume** (normal / loud). Screen flash is always on. Home-wide: **quiet hours** (only Urgent makes sound), **snooze a sound** for 30 min (e.g. guests ringing the bell), phone notifications (ntfy). Stored in `devices.alert_prefs`, applied live; "Test this device" reports what actually happened.

## 5. Sounds shared across Betaals
Teach once on any phone; every Betaal listens (option to limit a sound to some Betaals). Two phones hearing the same sound within 4 s count once; the closer one speaks. Machines stay with their phone. Engine + fusion run on one "home brain" phone (spec 07).

## 6. Wrong-alert feedback (Betaal learns)
- Every alert and every "heard" event has **"Wrong?"**. Choosing it asks one question: *"Not the cooker"* (false alarm) or *"It missed one"* (missed).
- **False alarm:** the Betaal that fired keeps the embedding of that detection for a few minutes; on feedback it uploads it as a **negative example** for that sound (an embedding, never audio). All Betaals then refuse matches closer to a negative than to the sound (core: `matchWithNegatives`, property-tested). The sound's threshold also rises one small step (bounded). Toast: "Thanks, Betaal will be pickier about the Cooker whistle."
- **Missed:** suggests "Hears more" sensitivity or "Add more samples".
- Feedback is listed per sound in Manage ("2 false alarms fixed this week").

## 7. Tell Betaal chat (Gemini, with memory)
- Last 3 turns go with each message. Follow-up questions come with **option buttons** that finish the rule without another AI call.
- Questions about history: Gemini only turns the question into a **query** (item, measure, date range); the app computes the answer from the real data and Gemini never invents numbers.
- "Start over" clears the conversation.

## 8. Accounts
Dashboard devices sign in with a **6-digit email code**; the first dashboard upgrades its anonymous account in place, so nothing is lost. A new device shows "Sign in to see your home" with "Start a new home" as the second choice. Betaal phones never need email (QR pairing). Supabase setup: enable Email OTP, put `{{ .Token }}` in the Magic Link and Change Email templates, and connect an SMTP sender (Resend) because the built-in sender allows only a few emails per hour.

## 9. Recommended extras (in order)
1. **Watchdog alert:** "Kitchen Betaal stopped listening" when a needed Betaal goes quiet for 2 min (safety for Deaf users).
2. **Installable app (PWA):** home-screen icon, full screen, splash with the ghost.
3. **Snooze a sound** for 30 min.
4. **Text size** control.
5. **Weekly summary** card on Home ("This week: 21 whistles, 4 washes, ≈ ₹38").
6. **Export history** as CSV.

## 10. Build order
1. Foundation: tokens, fonts, primitives (Button, Toast, Sheet, Tabs), app shell + routes, flashlight controller fix, text size, PWA manifest.
2. Dollhouse Home with animations; Betaal listening + alert screens.
3. Migration 005 (alert prefs, shared sounds, feedback, negatives, brain state) + Manage pages + device pages + per-device alert settings.
4. History + Money.
5. Email sign-in.
6. Tell Betaal chat (rules + questions) + wrong-alert feedback.
7. Spec 07 (Kiro core) integration: brain, fusion, broadcast; negatives (spec 08 core).
8. Watchdog, snooze, weekly summary, export.
