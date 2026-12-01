---
inclusion: always
---

# Tech stack & engineering rules

## Stack (do not swap without updating this file)
- **Frontend:** React 18 + TypeScript + Vite, built as a PWA. Two routes in one app:
  - `/sensor` — runs on the old phone (Nothing Phone (1), Android Chrome). Mic + motion sensing, on-device inference, local rule engine.
  - `/` dashboard — runs on the owner's phone or laptop. Live status, rules, history.
- **Styling:** Tailwind CSS. Design tokens live in `design.md` steering.
- **On-device audio ML:** TensorFlow.js + YAMNet (embeddings). Taught sounds = few-shot prototypes (mean embedding of 3 samples); classify by cosine similarity with a per-sound threshold. Fallback if YAMNet is too slow: spectral template matching on Web Audio FFT.
- **Vibration:** `DeviceMotionEvent` (Chrome caps it ~60 Hz). Compute windowed RMS; running/idle state machine with hysteresis.
- **Backend (no credit card needed):**
  - **Supabase** (free tier): Postgres + Realtime for events, devices, rules, alerts.
  - **Vercel** (free tier): hosting + `/api/*` serverless functions. The only server-side code is the rule compiler (holds the LLM API key).
- **LLM:** Gemini API (free tier) with JSON-schema structured output, used ONLY in `/api/compile-rule`.
- **Push alerts:** ntfy.sh (HTTP POST, works from the browser, free Android app) + in-page alerts. 
- **Voice:** Web Speech API — `SpeechRecognition` (`kn-IN`, `hi-IN`, `en-IN`) and `speechSynthesis`. Always offer typing as a fallback.
- **Validation:** zod schemas shared by client, API and tests.
- **Tests:** Vitest + **fast-check** for property-based tests.

## Hard rules
- Raw audio buffers must never be uploaded or logged. Only `{label, confidence, ts, deviceId}`.
- The rule engine is a **pure function**: `step(state, event, now) -> {state, alerts[]}`. No I/O inside. This is what property tests target.
- Every rule produced by the LLM must pass the zod `RuleSchema` before it is saved. Invalid → ask the user to rephrase; never "fix" silently.
- Keep the screen awake on the sensor phone with the Wake Lock API; show a clear warning if it is released.
- All times are stored in UTC milliseconds; displayed in IST.
- No secrets in the client bundle. API keys only in Vercel env vars.

## Code conventions
- Strict TypeScript, no `any`. Named exports. Small pure modules in `packages/core`.
- Every core module has unit tests AND at least one property test.
- Commit messages: `feat|fix|test|docs|chore(scope): message`.

## Dev environment (Windows)
- OS: Windows 11. Default shell: Windows PowerShell 5.1.
- NEVER use `&&` to chain commands. Use `;` or run commands one per step.
- Project root is `D:\betaal`. Use `--workspace` flags instead of `cd` chains.
- Scaffolding tools (create-vite etc.) are interactive: pass non-interactive flags where they exist, and otherwise stop and tell me which prompt to answer.