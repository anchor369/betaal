# Tasks: 06 Plain-language rules

- [ ] 1. Endpoint
  - [ ] 1.1 `apps/web/api/compile-rule.ts` with Gemini structured output, input limits, timeout
  - [ ] 1.2 Validation: RuleSchema + reference check + defaults; unit tests with a mocked LLM (valid, invalid JSON, unknown item, clarify path)
  - _Requirements: 1_
- [ ] 2. Composer UI
  - [ ] 2.1 Text box + example chips per language
  - [ ] 2.2 Mic via SpeechRecognition (kn-IN / hi-IN / en-IN) with fallback hint
  - [ ] 2.3 Confirm card with editable fields; save only on confirm; clarify-question flow
  - _Requirements: 2, 3_
- [ ] 3. Evaluation
  - [ ] 3.1 `scripts/rule-cases.json` (≥15 cases: 5 en, 5 hi, 5 kn incl. romanised) + `scripts/eval-rules.ts`; record accuracy in README
  - _Requirements: 4_
- [ ] 4. Deploy + test on phone: speak a Kannada rule, confirm, trigger it with the real cooker
