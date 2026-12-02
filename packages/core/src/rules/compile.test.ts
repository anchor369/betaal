import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import { finalizeCompiled } from "./compile"
import type { CompileItems, CompileResult } from "./compile"
import { RuleSchema } from "./schema"
import type { Lang } from "./describe"

const ITEMS: CompileItems = {
  sounds: [
    { id: "snd-cooker", name: "Cooker whistle" },
    { id: "snd-doorbell", name: "Doorbell" },
  ],
  machines: [
    { id: "mac-washer", name: "Washing machine" },
    { id: "mac-pump", name: "Water pump" },
  ],
}

function run(candidate: unknown, items: CompileItems = ITEMS, lang: Lang = "en"): CompileResult {
  return finalizeCompiled(candidate, items, "rule-1", lang)
}

function okRule(result: CompileResult) {
  if (!result.ok) throw new Error(`expected ok, got question: ${result.question}`)
  return RuleSchema.parse(result.rule)
}

describe("finalizeCompiled: valid candidates", () => {
  it("sound_heard", () => {
    const r = okRule(run({ kind: "sound_heard", soundId: "snd-doorbell" }))
    expect(r).toMatchObject({ kind: "sound_heard", soundId: "snd-doorbell", severity: "info" })
  })

  it("sound_count with default reset", () => {
    const r = okRule(run({ kind: "sound_count", soundId: "snd-cooker", count: 3 }))
    expect(r).toMatchObject({ kind: "sound_count", count: 3, resetAfterMinutes: 20, severity: "warning" })
  })

  it("running_too_long", () => {
    const r = okRule(run({ kind: "running_too_long", machineId: "mac-pump", maxMinutes: 15 }))
    expect(r).toMatchObject({ kind: "running_too_long", maxMinutes: 15, severity: "critical" })
  })

  it("stopped_early with default tolerance", () => {
    const r = okRule(run({ kind: "stopped_early", machineId: "mac-washer", expectedMinutes: 70 }))
    expect(r).toMatchObject({ kind: "stopped_early", expectedMinutes: 70, tolerancePercent: 15, severity: "critical" })
  })

  it("cycle_done with default min run", () => {
    const r = okRule(run({ kind: "cycle_done", machineId: "mac-washer" }))
    expect(r).toMatchObject({ kind: "cycle_done", minRunMinutes: 2, severity: "info" })
  })

  it("sets id, enabled and a non-empty name", () => {
    const r = okRule(run({ kind: "cycle_done", machineId: "mac-washer" }))
    expect(r.id).toBe("rule-1")
    expect(r.enabled).toBe(true)
    expect(r.name.length).toBeGreaterThan(0)
    expect(r.name).toContain("Washing machine")
  })

  it("keeps explicit optional fields", () => {
    const r = okRule(run({ kind: "sound_count", soundId: "snd-cooker", count: 2, resetAfterMinutes: 5 }))
    expect(r).toMatchObject({ resetAfterMinutes: 5 })
  })
})

describe("finalizeCompiled: reference check", () => {
  it("unknown sound lists sound names", () => {
    const r = run({ kind: "sound_heard", soundId: "nope" })
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.question).toContain("Cooker whistle")
      expect(r.question).toContain("Doorbell")
    }
  })

  it("unknown machine lists machine names", () => {
    const r = run({ kind: "cycle_done", machineId: "nope" })
    expect(r).toEqual({ ok: false, question: "Which machine do you mean: Washing machine or Water pump?" })
  })

  it("sound id used for a machine kind fails, and vice versa", () => {
    expect(run({ kind: "cycle_done", machineId: "snd-cooker" }).ok).toBe(false)
    expect(run({ kind: "sound_heard", soundId: "mac-washer" }).ok).toBe(false)
  })

  it("empty list gives the set-up-first wording", () => {
    const r = run({ kind: "sound_heard", soundId: "x" }, { sounds: [], machines: ITEMS.machines })
    expect(r).toEqual({ ok: false, question: "There is no sound set up yet. Teach one first." })
    const m = run({ kind: "cycle_done", machineId: "x" }, { sounds: ITEMS.sounds, machines: [] })
    expect(m).toEqual({ ok: false, question: "There is no machine set up yet. Teach one first." })
  })

  it("lists at most 5 names", () => {
    const sounds = Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, name: `Name${i}` }))
    const r = run({ kind: "sound_heard", soundId: "zz" }, { sounds, machines: [] })
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.question).toContain("Name4")
      expect(r.question).not.toContain("Name5")
    }
  })
})

describe("finalizeCompiled: clarify", () => {
  it("returns the model question", () => {
    expect(run({ clarify: "Which machine?" })).toEqual({ ok: false, question: "Which machine?" })
  })

  it("wins over a valid kind", () => {
    const r = run({ clarify: "Which?", kind: "cycle_done", machineId: "mac-washer" })
    expect(r).toEqual({ ok: false, question: "Which?" })
  })

  it("whitespace-only clarify is ignored", () => {
    const r = okRule(run({ clarify: "   ", kind: "cycle_done", machineId: "mac-washer" }))
    expect(r.kind).toBe("cycle_done")
  })

  it("cuts very long clarify to 300 chars", () => {
    const r = run({ clarify: "a".repeat(1000) })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.question).toHaveLength(300)
  })
})

describe("finalizeCompiled: invalid candidates", () => {
  const cases: Array<[string, unknown]> = [
    ["unknown kind", { kind: "explode", machineId: "mac-washer" }],
    ["missing kind", { machineId: "mac-washer" }],
    ["count 0", { kind: "sound_count", soundId: "snd-cooker", count: 0 }],
    ["count 21", { kind: "sound_count", soundId: "snd-cooker", count: 21 }],
    ["maxMinutes 601", { kind: "running_too_long", machineId: "mac-pump", maxMinutes: 601 }],
    ["maxMinutes 0", { kind: "running_too_long", machineId: "mac-pump", maxMinutes: 0 }],
    ["fractional minutes", { kind: "running_too_long", machineId: "mac-pump", maxMinutes: 1.5 }],
    ["string number", { kind: "sound_count", soundId: "snd-cooker", count: "3" }],
  ]
  for (const [label, candidate] of cases) {
    it(label, () => {
      expect(run(candidate).ok).toBe(false)
    })
  }

  it("empty newId fails without throwing", () => {
    const r = finalizeCompiled({ kind: "cycle_done", machineId: "mac-washer" }, ITEMS, "")
    expect(r.ok).toBe(false)
  })
})

describe("finalizeCompiled: hostile input", () => {
  it("ignores model-supplied id, name, enabled, severity and extra keys", () => {
    const r = okRule(
      run({
        kind: "cycle_done",
        machineId: "mac-washer",
        id: "evil",
        name: "evil",
        enabled: false,
        severity: "critical",
        extra: 1,
      }),
    )
    expect(r.id).toBe("rule-1")
    expect(r.name).not.toBe("evil")
    expect(r.enabled).toBe(true)
    expect(r.severity).toBe("info")
    expect(Object.keys(r)).not.toContain("extra")
  })

  it("non-object candidates fail without throwing", () => {
    for (const c of [null, undefined, [], 42, "text", true]) {
      expect(run(c).ok).toBe(false)
    }
  })

  it("handles an own __proto__ key", () => {
    const c: unknown = JSON.parse('{"__proto__":{"kind":"sound_heard"},"kind":"cycle_done","machineId":"mac-washer"}')
    const r = okRule(run(c))
    expect(r.kind).toBe("cycle_done")
  })

  it("does not read inherited properties", () => {
    const c = Object.create({ kind: "cycle_done", machineId: "mac-washer" }) as unknown
    expect(run(c).ok).toBe(false)
  })

  it("ids like constructor and __proto__ pass only when really listed", () => {
    for (const id of ["constructor", "__proto__", "toString"]) {
      expect(run({ kind: "sound_heard", soundId: id }).ok).toBe(false)
      expect(run({ kind: "cycle_done", machineId: id }).ok).toBe(false)
    }
    const listed: CompileItems = { sounds: [{ id: "__proto__", name: "Odd" }], machines: [] }
    const r = okRule(run({ kind: "sound_heard", soundId: "__proto__" }, listed))
    expect(r.name).toContain("Odd")
  })
})

describe("finalizeCompiled: languages", () => {
  it("hi questions use Devanagari", () => {
    const r = run({ kind: "cycle_done", machineId: "nope" }, ITEMS, "hi")
    expect(!r.ok && /[\u0900-\u097F]/.test(r.question)).toBe(true)
    const g = run(null, ITEMS, "hi")
    expect(!g.ok && /[\u0900-\u097F]/.test(g.question)).toBe(true)
  })

  it("kn questions use Kannada script", () => {
    const r = run({ kind: "sound_heard", soundId: "nope" }, ITEMS, "kn")
    expect(!r.ok && /[\u0C80-\u0CFF]/.test(r.question)).toBe(true)
    const e = run({ kind: "sound_heard", soundId: "x" }, { sounds: [], machines: [] }, "kn")
    expect(!e.ok && /[\u0C80-\u0CFF]/.test(e.question)).toBe(true)
  })

  it("unknown lang falls back to English", () => {
    const r = run(null, ITEMS, "xx" as unknown as Lang)
    expect(r.ok).toBe(false)
    const p = run(null, ITEMS, "__proto__" as unknown as Lang)
    expect(p.ok).toBe(false)
    if (!p.ok) expect(p.question.length).toBeGreaterThan(0)
  })
})

// ── Property tests ────────────────────────────────────────────────────────────

const idArb = fc.oneof(
  fc.string({ maxLength: 12 }),
  fc.constantFrom("constructor", "__proto__", "toString", "hasOwnProperty", ""),
)
const itemArb = fc.record({ id: idArb, name: fc.string({ maxLength: 12 }) })
const itemsArb: fc.Arbitrary<CompileItems> = fc.record({
  sounds: fc.array(itemArb, { maxLength: 6 }),
  machines: fc.array(itemArb, { maxLength: 6 }),
})

const kindArb = fc.constantFrom(
  "sound_heard",
  "sound_count",
  "running_too_long",
  "stopped_early",
  "cycle_done",
)

const numArb = fc.oneof(fc.integer({ min: -5, max: 700 }), fc.double({ min: Math.fround(-5), max: Math.fround(700), noNaN: true }))

function candidateArb(items: CompileItems): fc.Arbitrary<unknown> {
  const pool = [...items.sounds, ...items.machines].map((i) => i.id)
  const refArb = pool.length > 0 ? fc.oneof(fc.constantFrom(...pool), idArb) : idArb
  return fc.record(
    {
      kind: kindArb,
      soundId: refArb,
      machineId: refArb,
      count: numArb,
      resetAfterMinutes: numArb,
      maxMinutes: numArb,
      expectedMinutes: numArb,
      tolerancePercent: numArb,
      minRunMinutes: numArb,
    },
    { requiredKeys: ["kind"] },
  )
}

const scenarioArb = itemsArb.chain((items) =>
  fc.record({ items: fc.constant(items), candidate: candidateArb(items) }),
)

describe("finalizeCompiled: properties", () => {
  it("(a) never returns ok with an id outside the lists", () => {
    fc.assert(
      fc.property(scenarioArb, ({ items, candidate }) => {
        const r = finalizeCompiled(candidate, items, "id-1")
        if (r.ok) {
          const rule = r.rule
          if (rule.kind === "sound_heard" || rule.kind === "sound_count") {
            expect(items.sounds.some((i) => i.id === rule.soundId)).toBe(true)
          } else {
            expect(items.machines.some((i) => i.id === rule.machineId)).toBe(true)
          }
        }
      }),
      { numRuns: 400 },
    )
  })

  it("(b) every ok result passes RuleSchema.parse and round-trips", () => {
    let oks = 0
    fc.assert(
      fc.property(scenarioArb, ({ items, candidate }) => {
        const r = finalizeCompiled(candidate, items, "id-1")
        if (r.ok) {
          oks++
          expect(RuleSchema.parse(r.rule)).toEqual(r.rule)
        }
      }),
      { numRuns: 400 },
    )
    expect(oks).toBeGreaterThan(0)
  })

  it("(c) arbitrary JSON never throws and always gives a usable result", () => {
    // Braces are only checked for questions written by finalizeCompiled itself:
    // model clarify text and item names are passed through as given.
    const safeName = fc.string({ maxLength: 12 }).filter((s) => !/[{}]/.test(s))
    const safeItems = fc.record({
      sounds: fc.array(fc.record({ id: idArb, name: safeName }), { maxLength: 5 }),
      machines: fc.array(fc.record({ id: idArb, name: safeName }), { maxLength: 5 }),
    })
    const langArb = fc.constantFrom<Lang>("en", "hi", "kn")
    fc.assert(
      fc.property(
        fc.oneof(fc.jsonValue(), fc.anything()),
        safeItems,
        langArb,
        (candidate, items, lang) => {
          const r = finalizeCompiled(candidate, items, "id-1", lang)
          if (r.ok) {
            expect(RuleSchema.safeParse(r.rule).success).toBe(true)
          } else {
            expect(typeof r.question).toBe("string")
            expect(r.question.length).toBeGreaterThan(0)
            const isClarify =
              typeof candidate === "object" &&
              candidate !== null &&
              Object.prototype.hasOwnProperty.call(candidate, "clarify")
            if (!isClarify) expect(r.question).not.toMatch(/[{}]/)
          }
        },
      ),
      { numRuns: 400 },
    )
  })
})
