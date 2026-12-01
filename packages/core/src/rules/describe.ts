import type { Rule, Alert } from "./schema"

export type Lang = "en" | "hi" | "kn"

const SOUND_FALLBACK: Record<Lang, string> = { en: "sound", hi: "ध्वनि", kn: "ಧ್ವನಿ" }
const MACHINE_FALLBACK: Record<Lang, string> = { en: "machine", hi: "मशीन", kn: "ಯಂತ್ರ" }

function fill(template: string, vars: Record<string, string | number>): string {
  return Object.entries(vars).reduce(
    (s, [k, v]) => s.split(`{${k}}`).join(String(v)),
    template,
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
        hi: "{name} सुनाई देने पर बताओ",
        kn: "{name} ಕೇಳಿದಾಗ ಹೇಳು",
      }
      return fill(templates[lang], { name })
    }
    case "sound_count": {
      const name = soundName(rule.soundId, names, lang)
      const templates: Record<Lang, string> = {
        en: "Alert me after {n} {name} sounds",
        hi: "{n} बार {name} होने पर बताओ",
        kn: "{n} ಸಲ {name} ಆದ ಮೇಲೆ ಹೇಳು",
      }
      return fill(templates[lang], { name, n: rule.count })
    }
    case "running_too_long": {
      const name = machineName(rule.machineId, names, lang)
      const templates: Record<Lang, string> = {
        en: "Warn me if {name} runs more than {min} minutes",
        hi: "{name} {min} मिनट से ज़्यादा चले तो बताओ",
        kn: "{name} {min} ನಿಮಿಷಕ್ಕಿಂತ ಹೆಚ್ಚು ಓಡಿದರೆ ಹೇಳು",
      }
      return fill(templates[lang], { name, min: rule.maxMinutes })
    }
    case "stopped_early": {
      const name = machineName(rule.machineId, names, lang)
      const templates: Record<Lang, string> = {
        en: "Warn me if {name} stops before {min} minutes",
        hi: "{name} {min} मिनट से पहले रुके तो बताओ",
        kn: "{name} {min} ನಿಮಿಷಕ್ಕಿಂತ ಮೊದಲು ನಿಂತರೆ ಹೇಳು",
      }
      return fill(templates[lang], { name, min: rule.expectedMinutes })
    }
    case "cycle_done": {
      const name = machineName(rule.machineId, names, lang)
      const templates: Record<Lang, string> = {
        en: "Tell me when {name} finishes",
        hi: "{name} खत्म होने पर बताओ",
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
        hi: "{name} सुनाई दिया।",
        kn: "{name} ಕೇಳಿಸಿತು.",
      }
      return fill(templates[lang], { name })
    }
    case "sound_count": {
      if (rule.kind !== "sound_count") break
      const name = soundName(rule.soundId, names, lang)
      const n = numFromData(alert.data, "count", rule.count)
      const isCooker = /cooker|whistle/i.test(name)
      if (isCooker && lang === "en") {
        return fill("{name}: {n} times. Turn off the stove.", { name, n })
      }
      const templates: Record<Lang, string> = {
        en: "{name} heard {n} times.",
        hi: "{name} {n} बार हो गया।",
        kn: "{name} {n} ಸಲ ಆಯಿತು.",
      }
      return fill(templates[lang], { name, n })
    }
    case "running_too_long": {
      if (rule.kind !== "running_too_long") break
      const name = machineName(rule.machineId, names, lang)
      const dur = numFromData(alert.data, "durationMinutes", 0)
      const templates: Record<Lang, string> = {
        en: "{name} has been running for {dur} minutes.",
        hi: "{name} {dur} मिनट से चल रहा है।",
        kn: "{name} {dur} ನಿಮಿಷಗಳಿಂದ ಓಡುತ್ತಿದೆ.",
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
        hi: "{name} {min} मिनट से पहले {dur} मिनट में रुका।",
        kn: "{name} {min} ನಿಮಿಷಕ್ಕೂ ಮುಂಚೆ {dur} ನಿಮಿಷದಲ್ಲಿ ನಿಂತಿತು.",
      }
      return fill(templates[lang], { name, dur, min })
    }
    case "cycle_done": {
      if (rule.kind !== "cycle_done") break
      const name = machineName(rule.machineId, names, lang)
      const dur = numFromData(alert.data, "durationMinutes", 0)
      const templates: Record<Lang, string> = {
        en: "{name} finished after {dur} minutes.",
        hi: "{name} {dur} मिनट में पूरा हुआ।",
        kn: "{name} {dur} ನಿಮಿಷದಲ್ಲಿ ಮುಗಿದಿದೆ.",
      }
      return fill(templates[lang], { name, dur })
    }
  }
  // Unreachable in well-typed usage, but satisfies TypeScript
  return `${alert.kind} alert`
}
