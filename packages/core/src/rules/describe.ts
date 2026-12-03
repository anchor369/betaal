import type { Rule, Alert } from "./schema"

export type Lang = "en" | "hi" | "kn"

// Fallbacks only show if a name is missing. Hindi uses "किसी चीज़" so that
// "{name} की आवाज़" still reads naturally ("किसी चीज़ की आवाज़").
const SOUND_FALLBACK: Record<Lang, string> = { en: "sound", hi: "किसी चीज़", kn: "ಶಬ್ದ" }
const MACHINE_FALLBACK: Record<Lang, string> = { en: "machine", hi: "मशीन", kn: "ಮಷೀನ್" }

// Hindi templates avoid gendered verbs (रुका/रुकी, चल रहा/रही) because the
// name's gender is unknown (मशीन and सीटी are feminine, पंप is masculine).

// Sound names that mean a pressure cooker, in any of the three languages.
const COOKER_RE = /cooker|whistle|कुकर|सीटी|ಕುಕ್ಕರ್|ಸೀಟಿ/i
const STOVE_TIP: Record<Lang, string> = {
  en: " Turn off the stove.",
  hi: " गैस बंद करो।",
  kn: " ಗ್ಯಾಸ್ ಆಫ್ ಮಾಡಿ.",
}

function fill(template: string, vars: Record<string, string | number>): string {
  // Single pass: substituted values (e.g. user-given names) are never re-scanned.
  return template.replace(/\{(\w+)\}/g, (m, k: string) =>
    Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m,
  )
}

function ownGet(map: Record<string, string>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined
}

function soundName(soundId: string, names: Record<string, string>, lang: Lang): string {
  return ownGet(names, soundId) ?? SOUND_FALLBACK[lang]
}

function machineName(machineId: string, names: Record<string, string>, lang: Lang): string {
  return ownGet(names, machineId) ?? MACHINE_FALLBACK[lang]
}

function numFromData(data: Record<string, unknown>, key: string, fallback: number): number {
  const v = data[key]
  return typeof v === "number" ? v : fallback
}

export function describeRule(rule: Rule, names: Record<string, string>, lang: Lang): string {
  switch (rule.kind) {
    case "sound_heard": {
      const name = soundName(rule.soundId, names, lang)
      const templates: Record<Lang, string> = {
        en: "Alert me when {name} is heard",
        hi: "{name} की आवाज़ आने पर बताओ",
        kn: "{name} ಕೇಳಿದಾಗ ಹೇಳು",
      }
      return fill(templates[lang], { name })
    }
    case "sound_count": {
      const name = soundName(rule.soundId, names, lang)
      const templates: Record<Lang, string> = {
        en: "Alert me after {n} {name} sounds",
        hi: "{name} की आवाज़ {n} बार आने पर बताओ",
        kn: "{name} {n} ಸಲ ಕೇಳಿದ ಮೇಲೆ ಹೇಳು",
      }
      return fill(templates[lang], { name, n: rule.count })
    }
    case "running_too_long": {
      const name = machineName(rule.machineId, names, lang)
      const templates: Record<Lang, string> = {
        en: "Warn me if {name} runs more than {min} minutes",
        hi: "{name} {min} मिनट से ज़्यादा चालू रहे तो बताओ",
        kn: "{name} {min} ನಿಮಿಷಕ್ಕಿಂತ ಹೆಚ್ಚು ನಡೆದರೆ ಹೇಳು",
      }
      return fill(templates[lang], { name, min: rule.maxMinutes })
    }
    case "stopped_early": {
      const name = machineName(rule.machineId, names, lang)
      const templates: Record<Lang, string> = {
        en: "Warn me if {name} stops before {min} minutes",
        hi: "{name} {min} मिनट से पहले बंद हो जाए तो बताओ",
        kn: "{name} {min} ನಿಮಿಷಕ್ಕಿಂತ ಮೊದಲೇ ನಿಂತರೆ ಹೇಳು",
      }
      return fill(templates[lang], { name, min: rule.expectedMinutes })
    }
    case "cycle_done": {
      const name = machineName(rule.machineId, names, lang)
      const templates: Record<Lang, string> = {
        en: "Tell me when {name} finishes",
        hi: "{name} का काम पूरा होने पर बताओ",
        kn: "{name} ಮುಗಿದಾಗ ಹೇಳು",
      }
      return fill(templates[lang], { name })
    }
  }
}

export function alertMessage(
  alert: Alert,
  rule: Rule,
  names: Record<string, string>,
  lang: Lang,
): string {
  switch (alert.kind) {
    case "sound_heard": {
      if (rule.kind !== "sound_heard") break
      const name = soundName(rule.soundId, names, lang)
      const templates: Record<Lang, string> = {
        en: "{name} was heard.",
        hi: "{name} की आवाज़ आई।",
        kn: "{name} ಕೇಳಿಸಿತು.",
      }
      return fill(templates[lang], { name })
    }
    case "sound_count": {
      if (rule.kind !== "sound_count") break
      const name = soundName(rule.soundId, names, lang)
      const n = numFromData(alert.data, "count", rule.count)
      const templates: Record<Lang, string> = {
        en: "{name} heard {n} times.",
        hi: "{name} की आवाज़ {n} बार आई।",
        kn: "{name} {n} ಸಲ ಕೇಳಿಸಿತು.",
      }
      const tip = COOKER_RE.test(name) ? STOVE_TIP[lang] : ""
      return fill(templates[lang], { name, n }) + tip
    }
    case "running_too_long": {
      if (rule.kind !== "running_too_long") break
      const name = machineName(rule.machineId, names, lang)
      const dur = numFromData(alert.data, "durationMinutes", 0)
      const templates: Record<Lang, string> = {
        en: "{name} has been running for {dur} minutes.",
        hi: "{name} {dur} मिनट से चालू है।",
        kn: "{name} {dur} ನಿಮಿಷದಿಂದ ನಡೆಯುತ್ತಿದೆ.",
      }
      return fill(templates[lang], { name, dur })
    }
    case "stopped_early": {
      if (rule.kind !== "stopped_early") break
      const name = machineName(rule.machineId, names, lang)
      const dur = numFromData(alert.data, "durationMinutes", 0)
      const min = numFromData(alert.data, "expectedMinutes", rule.expectedMinutes)
      const templates: Record<Lang, string> = {
        en: "{name} stopped after {dur} minutes (expected {min}).",
        hi: "{name} जल्दी बंद: {dur} मिनट (आम तौर पर {min} मिनट)।",
        kn: "{name} {dur} ನಿಮಿಷದಲ್ಲೇ ನಿಂತಿತು (ಸಾಮಾನ್ಯವಾಗಿ {min} ನಿಮಿಷ).",
      }
      return fill(templates[lang], { name, dur, min })
    }
    case "cycle_done": {
      if (rule.kind !== "cycle_done") break
      const name = machineName(rule.machineId, names, lang)
      const dur = numFromData(alert.data, "durationMinutes", 0)
      const templates: Record<Lang, string> = {
        en: "{name} finished after {dur} minutes.",
        hi: "{name} का काम पूरा: {dur} मिनट।",
        kn: "{name} ಮುಗಿಯಿತು: {dur} ನಿಮಿಷ.",
      }
      return fill(templates[lang], { name, dur })
    }
  }
  // Unreachable in well-typed usage, but satisfies TypeScript
  return `${alert.kind} alert`
}
