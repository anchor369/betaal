import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import { RuleSchema, type Alert } from "./schema"
import { describeRule, alertMessage, type Lang } from "./describe"

// ── Helpers ───────────────────────────────────────────────────────────────────

const EN = "en" as Lang
const HI = "hi" as Lang
const KN = "kn" as Lang
const LANGS: Lang[] = [EN, HI, KN]

function baseRule() {
  return { id: "r1", name: "Test rule", enabled: true, severity: "info" as const }
}

function soundHeardRule() {
  return RuleSchema.parse({ ...baseRule(), kind: "sound_heard", soundId: "s1" })
}

function soundCountRule(count = 3) {
  return RuleSchema.parse({ ...baseRule(), kind: "sound_count", soundId: "s1", count })
}

function runningTooLongRule(maxMinutes = 15) {
  return RuleSchema.parse({ ...baseRule(), kind: "running_too_long", machineId: "m1", maxMinutes })
}

function stoppedEarlyRule(expectedMinutes = 70) {
  return RuleSchema.parse({ ...baseRule(), kind: "stopped_early", machineId: "m1", expectedMinutes })
}

function cycleDoneRule() {
  return RuleSchema.parse({ ...baseRule(), kind: "cycle_done", machineId: "m1" })
}

function makeAlert(rule: ReturnType<typeof RuleSchema.parse>, data: Record<string, unknown> = {}): Alert {
  return { ruleId: rule.id, kind: rule.kind, severity: rule.severity, ts: 1_000_000, data }
}

// ── describeRule: all kinds × all languages ───────────────────────────────────

describe("describeRule – sound_heard", () => {
  const rule = soundHeardRule()
  const names = { s1: "doorbell" }
  for (const lang of LANGS) {
    it(`${lang}: non-empty, no placeholders`, () => {
      const text = describeRule(rule, names, lang)
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/[{}]/)
    })
    it(`${lang}: contains resolved name`, () => {
      const text = describeRule(rule, names, lang)
      expect(text).toContain("doorbell")
    })
  }
})

describe("describeRule – sound_count", () => {
  const rule = soundCountRule(5)
  const names = { s1: "whistle" }
  for (const lang of LANGS) {
    it(`${lang}: non-empty, no placeholders`, () => {
      const text = describeRule(rule, names, lang)
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/[{}]/)
    })
  }
  it("en: contains the count number", () => {
    const text = describeRule(rule, names, EN)
    expect(text).toContain("5")
  })
  it("hi: contains the count number", () => {
    const text = describeRule(rule, names, HI)
    expect(text).toContain("5")
  })
  it("kn: contains the count number", () => {
    const text = describeRule(rule, names, KN)
    expect(text).toContain("5")
  })
})

describe("describeRule – running_too_long", () => {
  const rule = runningTooLongRule(20)
  const names = { m1: "pump" }
  for (const lang of LANGS) {
    it(`${lang}: non-empty, no placeholders`, () => {
      const text = describeRule(rule, names, lang)
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/[{}]/)
    })
    it(`${lang}: contains resolved name`, () => {
      const text = describeRule(rule, names, lang)
      expect(text).toContain("pump")
    })
  }
})

describe("describeRule – stopped_early", () => {
  const rule = stoppedEarlyRule(60)
  const names = { m1: "washer" }
  for (const lang of LANGS) {
    it(`${lang}: non-empty, no placeholders`, () => {
      const text = describeRule(rule, names, lang)
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/[{}]/)
    })
    it(`${lang}: contains expected minutes`, () => {
      const text = describeRule(rule, names, lang)
      expect(text).toContain("60")
    })
  }
})

describe("describeRule – cycle_done", () => {
  const rule = cycleDoneRule()
  const names = { m1: "mixer" }
  for (const lang of LANGS) {
    it(`${lang}: non-empty, no placeholders`, () => {
      const text = describeRule(rule, names, lang)
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/[{}]/)
    })
    it(`${lang}: contains resolved name`, () => {
      const text = describeRule(rule, names, lang)
      expect(text).toContain("mixer")
    })
  }
})

// ── alertMessage: all kinds × all languages ───────────────────────────────────

describe("alertMessage – sound_heard", () => {
  const rule = soundHeardRule()
  const names = { s1: "doorbell" }
  for (const lang of LANGS) {
    it(`${lang}: non-empty, no placeholders`, () => {
      const text = alertMessage(makeAlert(rule), rule, names, lang)
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/[{}]/)
    })
  }
})

describe("alertMessage – sound_count", () => {
  const rule = soundCountRule(3)
  const names = { s1: "tap" }
  for (const lang of LANGS) {
    it(`${lang}: non-empty, no placeholders`, () => {
      const text = alertMessage(makeAlert(rule, { count: 3 }), rule, names, lang)
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/[{}]/)
    })
  }
})

describe("alertMessage – running_too_long", () => {
  const rule = runningTooLongRule(15)
  const names = { m1: "pump" }
  for (const lang of LANGS) {
    it(`${lang}: non-empty, no placeholders`, () => {
      const text = alertMessage(makeAlert(rule, { durationMinutes: 20 }), rule, names, lang)
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/[{}]/)
    })
  }
})

describe("alertMessage – stopped_early", () => {
  const rule = stoppedEarlyRule(70)
  const names = { m1: "washer" }
  for (const lang of LANGS) {
    it(`${lang}: non-empty, no placeholders`, () => {
      const text = alertMessage(makeAlert(rule, { durationMinutes: 45, expectedMinutes: 70 }), rule, names, lang)
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/[{}]/)
    })
  }
})

describe("alertMessage – cycle_done", () => {
  const rule = cycleDoneRule()
  const names = { m1: "mixer" }
  for (const lang of LANGS) {
    it(`${lang}: non-empty, no placeholders`, () => {
      const text = alertMessage(makeAlert(rule, { durationMinutes: 12 }), rule, names, lang)
      expect(text.length).toBeGreaterThan(0)
      expect(text).not.toMatch(/[{}]/)
    })
  }
})

// ── Specific unit tests ───────────────────────────────────────────────────────

it("describeRule sound_count en contains count", () => {
  const rule = soundCountRule(3)
  const text = describeRule(rule, { s1: "cooker whistle" }, EN)
  expect(text).toContain("3")
})

it("alertMessage sound_count en cooker → Turn off the stove", () => {
  const rule = soundCountRule(3)
  const text = alertMessage(makeAlert(rule, { count: 3 }), rule, { s1: "cooker whistle" }, EN)
  expect(text).toContain("Turn off the stove")
})

it("alertMessage sound_count hi cooker → tells you to turn off the gas", () => {
  const rule = soundCountRule(3)
  const text = alertMessage(makeAlert(rule, { count: 3 }), rule, { s1: "cooker whistle" }, HI)
  expect(text).toContain("गैस बंद करो")
})

it("alertMessage sound_count kn cooker → tells you to turn off the gas", () => {
  const rule = soundCountRule(3)
  const text = alertMessage(makeAlert(rule, { count: 3 }), rule, { s1: "cooker whistle" }, KN)
  expect(text).toContain("ಗ್ಯಾಸ್ ಆಫ್ ಮಾಡಿ")
})

it("cooker detected when the sound is named in Hindi or Kannada", () => {
  const rule = soundCountRule(3)
  const hi = alertMessage(makeAlert(rule, { count: 3 }), rule, { s1: "कुकर की सीटी" }, HI)
  const kn = alertMessage(makeAlert(rule, { count: 3 }), rule, { s1: "ಕುಕ್ಕರ್ ಸೀಟಿ" }, KN)
  expect(hi).toContain("गैस बंद करो")
  expect(kn).toContain("ಗ್ಯಾಸ್ ಆಫ್ ಮಾಡಿ")
})

it("non-cooker sound gets no gas tip in any language", () => {
  const rule = soundCountRule(2)
  for (const lang of [EN, HI, KN]) {
    const text = alertMessage(makeAlert(rule, { count: 2 }), rule, { s1: "doorbell" }, lang)
    expect(text).not.toMatch(/stove|गैस|ಗ್ಯಾಸ್/)
  }
})

it("alertMessage sound_count en whistle → Turn off the stove", () => {
  const rule = soundCountRule(2)
  const text = alertMessage(makeAlert(rule, { count: 2 }), rule, { s1: "pressure whistle" }, EN)
  expect(text).toContain("Turn off the stove")
})

it("alertMessage sound_count en non-cooker → standard message", () => {
  const rule = soundCountRule(4)
  const text = alertMessage(makeAlert(rule, { count: 4 }), rule, { s1: "doorbell" }, EN)
  expect(text).not.toContain("stove")
  expect(text).toContain("doorbell")
  expect(text).toContain("4")
})

it("describeRule missing name falls back to generic sound (en)", () => {
  const rule = soundHeardRule()
  const text = describeRule(rule, {}, EN)
  expect(text).toContain("sound")
})

it("describeRule missing name falls back to generic machine (en)", () => {
  const rule = runningTooLongRule()
  const text = describeRule(rule, {}, EN)
  expect(text).toContain("machine")
})

it("describeRule missing name falls back to Hindi sound fallback", () => {
  const rule = soundHeardRule()
  const text = describeRule(rule, {}, HI)
  expect(text).toContain("किसी चीज़ की आवाज़")
})

it("describeRule missing name falls back to Kannada machine fallback", () => {
  const rule = cycleDoneRule()
  const text = describeRule(rule, {}, KN)
  expect(text).toContain("ಮಷೀನ್")
})

it("alertMessage missing name falls back to generic sound", () => {
  const rule = soundHeardRule()
  const text = alertMessage(makeAlert(rule), rule, {}, EN)
  expect(text).toContain("sound")
})

it("alertMessage missing name falls back to generic machine", () => {
  const rule = runningTooLongRule()
  const text = alertMessage(makeAlert(rule, { durationMinutes: 5 }), rule, {}, EN)
  expect(text).toContain("machine")
})

it("alertMessage running_too_long includes durationMinutes from alert.data", () => {
  const rule = runningTooLongRule(15)
  const text = alertMessage(makeAlert(rule, { durationMinutes: 15.3 }), rule, { m1: "pump" }, EN)
  expect(text).toContain("15.3")
})

it("alertMessage stopped_early includes both dur and expected", () => {
  const rule = stoppedEarlyRule(70)
  const text = alertMessage(makeAlert(rule, { durationMinutes: 45, expectedMinutes: 70 }), rule, { m1: "washer" }, EN)
  expect(text).toContain("45")
  expect(text).toContain("70")
})

it("alertMessage stopped_early falls back to rule.expectedMinutes when data lacks it", () => {
  const rule = stoppedEarlyRule(70)
  const text = alertMessage(makeAlert(rule, { durationMinutes: 45 }), rule, { m1: "washer" }, EN)
  expect(text).toContain("70")
})

it("alertMessage cycle_done includes durationMinutes", () => {
  const rule = cycleDoneRule()
  const text = alertMessage(makeAlert(rule, { durationMinutes: 32 }), rule, { m1: "mixer" }, EN)
  expect(text).toContain("32")
})

it("alertMessage uses durationMinutes=0 when data is missing", () => {
  const rule = runningTooLongRule(15)
  const text = alertMessage(makeAlert(rule, {}), rule, { m1: "pump" }, EN)
  expect(text).toContain("0")
})

// ── Property test: no placeholders survive ────────────────────────────────────
// Validates: Requirements 3.1

describe("Property: no placeholders survive", () => {
  const severities = ["info", "warning", "critical"] as const
  const anyBase = fc.record({
    id: fc.string({ minLength: 1, maxLength: 20 }),
    name: fc.string({ minLength: 1, maxLength: 40 }),
    enabled: fc.boolean(),
    severity: fc.constantFrom(...severities),
  })
  const soundId = fc.string({ minLength: 1, maxLength: 20 })
  const machineId = fc.string({ minLength: 1, maxLength: 20 })

  const anyRuleRaw = fc.oneof(
    anyBase.chain((b) =>
      soundId.map((sid) => ({ ...b, kind: "sound_heard" as const, soundId: sid }))
    ),
    anyBase.chain((b) =>
      fc.record({
        soundId,
        count: fc.integer({ min: 1, max: 20 }),
        resetAfterMinutes: fc.float({ min: Math.fround(0.1), max: Math.fround(1440), noNaN: true }),
      }).map((f) => ({ ...b, kind: "sound_count" as const, ...f }))
    ),
    anyBase.chain((b) =>
      fc.record({ machineId, maxMinutes: fc.integer({ min: 1, max: 600 }) })
        .map((f) => ({ ...b, kind: "running_too_long" as const, ...f }))
    ),
    anyBase.chain((b) =>
      fc.record({
        machineId,
        expectedMinutes: fc.integer({ min: 1, max: 600 }),
        tolerancePercent: fc.float({ min: Math.fround(0), max: Math.fround(100), noNaN: true }),
      }).map((f) => ({ ...b, kind: "stopped_early" as const, ...f }))
    ),
    anyBase.chain((b) =>
      fc.record({
        machineId,
        minRunMinutes: fc.float({ min: Math.fround(0.1), max: Math.fround(600), noNaN: true }),
      }).map((f) => ({ ...b, kind: "cycle_done" as const, ...f }))
    ),
  )

  const anyNames = fc.dictionary(
    fc.string({ minLength: 1, maxLength: 20 }),
    fc.string({ minLength: 1, maxLength: 30 }).filter((s) => !/[{}]/.test(s)), // braces in a user name look like unreplaced placeholders
  )

  it("describeRule: no placeholders, non-empty, for all kinds and languages", () => {
    fc.assert(
      fc.property(anyRuleRaw, anyNames, fc.constantFrom(...LANGS), (rawRule, names, lang) => {
        const result = RuleSchema.safeParse(rawRule)
        if (!result.success) return true  // skip invalid
        const text = describeRule(result.data, names, lang)
        expect(text.length).toBeGreaterThan(0)
        expect(text).not.toMatch(/[{}]/)
      }),
      { numRuns: 500 },
    )
  })

  it("alertMessage: no placeholders, non-empty, for all kinds and languages", () => {
    fc.assert(
      fc.property(anyRuleRaw, anyNames, fc.constantFrom(...LANGS), (rawRule, names, lang) => {
        const result = RuleSchema.safeParse(rawRule)
        if (!result.success) return true  // skip invalid
        const rule = result.data
        const alert: Alert = {
          ruleId: rule.id,
          kind: rule.kind,
          severity: rule.severity,
          ts: 1_000_000,
          data: {
            count: rule.kind === "sound_count" ? rule.count : undefined,
            durationMinutes: 10,
            expectedMinutes: rule.kind === "stopped_early" ? rule.expectedMinutes : undefined,
          },
        }
        const text = alertMessage(alert, rule, names, lang)
        expect(text.length).toBeGreaterThan(0)
        expect(text).not.toMatch(/[{}]/)
      }),
      { numRuns: 500 },
    )
  })
})

describe("fill: substituted names are not re-scanned", () => {
  it("a sound named {n} stays literal", () => {
    const rule = RuleSchema.parse({ id: "r", name: "x", enabled: true, severity: "info", kind: "sound_count", soundId: "s", count: 3, windowSeconds: 60 })
    expect(describeRule(rule, { s: "{n}" }, "en")).toBe("Alert me after 3 {n} sounds")
  })
})
