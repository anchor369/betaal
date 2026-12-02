# Tasks: 04 Accessible alerts

- [x] 1. Pure logic
  - [x] 1.1 `patterns.ts` + `nextRepeat` with property tests (max repeats, stops after ack)
  - _Requirements: 2, 5_

- [x] 2. Output channels
  - [x] 2.1 `speak.ts` (voice selection kn-IN/hi-IN/en-IN, fallback) + Silent mode toggle
  - [x] 2.2 `torch.ts` + "Enable flashlight alerts" button + capability flag
  - [x] 2.3 Vibration patterns
  - [x] 2.4 `ntfy.ts` + settings field + "Send test alert"
  - _Requirements: 2, 3, 4, 6_

- [x] 3. Takeover & provider
  - [x] 3.1 `AlertTakeover` UI (severity colours, big icon, Got it), reduced-motion handling
  - [x] 3.2 `AlertProvider`: raise from local engine, realtime subscribe, acknowledge sync, dedup, repeat scheduler
  - _Requirements: 1, 5_

- [x] 4. Verify on phone
  - [x] 4.1 Rule "after 3 cooker whistles" → takeover + torch + vibration + voice + ntfy push on main phone; ack on one device dismisses the other
