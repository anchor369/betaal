import { describeRule } from "./describe"
import type { Lang } from "./describe"
import { RuleSchema } from "./schema"
import type { Rule, Severity } from "./schema"

export interface CompileItem {
  id: string
  name: string
}

export interface CompileItems {
  sounds: CompileItem[]
  machines: CompileItem[]
}

export type CompileResult = { ok: true; rule: Rule } | { ok: false; question: string }

interface Questions {
  rephrase: string
  noSound: string
  noMachine: string
  whichSound: string
  whichMachine: string
}

// Wording is simple on purpose. Native-speaker review comes later.
const QUESTIONS: Record<Lang, Questions> = {
  en: {
    rephrase: "Sorry, I could not understand that. Please say it again in other words.",
    noSound: "There is no sound set up yet. Teach one first.",
    noMachine: "There is no machine set up yet. Teach one first.",
    whichSound: "Which sound do you mean: {list}?",
    whichMachine: "Which machine do you mean: {list}?",
  },
  hi: {
    rephrase: "माफ़ करना, मैं समझ नहीं पाया। कृपया दूसरे शब्दों में फिर से बताओ।",
    noSound: "अभी कोई आवाज़ सेट नहीं है। पहले एक सिखाओ।",
    noMachine: "अभी कोई मशीन सेट नहीं है। पहले एक सिखाओ।",
    whichSound: "आपका मतलब कौन सी आवाज़ है: {list}?",
    whichMachine: "आपका मतलब कौन सी मशीन है: {list}?",
  },
  kn: {
    rephrase: "ಕ್ಷಮಿಸಿ, ನನಗೆ ಅರ್ಥವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಬೇರೆ ಮಾತುಗಳಲ್ಲಿ ಮತ್ತೆ ಹೇಳಿ.",
    noSound: "ಇನ್ನೂ ಯಾವ ಶಬ್ದವೂ ಸೆಟ್ ಆಗಿಲ್ಲ. ಮೊದಲು ಒಂದನ್ನು ಕಲಿಸಿ.",
    noMachine: "ಇನ್ನೂ ಯಾವ ಮಷೀನ್ ಸೆಟ್ ಆಗಿಲ್ಲ. ಮೊದಲು ಒಂದನ್ನು ಕಲಿಸಿ.",
    whichSound: "ನೀವು ಯಾವ ಶಬ್ದ ಹೇಳುತ್ತಿದ್ದೀರಿ: {list}?",
    whichMachine: "ನೀವು ಯಾವ ಮಷೀನ್ ಹೇಳುತ್ತಿದ್ದೀರಿ: {list}?",
  },
}

const OR: Record<Lang, string> = { en: " or ", hi: " या ", kn: " ಅಥವಾ " }

const KINDS = ["sound_heard", "sound_count", "running_too_long", "stopped_early", "cycle_done"]

const COPIED_KEYS = [
  "kind",
  "soundId",
  "machineId",
  "count",
  "resetAfterMinutes",
  "maxMinutes",
  "expectedMinutes",
  "tolerancePercent",
  "minRunMinutes",
]

const DEFAULT_SEVERITY: Record<Rule["kind"], Severity> = {
  sound_heard: "info",
  sound_count: "warning",
  running_too_long: "critical",
  stopped_early: "critical",
  cycle_done: "info",
}

const MAX_CLARIFY_CHARS = 300
const MAX_LISTED_ITEMS = 5

function has(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key)
}

function questionsFor(lang: Lang): Questions {
  return has(QUESTIONS, lang) ? QUESTIONS[lang] : QUESTIONS.en
}

function orFor(lang: Lang): string {
  return has(OR, lang) ? OR[lang] : OR.en
}

function fail(question: string): CompileResult {
  return { ok: false, question }
}

function isPlainData(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function askWhich(
  template: string,
  list: CompileItem[],
  lang: Lang,
): string {
  const names = list.slice(0, MAX_LISTED_ITEMS).map((i) => String(i.name))
  return template.split("{list}").join(names.join(orFor(lang)))
}

export function finalizeCompiled(
  candidate: unknown,
  items: CompileItems,
  newId: string,
  lang: Lang = "en",
): CompileResult {
  const q = questionsFor(lang)
  try {
    if (!isPlainData(candidate)) return fail(q.rephrase)

    if (has(candidate, "clarify")) {
      const clarify = candidate["clarify"]
      if (typeof clarify === "string" && clarify.trim().length > 0) {
        return fail(clarify.trim().slice(0, MAX_CLARIFY_CHARS))
      }
    }

    const kind = has(candidate, "kind") ? candidate["kind"] : undefined
    if (typeof kind !== "string" || !KINDS.includes(kind)) return fail(q.rephrase)

    const raw: Record<string, unknown> = {}
    for (const key of COPIED_KEYS) {
      if (has(candidate, key)) raw[key] = candidate[key]
    }
    raw["id"] = newId
    raw["name"] = "rule"
    raw["enabled"] = true
    raw["severity"] = DEFAULT_SEVERITY[kind as Rule["kind"]]

    const first = RuleSchema.safeParse(raw)
    if (!first.success) return fail(q.rephrase)
    const parsed = first.data

    if (parsed.kind === "sound_heard" || parsed.kind === "sound_count") {
      const id = parsed.soundId
      if (!items.sounds.some((i) => i.id === id)) {
        if (items.sounds.length === 0) return fail(q.noSound)
        return fail(askWhich(q.whichSound, items.sounds, lang))
      }
    } else {
      const id = parsed.machineId
      if (!items.machines.some((i) => i.id === id)) {
        if (items.machines.length === 0) return fail(q.noMachine)
        return fail(askWhich(q.whichMachine, items.machines, lang))
      }
    }

    const allItems = [...items.sounds, ...items.machines]
    const names: Record<string, string> = Object.fromEntries(
      allItems.map((i) => [i.id, i.name]),
    )
    const name = describeRule(parsed, names, "en")

    const final = RuleSchema.safeParse({ ...parsed, name })
    if (!final.success) return fail(q.rephrase)
    return { ok: true, rule: final.data }
  } catch {
    return fail(q.rephrase)
  }
}
