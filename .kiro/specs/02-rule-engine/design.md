# Design: 02 Rule engine

## Location
`packages/core/src/rules/`
```
schema.ts      // zod: RuleSchema, DetectorEventSchema, AlertSchema
engine.ts      // initialEngineState, step
describe.ts    // describeRule, alertMessage (en/hi/kn templates)
stats.ts       // dailyCounts, runsFromEvents, runtimePerDay, estimateCost
*.test.ts      // unit + fast-check property tests
```
Add `zod` as a dependency of packages/core.

## Types
```ts
type DetectorEvent =
  | { type: 'sound'; soundId: string; ts: number; confidence: number }
  | { type: 'machine'; machineId: string; state: 'RUNNING' | 'IDLE'; ts: number }
type EngineInput = DetectorEvent | { type: 'tick'; ts: number }

interface EngineState {
  lastTs: number | null
  soundSessions: Record<string /*ruleId*/, { count: number; lastEventTs: number | null }>
  runs: Record<string /*machineId*/, { startTs: number | null }>
  firedThisRun: Record<string /*ruleId*/, boolean>   // running_too_long once-per-run
}

interface Alert { ruleId: string; kind: Rule['kind']; severity: Severity; ts: number;
  data: { count?: number; durationMinutes?: number; expectedMinutes?: number } }
```

## Algorithm notes
- Out-of-order guard first: `if (state.lastTs !== null && input.ts < state.lastTs) return { state, alerts: [] }`.
- Machine RUNNING when already running → ignored (no new run). IDLE when not running → ignored.
- On RUNNING: set `runs[m].startTs = ts`, clear `firedThisRun` for that machine's rules.
- On IDLE: compute duration, evaluate `stopped_early` and `cycle_done`, then clear run.
- On every input (incl. tick): evaluate `running_too_long` for active runs; expire `sound_count` sessions.
- Durations in minutes = (end − start) / 60000, rounded to 1 decimal in alert data.

## Language templates (describe.ts)
Plain string templates with `{name}`, `{n}`, `{min}` placeholders for `en`, `hi`, `kn`. Example:
- en: "Alert me after {n} {name} sounds" / alert: "{name}: {n} times. Turn off the stove." (stove phrasing only for sounds named like cooker/whistle; otherwise generic "{name} heard {n} times.")
- hi: "{n} बार {name} होने पर बताओ" / "{name} {n} बार हो गया।"
- kn: "{n} ಸಲ {name} ಆದ ಮೇಲೆ ಹೇಳು" / "{name} {n} ಸಲ ಆಯಿತು."
Keep wording simple; native-speaker review later.

## Property tests (fast-check)
1. **Determinism:** same inputs → identical outputs (deep equal), state JSON round-trip doesn't change future outputs.
2. **Count correctness:** for any sequence of N sound events within one session, number of `sound_count` alerts = floor(N / count).
3. **Session reset:** if every gap between events > resetAfterMinutes, a rule with count ≥ 2 never fires.
4. **Once per run:** `running_too_long` fires at most once per run, for any tick pattern.
5. **Exclusivity:** for a run with duration d, `stopped_early` fires iff d < expected×(1−tol); `cycle_done` fires iff d ≥ minRun.
6. **Disabled rules are silent:** any input sequence → zero alerts for disabled rules.
7. **Out-of-order safety:** inserting stale events anywhere never changes the alert list.
8. **Schema round-trip:** any generated valid rule survives `RuleSchema.parse(JSON.parse(JSON.stringify(rule)))`.
