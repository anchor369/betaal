# Betaal 👻

**Your home's friendly ghost listens so you don't have to.**

Betaal turns an old phone from the drawer into a home listener. Teach it any sound (the pressure-cooker whistle, the doorbell, the washing machine's beep), or switch on one it already knows (smoke alarm, baby crying, knocking). When it hears one, every phone and screen in the house flashes, vibrates in that sound's own pattern, speaks in English, Hindi or Kannada, and can push to family phones anywhere. Made first for people who are Deaf or hard of hearing, and for parents living alone.

- **Live app:** https://betaal.vercel.app
- **Demo video:** https://youtu.be/aPk6uGMd2sw
- **Kiroween 2026:** category **Resurrection** (the phone in the drawer, and the machines that can't speak), built with **Kiro**.

> In the Indian folk tale *Vikram aur Betaal*, Betaal is a ghost who rides on King Vikram's shoulder and never stops talking. Our Betaal sits on your shelf and speaks for the machines that can't.

---

## What it does

| | |
|---|---|
| **Raise a Betaal** | Open the dashboard on a laptop, scan its QR code with an old Android phone. No app to install. |
| **Teach or pick a sound** | Record a sound 3 times and name it, or switch on one of 12 ready-made sounds (smoke alarm, baby crying, glass breaking, doorbell, knock, cooker whistle, beeping, water running, phone, dog, siren, shouting). A live meter shows what the phone hears and how close it is to firing. |
| **Watch machines** | Put the phone on the washing machine or pump; it learns "running" vs "resting" from vibration and tracks runs, minutes and an estimated ₹ cost. |
| **Tell it in plain words** | "Tell me after 3 cooker whistles", "make the doorbell vibrate twice", "quiet from 10 pm to 7", "teach a new sound called Kettle on the kitchen Betaal". Typed or spoken, in English, हिन्दी or ಕನ್ನಡ. Betaal shows what it will do and waits for **Do it**. |
| **Accessible alerts** | Full-screen flash, the flashlight, a vibration rhythm per sound (SOS, heartbeat, two short…), speech, chimes, text sizes A/A+/A++, and "Got it" that clears the alert on every device. |
| **Many phones, one brain** | Several Betaals in different rooms elect one "brain" (🧠). The same whistle heard by two phones counts once; if the brain phone goes away, another takes over without double alerts. |
| **Routine Guardian** | Betaal also notices what does **not** happen: "Amma's cooker by 9 am". If it isn't heard in that window, the family's phones get a push (free ntfy app). Unanswered urgent alerts escalate the same way. |
| **It learns from mistakes** | Tap **🚩 Not the cooker** on a false alarm: that moment becomes a "wrong example" for the sound on every Betaal, and it gets a little stricter. |
| **Shared "Ask Betaal" chat** | Questions like "how many times did the doorbell ring today?" or "what did the pump cost this month?" are answered from real data (the numbers are computed by the app, never by the model). Conversations sync across every screen and Betaal. |

## Privacy and safety

- **Raw audio never leaves the phone.** Betaal stores only YAMNet *embeddings* (1024 numbers per frame, which can't be played back), labels, confidences and times.
- **The AI never makes live decisions.** Gemini only turns a sentence into a structured rule or action; Betaal validates every field against the home's real data, writes the confirmation sentence itself, and a deterministic, property-tested rule engine runs it.
- Row-level security on every table (members of a home only), owner-only home settings, single-use 10-minute pairing codes, rate-limited AI endpoint, server-only Gemini key, security headers, CSV exports that can't carry spreadsheet formulas.

## Try it (judges)

1. Open **https://betaal.vercel.app** on a laptop → **Start a new home**.
2. **Add a Betaal** → scan the QR with an Android phone (Chrome), allow the microphone, tap **Start listening**.
3. On the phone: **Sounds → Teach a sound**, record a clap or a whistle 3 times. Or on the laptop: **Manage → Sounds** and switch on a ready-made sound, then play a clip of it near the phone (each one has a "Find a test sound" link).
4. Make the sound: the laptop and phone flash, the phone speaks, the ghost flies to that room in the dollhouse.
5. Try **Ask Betaal** (bottom-right ghost): "how many claps today?", "make it vibrate SOS".

No account needed. An email can be added later in Settings to open the same home on other devices.

## How it works

```mermaid
flowchart LR
  subgraph Phone["Betaal phone (browser)"]
    M[mic 48 kHz] --> R[resample 16 kHz] --> Y[YAMNet TFJS<br/>embedding + 521 scores]
    Y --> D[match taught sounds<br/>+ ready-made classes<br/>+ wrong examples]
    V[accelerometer] --> H[vibration hysteresis]
  end
  D --> E[(events)]
  H --> E
  E --> B{home brain<br/>elected Betaal}
  B --> F[fuse same sound<br/>from many phones]
  F --> RE[rule engine<br/>deterministic]
  RE --> A[(alerts<br/>deterministic ids)]
  A --> S[every screen + Betaal:<br/>flash · vibrate · speak]
  A --> N[ntfy push<br/>family phones]
  G[Gemini<br/>sentence → rule/action] -->|validated, confirmed| RE
```

- **Detection** (`apps/web/src/sensor/useDetector.ts`): cosine similarity to a taught mean with a learned background model and debounce; ready-made sounds use YAMNet's own class scores; spec 08's negatives suppress frames closer to a wrong example than to the sound.
- **Home brain** (`apps/web/src/sensor/useHomeBrain.ts` + `packages/core/src/home/`): every Betaal broadcasts detections; the elected brain fuses them (4 s window), runs the engine and writes alerts with ids derived from rule + trigger, so a hand-over can never alert twice.
- **Rule engine** (`packages/core/src/rules/`): pure TypeScript, no clock or I/O, property-tested.
- **Backend:** Supabase (Postgres + RLS, realtime, anonymous auth + email OTP). One Vercel function (`apps/web/api/compile-rule.ts`) calls Gemini with a model fallback chain.

## Built with Kiro

Kiro was used spec-first: every feature started as `requirements.md` → `design.md` → `tasks.md` in `.kiro/specs/`, reviewed before any code, then executed one task group at a time.

| Spec | What | Built by |
|---|---|---|
| 01 feasibility spike, 01b bug fixes | YAMNet in the browser, resampler, debounce, background model (01b's UI tasks were superseded by spec 03) | Kiro |
| 02 rule engine | sound heard, sound count, cycle done, running too long, stopped early: pure and property-tested | Kiro |
| 03 sensor app, 04 accessible alerts, 05 dashboard | phone app, alert system, dashboard | Designed by myself from Kiro specs |
| 06 plain-language rules | Gemini compiler, zod validation in core, and an eval set (`scripts/rule-cases.json`) | Kiro |
| 07 multi-Betaal | fusion, brain election, deterministic alert ids, alert queue | Kiro |
| 08 feedback learning | wrong examples, threshold ramp, de-duplicated negative list | Kiro |

- **Steering** (`.kiro/steering/`): product story and principles, design system, tech stack, structure, dev environment (Windows / PowerShell rules).
- **Hook** (`.kiro/hooks/core-tests-on-save.kiro.hook`): every edit in `packages/core` runs the unit and property tests; failures are fixed in code, and bugs found by properties are logged.
- **Property-based testing:** 437 tests in `packages/core` with fast-check. [`docs/pbt-findings.md`](docs/pbt-findings.md) logs 11 bugs caught by property tests and spec reviews before they reached a phone, e.g. a rule's "once per run" flag going stale across runs, a sound named `constructor` leaking `Object.prototype` into alert text, and a resampler dropping a sample at exact chunk boundaries (48 kHz → 16 kHz).
- **Rule compiler accuracy:** **23 / 23** sentences in English, Hindi and Kannada compiled to the expected rule against the live endpoint (`npx --yes tsx scripts/eval-rules.ts`).
- **Honest split:** the pure core (`packages/core`) is Kiro's; the web app, Supabase wiring and the late bug-fix round were done by hand and use of other AI tools. Design briefs for later specs live in `docs/design/`.

## Run it yourself

Requirements: Node 18+, a free Supabase project.

```bash
npm ci
npm test --workspace packages/core      # 437 unit + property tests
```

1. **Supabase:** run `supabase/migrations/001_init.sql` … `009_chat_grants.sql` in order in the SQL editor. Enable **Authentication → Anonymous sign-ins** (and Email, for sign-in codes).
2. **Web app:** copy `apps/web/.env.example` to `apps/web/.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the publishable key; it is public by design, RLS protects the data).
3. `npm run dev -w apps/web` and open the printed URL. Phones need HTTPS for the microphone: deploy to Vercel (Root Directory `apps/web`) or use a tunnel.
4. **Plain-language rules and chat** need the serverless function: set `GEMINI_API_KEY` as a server-side environment variable on Vercel (never with a `VITE_` prefix).

```
apps/web/          React + Vite + Tailwind app (dashboard at /, Betaal phone at /s) and api/compile-rule.ts
packages/core/     pure TypeScript: detection maths, rule engine, fusion/brain, negatives (+ tests)
supabase/          SQL migrations (tables, RLS, RPCs)
.kiro/             specs, steering, hooks
docs/              design briefs, PBT findings, QA loophole audit
```

## Known limits

- Ready-made sounds rely on YAMNet's AudioSet classes; their sensitivity may need tuning per home (the live meter on the phone shows the numbers).
- A Betaal must stay open with the screen on (wake lock) and needs one tap on "Start listening" after a reload.
- The Routine Guardian decision logic is a tested stand-in in the app (`apps/web/src/lib/guardian.ts`); its spec-09 port to `packages/core` is written up in `docs/design/routine-guardian.md` but not done.

## License

[MIT](LICENSE)
