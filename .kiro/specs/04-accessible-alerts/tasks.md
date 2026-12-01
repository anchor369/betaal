# Tasks: 04 Accessible alerts

- [ ] 1. Pure logic
  - [ ] 1.1 `patterns.ts` + `nextRepeat` with property tests (max repeats, stops after ack)
  - _Requirements: 2, 5_

- [ ] 2. Output channels
  - [ ] 2.1 `speak.ts` (voice selection kn-IN/hi-IN/en-IN, fallback) + Silent mode toggle
  - [ ] 2.2 `torch.ts` + "Enable flashlight alerts" button + capability flag
  - [ ] 2.3 Vibration patterns
  - [ ] 2.4 `ntfy.ts` + settings field + "Send test alert"
  - _Requirements: 2, 3, 4, 6_

- [ ] 3. Takeover & provider
  - [ ] 3.1 `AlertTakeover` UI (severity colours, big icon, Got it), reduced-motion handling
  - [ ] 3.2 `AlertProvider`: raise from local engine, realtime subscribe, acknowledge sync, dedup, repeat scheduler
  - _Requirements: 1, 5_

- [ ] 4. Verify on phone
  - [ ] 4.1 Rule "after 3 cooker whistles" → takeover + torch + vibration + voice + ntfy push on main phone; ack on one device dismisses the other
