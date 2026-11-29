# Tasks: Feasibility Spike

- [x] 1. Scaffold monorepo
  - [x] 1.1 Create `apps/web` (Vite + React + TS + Tailwind) and `packages/core` (TS library) with npm workspaces
  - [x] 1.2 Add Vitest + fast-check to `packages/core`; one passing sample test
  - [x] 1.3 Add MIT LICENSE, README stub, `.gitignore` (must NOT ignore `.kiro/`); push to public GitHub repo
  - _Requirements: setup_

- [ ] 2. Pure detection math in `packages/core/detect`
  - [-] 2.1 `cosine.ts` + unit tests + property test 1
  - [~] 2.2 `prototypes.ts` (mean embedding, threshold rule) + property test 2
  - [~] 2.3 `debounce.ts` state machine + property test 3
  - [~] 2.4 `rms.ts` + property test 5
  - [~] 2.5 `hysteresis.ts` + property test 4
  - _Requirements: 2.3, 3.2, 3.3, 4.2, 4.4_

- [ ] 3. Audio pipeline on `/spike`
  - [~] 3.1 getUserMedia with processing disabled; level meter
  - [~] 3.2 Resample to 16 kHz mono, frame 0.975 s with 0.5 s hop
  - [~] 3.3 Load YAMNet in tfjs (WebGL), show load progress, cache model
  - [~] 3.4 Show top-3 classes + inference time per frame
  - _Requirements: 1.1–1.4_

- [ ] 4. Teach + recognise
  - [~] 4.1 Teach flow: name → record 3 samples → prototype → localStorage
  - [~] 4.2 Live matching with debounce; per-label counters
  - _Requirements: 2, 3_

- [ ] 5. Motion pipeline
  - [~] 5.1 devicemotion subscription; show measured Hz
  - [~] 5.2 Calibrate idle/running; live state, RMS, time-in-state
  - _Requirements: 4_

- [ ] 6. Wake lock + measurement log
  - [~] 6.1 Screen Wake Lock with release warning
  - [~] 6.2 "I heard it" button; TP/FP/FN counters; JSON export
  - _Requirements: 5, 6_

- [ ] 7. Deploy & field test
  - [~] 7.1 Deploy to Vercel (HTTPS required for mic/motion)
  - [~] 7.2 Test on Nothing Phone (1): cooker whistle (≥10 whistles), mixer (vibration), washing machine (vibration), doorbell/beep (sound)
  - [~] 7.3 Record results in `docs/feasibility.md` and decide GO / PARTIAL / NO-GO
