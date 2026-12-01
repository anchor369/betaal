# Tasks: 02 Rule engine

- [ ] 1. Schema
  - [-] 1.1 Add zod to packages/core; `schema.ts` with RuleSchema (5 kinds), DetectorEventSchema, AlertSchema
  - [ ] 1.2 Unit tests for valid/invalid rules + property test 8
  - _Requirements: 1_

- [ ] 2. Engine
  - [ ] 2.1 `initialEngineState`, out-of-order guard, machine run tracking
  - [ ] 2.2 `sound_heard` + `sound_count` (sessions, reset) + property tests 2, 3
  - [ ] 2.3 `running_too_long` on events and ticks + property test 4
  - [ ] 2.4 `stopped_early` + `cycle_done` + property test 5
  - [ ] 2.5 Property tests 1, 6, 7
  - _Requirements: 2, 3_

- [ ] 3. Language
  - [ ] 3.1 `describeRule` + `alertMessage` for en/hi/kn with unit tests (every kind × language returns non-empty text, no unreplaced `{placeholders}`)
  - _Requirements: 4_

- [ ] 4. Stats & cost
  - [ ] 4.1 `dailyCounts`, `runsFromEvents`, `runtimePerDay`, `estimateCost` + tests (cost ≥ 0, linear in minutes)
  - _Requirements: 5_

- [ ] 5. Export & verify
  - [ ] 5.1 Export everything from `packages/core/src/index.ts`; all tests pass; append any PBT-found bugs to `docs/bugs-found.md`
