# Implementation Plan: 06 Plain-language rules

## Decisions (2026-12-02)

- The endpoint is self-contained. `apps/web/api/compile-rule.ts` imports nothing from `@betaal/core` or `packages/`, because core ships raw `.ts` with extension-less ESM imports that can break inside Vercel serverless functions. It checks input, calls the Gemini REST API with `fetch` (no SDK), and returns the model's JSON.
- All validation lives in core: `finalizeCompiled` in `packages/core/src/rules/compile.ts` runs on the client and in the eval script. The model output is untrusted. This replaces the server-side post-processing in design.md and keeps requirement 1.3 (zod parse and reference check).
- The composer saves with `saveRule` from `apps/web/src/lib/data.ts`. There is no `useRules` hook.
- Composer strings (en/hi/kn) live in `apps/web/src/rules/composerText.ts`, not in `apps/web/src/i18n/*`.

## Tasks

- [x] 1. Endpoint and validation
  - [x] 1.1 `apps/web/api/compile-rule.ts`: self-contained Vercel function (no imports from `@betaal/core` or `packages/`) that validates input, calls Gemini REST with `fetch`, times out after 10 s, and returns the model's JSON
  - [x] 1.2 `packages/core/src/rules/compile.ts`: `finalizeCompiled(candidate, items, newId)` with zod parse, reference check and default severity by kind; export it from `rules/index.ts`
  - [x] 1.3 Tests for `finalizeCompiled`: unit tests (valid, invalid, unknown item, clarify, hostile input) and fast-check properties (a) no id outside the lists, (b) every ok result passes `RuleSchema.parse`, (c) arbitrary JSON never throws
  - _Requirements: 1_
- [x] 2. Composer UI
  - [x] 2.1 `composerText.ts` (en/hi/kn) and `RuleComposer.tsx` with a text box and 3 example chips, rendered at the top of `RulesSection.tsx`
  - [x] 2.2 Mic via SpeechRecognition (kn-IN / hi-IN / en-IN from the app language) with a typing fallback hint
  - [x] 2.3 POST to `/api/compile-rule`, run `finalizeCompiled` on the client, show a confirm card with editable item, number and minutes, save only on tap via `saveRule`, and show the clarify question when `ok` is false
  - _Requirements: 2, 3_
- [x] 3. Evaluation
  - [x] 3.1 `scripts/rule-cases.json` with at least 15 cases (5 en, 5 hi, 5 kn including romanised) using the items Cooker whistle, Doorbell, Washing machine and Water pump
  - [x] 3.2 `scripts/eval-rules.ts`: calls the base URL from argv (default https://betaal.vercel.app), runs `finalizeCompiled`, and prints an accuracy table
  - _Requirements: 4_
- [x] 4. Deploy + test on phone: speak a Kannada rule, confirm, trigger it with the real cooker; run the eval against the live endpoint and record the accuracy in the README

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.2", "3.1"] },
    { "id": 1, "tasks": ["1.1", "1.3"] },
    { "id": 2, "tasks": ["2.1", "3.2"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["2.3"] },
    { "id": 5, "tasks": ["4"] }
  ]
}
```
