import { z } from "zod"

// ── Severity ──────────────────────────────────────────────────────────────────
export const SeveritySchema = z.enum(["info", "warning", "critical"])
export type Severity = z.infer<typeof SeveritySchema>

// ── Rule base fields (shared by all rule kinds) ───────────────────────────────
const RuleBaseSchema = z.object({
  id:       z.string().min(1),
  name:     z.string().min(1),
  enabled:  z.boolean(),
  severity: SeveritySchema,
})

// ── Rule kinds ────────────────────────────────────────────────────────────────
export const SoundHeardRuleSchema = RuleBaseSchema.extend({
  kind:    z.literal("sound_heard"),
  soundId: z.string().min(1),
})

export const SoundCountRuleSchema = RuleBaseSchema.extend({
  kind:               z.literal("sound_count"),
  soundId:            z.string().min(1),
  count:              z.number().int().min(1).max(20),
  resetAfterMinutes:  z.number().positive().default(20),
})

export const RunningTooLongRuleSchema = RuleBaseSchema.extend({
  kind:       z.literal("running_too_long"),
  machineId:  z.string().min(1),
  maxMinutes: z.number().int().min(1).max(600),
})

export const StoppedEarlyRuleSchema = RuleBaseSchema.extend({
  kind:              z.literal("stopped_early"),
  machineId:         z.string().min(1),
  expectedMinutes:   z.number().int().min(1).max(600),
  tolerancePercent:  z.number().min(0).max(100).default(15),
})

export const CycleDoneRuleSchema = RuleBaseSchema.extend({
  kind:           z.literal("cycle_done"),
  machineId:      z.string().min(1),
  minRunMinutes:  z.number().positive().default(2),
})

// ── Discriminated union ───────────────────────────────────────────────────────
export const RuleSchema = z.discriminatedUnion("kind", [
  SoundHeardRuleSchema,
  SoundCountRuleSchema,
  RunningTooLongRuleSchema,
  StoppedEarlyRuleSchema,
  CycleDoneRuleSchema,
])

export type Rule = z.infer<typeof RuleSchema>
export type RuleKind = Rule["kind"]

// Convenience: each kind's inferred type
export type SoundHeardRule     = z.infer<typeof SoundHeardRuleSchema>
export type SoundCountRule     = z.infer<typeof SoundCountRuleSchema>
export type RunningTooLongRule = z.infer<typeof RunningTooLongRuleSchema>
export type StoppedEarlyRule   = z.infer<typeof StoppedEarlyRuleSchema>
export type CycleDoneRule      = z.infer<typeof CycleDoneRuleSchema>

// ── DetectorEvent ─────────────────────────────────────────────────────────────
export const SoundEventSchema = z.object({
  kind:       z.literal("sound"),
  soundId:    z.string().min(1),
  confidence: z.number().min(0).max(1),
  ts:         z.number().int().positive(),
  deviceId:   z.string().min(1),
})

export const MachineStateEventSchema = z.object({
  kind:      z.literal("machine_state"),
  machineId: z.string().min(1),
  state:     z.enum(["RUNNING", "IDLE"]),
  ts:        z.number().int().positive(),
  deviceId:  z.string().min(1),
})

export const TickEventSchema = z.object({
  kind: z.literal("tick"),
  ts:   z.number().int().positive(),
})

export const DetectorEventSchema = z.discriminatedUnion("kind", [
  SoundEventSchema,
  MachineStateEventSchema,
  TickEventSchema,
])

export type SoundEvent        = z.infer<typeof SoundEventSchema>
export type MachineStateEvent = z.infer<typeof MachineStateEventSchema>
export type TickEvent         = z.infer<typeof TickEventSchema>
export type DetectorEvent     = z.infer<typeof DetectorEventSchema>

// ── Alert ─────────────────────────────────────────────────────────────────────
export const AlertSchema = z.object({
  ruleId:   z.string().min(1),
  kind:     z.enum(["sound_heard", "sound_count", "running_too_long", "stopped_early", "cycle_done"]),
  severity: SeveritySchema,
  ts:       z.number().int().positive(),
  data:     z.record(z.string(), z.unknown()),
})

export type Alert = z.infer<typeof AlertSchema>
