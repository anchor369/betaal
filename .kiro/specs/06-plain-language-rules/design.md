# Design: 06 Plain-language rules

## Endpoint (`apps/web/api/compile-rule.ts`)
- Runtime: Vercel Node function. Uses `@google/genai` (or plain `fetch` to the Gemini REST API) with a current fast Flash model; model name in an env var `GEMINI_MODEL` so it can be swapped without code changes.
- Prompt = system instructions + the home's item list + few-shot examples + the user's text. Output constrained with a JSON schema generated from the zod `RuleSchema` (via `zod-to-json-schema`), plus an alternative `{ "clarify": "<question in user's language>" }`.
- Post-processing: `RuleSchema.safeParse`; reference check against provided ids; fill defaults (`severity` by kind: count→warning, stopped_early→critical, running_too_long→critical, cycle_done→info, sound_heard→info); generate `id` server-side.

## System prompt essentials
- "You convert a household instruction into exactly one rule for the Betaal rule engine. Use only the listed sounds and machines (match by meaning across English, Hindi, Kannada, including romanised Kannada/Hindi). Never invent items. If the instruction is ambiguous or mentions an unknown item, return a short clarifying question in the user's language."

## Few-shot examples (include in prompt)
| Text | Rule |
|---|---|
| "Cooker 3 whistle aadmele heLu" (kn, romanised) | sound_count {soundId: cooker, count: 3} |
| "ಕುಕ್ಕರ್ ಮೂರು ವಿಸಿಲ್ ಆದ ಮೇಲೆ ಹೇಳು" | sound_count {cooker, 3} |
| "pump 15 minute se zyada chale to batao" (hi, romanised) | running_too_long {pump, 15} |
| "वॉशिंग मशीन 70 मिनट से पहले रुक जाए तो बताना" | stopped_early {washer, 70} |
| "tell me when the washing machine is done" | cycle_done {washer} |
| "let me know when someone rings the doorbell" | sound_heard {doorbell} |

## Client (`apps/web/src/rules/RuleComposer.tsx`)
Text box + mic + example chips → POST → confirm card (editable fields) → save via `useRules` (spec 05).

## Eval script
`scripts/eval-rules.ts`: reads `scripts/rule-cases.json` (≥15 cases), calls the endpoint, compares kind/item/number, prints accuracy table (paste into README/write-up).
