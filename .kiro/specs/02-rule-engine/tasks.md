# Tasks: 02 Rule engine

- [x] 1. Schema
  - [x] 1.1 Add zod to packages/core; `schema.ts` with RuleSchema (5 kinds), DetectorEventSchema, AlertSchema
  - [x] 1.2 Unit tests for valid/invalid rules + property test 8
  - _Requirements: 1_

- [x] 2. Engine
  - [x] 2.1 `initialEngineState`, out-of-order guard, machine run tracking
  - [x] 2.2 `sound_heard` + `sound_count` (sessions, reset) + property tests 2, 3
  - [x] 2.3 `running_too_long` on events and ticks + property test 4
  - [x] 2.4 `stopped_early` + `cycle_done` + property test 5
  - [x] 2.5 Property tests 1, 6, 7
  - _Requirements: 2, 3_

- [x] 3. Language
  - [x] 3.1 `describeRule` + `alertMessage` for en/hi/kn with unit tests (every kind × language returns non-empty text, no unreplaced `{placeholders}`)
  - _Requirements: 4_

- [x] 4. Stats & cost
  - [x] 4.1 `dailyCounts`, `runsFromEvents`, `runtimePerDay`, `estimateCost` + tests (cost ≥ 0, linear in minutes)
  - _Requirements: 5_

- [ ] 5. Export & verify
  - [ ] 5.1 Export everything from `packages/core/src/index.ts`; all tests pass; append any PBT-found bugs to `docs/bugs-found.md`
