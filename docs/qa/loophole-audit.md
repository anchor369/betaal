# Betaal loophole audit (3 Dec 2026)

How big multi-device apps (chat, photo, smart-home) break in real homes, applied to Betaal.
Sources of the checklist: offline-first sync failure modes (idempotent replays, lie-fi, app
killed mid-sync, auth expiring while offline), Supabase anonymous-user conversion pitfalls,
and field studies of sound recognition for Deaf and hard-of-hearing users (false alarms,
missed sounds, notification overload, the need to train personal sounds).

Status: **Fixed** in this build · **Handled** already · **Spec 07** (home brain, Kiro core +
Claude wiring) · **Limit** (known, documented). "Test" says how it was or can be checked.

## 1. Identity, devices and logins

| # | Scenario | Status | What happens now | Test |
|---|---|---|---|---|
| 1.1 | A Betaal phone opens the dashboard and signs in with the owner's email | **Fixed** (006) | The owner's heartbeat adopts the Betaal: the phone stays the same Betaal and is also the dashboard | SQL: owner heartbeat adopts (t6 test) |
| 1.2 | A Betaal re-pairs (signed out, site data cleared, removed by mistake) | **Fixed** (006) | The phone sends the Betaal id it remembers; the server reuses it: same name, history, no "Betaal 3" | SQL: reuse same device, one sensor only, name kept |
| 1.3 | Re-pair with a remembered id from another home | **Fixed** | Ignored; a new Betaal is made in the code's home | SQL: foreign prev ignored |
| 1.4 | A stranger calls heartbeat for someone's Betaal | **Handled** | Refused | SQL: stranger blocked |
| 1.5 | A Betaal phone opens the dashboard without signing in | **Fixed** | Opens its own home (read, manage sounds/rules); owner-only parts say so | Browser: banner + disabled settings |
| 1.6 | Owner-only action from a non-owner (home name, tariff, quiet hours, add Betaal) | **Fixed** | Hidden or disabled with the reason; a blocked update now raises "Only the home owner…" instead of failing silently | `updateHome` checks returned rows |
| 1.7 | Signing out on a phone that is also a Betaal | **Fixed** | Warning first; re-pair brings back the same Betaal (1.2) | Settings shows the warning |
| 1.8 | "Back to Betaal" from the dashboard on a Betaal phone | **Fixed** | Banner on every dashboard page | Browser T4 |
| 1.9 | New device shows "New home" | **Handled** (v2) | Email sign-in opens the same home | Manual, works |
| 1.10 | Email code types (8 digits, change vs sign-in template, older code) | **Fixed** (v2.1) | 6–10 digits, tries both types, resend with cooldown, shows Supabase's reason | Mock OTP test |

## 2. Several Betaals at once

| # | Scenario | Status | What happens now |
|---|---|---|---|
| 2.1 | Two phones hear the same whistle | Screens: **Handled** (fused within 4 s, "Kitchen + Living room"). Counting: **Spec 07** (one brain counts) |
| 2.2 | Two phones fire the same rule | Screens: **Handled** (one card, "Got it" clears both). Real fix: **Spec 07** deterministic alert ids |
| 2.3 | The phone running the rules dies mid-count | **Spec 07** (brain failover with saved engine state) |
| 2.4 | Event arrives late (network 0.5–2 s, clock skew) | **Spec 07** `toEngineInput` (≤10 s late: counted; later: timeline only) |
| 2.5 | Two tabs of Betaal on one phone | **Fixed**: one tab holds a lock; the other says "open in another tab" with "Use this tab instead" (Browser T5) |
| 2.6 | A phone's clock is minutes wrong | **Fixed**: heartbeat measures server − phone offset; stored times use server time; Settings shows the correction |

## 3. Network and offline

| # | Scenario | Status |
|---|---|---|
| 3.1 | Wi-Fi drops while listening | **Handled**: events and alerts queue in the outbox and upload later ("N waiting to sync") |
| 3.2 | The same event uploaded twice (retry, reconnect) | **Handled**: outbox upserts by id, duplicates ignored |
| 3.3 | Realtime socket silently dead ("lie-fi") | **Handled**: 20–60 s polling fallback, reload when the tab comes back, "Live/Connecting" shown |
| 3.4 | App killed mid-sync | **Handled**: outbox is durable and resumes on next open |
| 3.5 | Wrong-alert report sent while the Betaal is offline | **Handled**: Betaal checks the last 24 h of reports on start and every 30 s |
| 3.6 | Dashboard left open past midnight | **Fixed**: "today" reloads at the day change |

## 4. Microphone, sensors, power

| # | Scenario | Status |
|---|---|---|
| 4.1 | A phone call or another app takes the microphone | **Fixed**: the Betaal notices (track ended), says so and restarts listening by itself every 5 s while visible |
| 4.2 | Screen turns off / wake lock lost | **Handled**: banner "screen may sleep", re-acquired when visible |
| 4.3 | Phone not charging | **Handled**: banner |
| 4.4 | Mic permission denied | **Handled**: clear message |
| 4.5 | Phone speaks its own alert and hears itself | **Spec 07 P2** echo guard (ignore matches while speaking + 1.5 s) |
| 4.6 | Machine's phone removed | **Fixed**: Manage shows "No Betaal on it now: set it up again" |
| 4.7 | Very noisy room, similar sounds | **Handled**: background margin, sensitivity slider, "Wrong?" negatives, "Add a sample" |

## 5. Alerts

| # | Scenario | Status |
|---|---|---|
| 5.1 | Same alert repeats (whistle every 30 s) | **Handled**: merged card ×N, speech at most once per 30 s per rule |
| 5.2 | Many alerts at once | **Handled**: urgency order, "N more", "Got it to all" |
| 5.3 | "Got it" on one screen | **Handled**: cleared on every screen |
| 5.4 | Torch stays on | **Fixed** (v2): one torch controller, off on "Got it" |
| 5.5 | Night time | **Handled**: quiet hours (only urgent alerts make sound; screens still flash) |
| 5.6 | Alert for a deleted sound/rule | **Handled**: generic text, ⚠ in Manage |
| 5.7 | Nobody acknowledges an urgent alert | Idea: escalate to ntfy/another person after N minutes (see ideas) |

## 6. Security and abuse

| # | Scenario | Status |
|---|---|---|
| 6.1 | Someone floods the Gemini endpoint | **Fixed**: 20 requests/min per IP per instance, friendly "slow down" message |
| 6.2 | Prompt injection in chat or sound names | **Handled**: message fenced, ids validated in core, numbers computed locally |
| 6.3 | Secret keys in the browser | **Handled**: only the Supabase publishable key is public; Gemini key server-only |
| 6.4 | Guessing a pairing code | **Handled**: 6 characters, single use, expires in 10 min, owner-only to create |
| 6.5 | Raw audio leaving the phone | **Handled**: never; only embeddings and labels |

## 7. Everyday UX

| # | Scenario | Status |
|---|---|---|
| 7.1 | Tap gives no feedback | **Handled** (v2): pressed state, toasts, sheets, undo |
| 7.2 | Scanning the QR | **Fixed**: in-app "Scan QR" (Chrome on Android); otherwise camera app / Google Lens / type code |
| 7.3 | Chat from any page | **Fixed**: floating "Ask Betaal" bubble |
| 7.4 | History over many days | **Fixed**: date range (presets, per-day rows, CSV) |
| 7.5 | One phone used for two homes (sign in elsewhere) | **Fixed**: chat history is kept per home |
| 7.6 | White OS scrollbar on the date strip | **Fixed**: on-theme thin scrollbar |
| 7.7 | Old people / small text | **Handled**: A / A+ / A++ |

## How to re-run the checks

- Core: `npm test --workspace packages/core` and `npm run typecheck --workspace packages/core`.
- Web: `npm run build --workspace=apps/web`.
- SQL: apply 001–006 on a local Postgres with `auth.uid()` stubbed and run the reclaim script (owner adopt, re-pair reuse, foreign id ignored, stranger blocked).
- Browser (Playwright against a fake Supabase): chat bubble on desktop and phone, date range, Back to Betaal banner, two-tab lock, QR sheet, email code (wrong code shows reason; right code works through the fallback type).
- Real phones (manual): sign in on a Betaal phone and keep listening; sign out and re-pair (same Betaal comes back); phone call while listening (Betaal resumes); in-app QR scan on Android Chrome.
