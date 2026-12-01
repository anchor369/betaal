# Requirements: 06 Plain-language rules

## Introduction
Users describe what Betaal should watch for in their own words, typed or spoken, in English, Hindi or Kannada ("Cooker 3 whistle aadmele heLu", "pump 15 minute se zyada chale to batao", "tell me if the washing machine stops before 70 minutes"). An LLM **compiles** the sentence into a rule in the spec 02 schema. The user always confirms before it is saved. The LLM never makes live decisions.

## Requirement 1: Compile endpoint
1. THE SYSTEM SHALL expose `POST /api/compile-rule` (Vercel function in `apps/web/api/`) accepting `{ text, lang, sounds: [{id,name}], machines: [{id,name}] }`.
2. THE SYSTEM SHALL call Gemini with a JSON response schema matching `RuleSchema` and return `{ ok: true, rule, description }` or `{ ok: false, question }` when the request is ambiguous or refers to an unknown item (e.g. "Which machine do you mean: Washing machine or Water pump?").
3. THE SYSTEM SHALL validate the model output with `RuleSchema` and SHALL verify that every referenced `soundId`/`machineId` exists in the provided lists; otherwise return `ok: false` with a question.
4. THE SYSTEM SHALL keep the API key server-side only, limit text to 300 characters, and return within 10 s or a timeout error.

## Requirement 2: Input UI
1. THE SYSTEM SHALL provide a text box and a microphone button; the mic uses `SpeechRecognition` with `lang` = `kn-IN` / `hi-IN` / `en-IN` and fills the text box with the transcript (editable before sending).
2. IF speech recognition is unavailable or fails THEN THE SYSTEM SHALL keep typing available and show a short hint.
3. THE SYSTEM SHALL show 3 example sentences in the current language as tappable chips.

## Requirement 3: Confirm before save
1. WHEN a rule compiles THE SYSTEM SHALL show a confirm card: the rule as a sentence in the user's language (`describeRule`), the key fields as editable controls (item, number, minutes), and Save / Cancel.
2. THE SYSTEM SHALL save only after Save is tapped, and SHALL re-validate with `RuleSchema` on save.
3. WHEN `ok: false` THE SYSTEM SHALL show the question and let the user answer or rephrase.

## Requirement 4: Reliability
1. THE SYSTEM SHALL include an evaluation set of at least 15 example sentences (5 per language) with expected rules, runnable as a script against the live endpoint, reporting accuracy for the write-up.
