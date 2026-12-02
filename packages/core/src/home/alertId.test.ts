import { describe, it, expect } from "vitest"
import * as fc from "fast-check"
import { alertId, machineTriggerKey } from "./alertId"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

// ── unit tests ───────────────────────────────────────────────────────────────

describe("alertId – unit tests", () => {
  // Regression pins: stored alert ids must never change, so neither may these outputs.
  it("matches the pinned fixture for a sound alert", () => {
    expect(alertId("rule-1", "snd-cooker:1700000000000:dev-kitchen")).toBe("782fa319-7131-8e11-87ae-6723e6ee011d")
  })

  it("matches the pinned fixture for a machine alert", () => {
    expect(alertId("rule-pump", machineTriggerKey("mac-washer", 1700000000000))).toBe("dfb2ad94-1ca6-87f5-84f3-956dca7ffede")
  })

  it("returns the UUID shape for varied inputs", () => {
    const inputs: Array<[string, string]> = [
      ["", ""],
      ["rule", ""],
      ["", "key"],
      ["कुकर सीटी", "ಕುಕ್ಕರ್"],
      ["👻", "🍳🔔"],
      ["x".repeat(100_000), "y".repeat(100_000)],
    ]
    for (const [r, t] of inputs) expect(alertId(r, t)).toMatch(UUID_RE)
  })

  it("is deterministic across calls", () => {
    expect(alertId("r", "t")).toBe(alertId("r", "t"))
  })

  it("distinguishes swapped and separator-shifted pairs", () => {
    expect(alertId("a", "b")).not.toBe(alertId("b", "a"))
    expect(alertId("a|b", "c")).not.toBe(alertId("a", "b|c"))
    expect(alertId("a:b", "c")).not.toBe(alertId("a", "b:c"))
    expect(alertId("", "x")).not.toBe(alertId("x", ""))
  })

  it("changes when one character changes at the start, middle or end of a long input", () => {
    const base = "k".repeat(1000)
    const baseId = alertId("rule", base)
    for (const pos of [0, 500, 999]) {
      const changed = base.slice(0, pos) + "j" + base.slice(pos + 1)
      expect(alertId("rule", changed)).not.toBe(baseId)
    }
  })

  it("handles lone surrogates without throwing", () => {
    expect(alertId("\ud800", "\udc00")).toMatch(UUID_RE)
    expect(alertId("\ud800", "x")).toMatch(UUID_RE)
  })

  it("machineTriggerKey joins machine id and run start ts", () => {
    expect(machineTriggerKey("mac-washer", 1700000000000)).toBe("mac-washer:1700000000000")
    expect(machineTriggerKey("m", 0)).toBe("m:0")
    expect(machineTriggerKey("m", -5)).toBe("m:-5")
  })
})

// ── generators ───────────────────────────────────────────────────────────────

const anyString = fc.string({ unit: "binary", maxLength: 40 })

const SEP_ALPHABET = ["|", ":", ",", '"', "\\", "/", "-", "_", "[", "]", "{", "}", "0", "1", "2", "a", "b", "ab", "é", "ಕ", "क", "👻"]
const sepString = fc
  .array(fc.constantFrom(...SEP_ALPHABET), { maxLength: 8 })
  .map((parts) => parts.join(""))

type Pair = [string, string]

const pairArb: fc.Arbitrary<Pair> = fc.tuple(sepString, sepString)

/** A second pair derived from the first by a structural edit. */
const derivedPairArb: fc.Arbitrary<[Pair, Pair]> = fc
  .tuple(pairArb, fc.integer({ min: 0, max: 6 }), fc.constantFrom(...SEP_ALPHABET), fc.nat())
  .map(([[a, b], op, ch, n]) => {
    const joined = a + b
    const cut = joined.length === 0 ? 0 : n % (joined.length + 1)
    let other: Pair
    switch (op) {
      case 0:
        other = [b, a] // swap
        break
      case 1:
        other = [joined.slice(0, cut), joined.slice(cut)] // move the boundary
        break
      case 2:
        other = [a + ch, b] // trailing char
        break
      case 3:
        other = [ch + a, b] // leading char
        break
      case 4:
        other = [a, b + ch]
        break
      case 5:
        other = [a, ch + b]
        break
      default:
        other = [a + ch, ch + b] // concatenate halves differently
    }
    return [[a, b], other] as [Pair, Pair]
  })

const differ = (x: Pair, y: Pair) => x[0] !== y[0] || x[1] !== y[1]

// ── property tests ───────────────────────────────────────────────────────────

describe("alertId – property tests", () => {
  it("Feature: 07-multi-betaal, Property 12: Alert id is deterministic and UUID-shaped (A1) — Validates: Requirements 5.1, 5.2", () => {
    fc.assert(
      fc.property(anyString, anyString, (r, t) => {
        const id = alertId(r, t)
        expect(alertId(r, t)).toBe(id)
        expect(id).toMatch(UUID_RE)
      }),
      { numRuns: 1000 },
    )
  })

  it("Feature: 07-multi-betaal, Property 13: Alert ids do not collide (A2) — random pairs — Validates: Requirements 5.3", () => {
    fc.assert(
      fc.property(pairArb, pairArb, (x, y) => {
        fc.pre(differ(x, y))
        expect(alertId(x[0], x[1])).not.toBe(alertId(y[0], y[1]))
      }),
      { numRuns: 10_000 },
    )
  })

  it("Feature: 07-multi-betaal, Property 13: Alert ids do not collide (A2) — structurally derived pairs — Validates: Requirements 5.3", () => {
    fc.assert(
      fc.property(derivedPairArb, ([x, y]) => {
        fc.pre(differ(x, y))
        expect(alertId(x[0], x[1])).not.toBe(alertId(y[0], y[1]))
      }),
      { numRuns: 10_000 },
    )
  })

  it("Feature: 07-multi-betaal, Property 13: Alert ids do not collide (A2) — 10 000 distinct pairs give 10 000 ids — Validates: Requirements 5.3", () => {
    const pairs: Pair[] = []
    const seps = ["|", ":", ",", '"', "\\"]
    for (let i = 0; i < 10_000; i++) {
      const s = seps[i % seps.length]
      pairs.push([`rule${i % 97}${s}`, `${i}${s}${Math.floor(i / 7)}`])
    }
    expect(new Set(pairs.map((p) => JSON.stringify(p))).size).toBe(10_000)
    expect(new Set(pairs.map(([r, t]) => alertId(r, t))).size).toBe(10_000)
  })
})
