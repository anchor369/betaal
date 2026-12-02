// Evaluates POST /api/compile-rule against scripts/rule-cases.json.
//
// Usage (from the repo root):
//   npx --yes tsx scripts/eval-rules.ts [baseUrl] [--delay=ms]
//
//   baseUrl   http(s) origin of the deployment (default https://betaal.vercel.app)
//   --delay   pause in ms between requests (default 4500, for Gemini free-tier
//             rate limits; use --delay=0 for a local stub)
//
// Prints a per-case table and summary tables (plain text, pasteable into a README).
// Exit code: 0 when the run completed (even with misses); 1 for bad usage, a
// malformed cases file, or when every request failed at the network level.

import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { finalizeCompiled } from "../packages/core/src/rules/compile"

type Lang = "en" | "hi" | "kn"
type Script = "native" | "romanised"

interface Item {
  id: string
  name: string
}

interface Expect {
  clarify?: boolean
  kind?: string
  itemId?: string
  count?: number
  minutes?: number
}

interface Case {
  id: string
  lang: Lang
  script: Script
  text: string
  expect: Expect
}

interface CasesFile {
  items: { sounds: Item[]; machines: Item[] }
  cases: Case[]
}

interface Row {
  c: Case
  kind: string
  item: string
  num: string
  pass: boolean
  clarifyCase: boolean
  kindOk: boolean | null
  itemOk: boolean | null
  numOk: boolean | null
  networkFail: boolean
  note: string
}

const DEFAULT_URL = "https://betaal.vercel.app"
const DEFAULT_DELAY_MS = 4500
const TIMEOUT_MS = 15_000
const USAGE = "Usage: npx --yes tsx scripts/eval-rules.ts [baseUrl] [--delay=ms]"

function die(message: string): never {
  console.error(message)
  process.exit(1)
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

function parseItems(v: unknown, label: string): Item[] {
  if (!Array.isArray(v)) die(`rule-cases.json: ${label} must be an array`)
  return (v as unknown[]).map((e) => {
    if (!isRecord(e) || typeof e.id !== "string" || typeof e.name !== "string") {
      die(`rule-cases.json: bad entry in ${label}`)
    }
    return { id: e.id, name: e.name }
  })
}

function parseCases(raw: unknown): CasesFile {
  if (!isRecord(raw) || !isRecord(raw.items) || !Array.isArray(raw.cases)) {
    die("rule-cases.json: expected { items, cases }")
  }
  const items = {
    sounds: parseItems(raw.items.sounds, "items.sounds"),
    machines: parseItems(raw.items.machines, "items.machines"),
  }
  const cases = (raw.cases as unknown[]).map((e, i): Case => {
    if (!isRecord(e) || !isRecord(e.expect)) die(`rule-cases.json: case #${i + 1} is malformed`)
    const { id, lang, script, text } = e
    if (typeof id !== "string" || typeof text !== "string") die(`rule-cases.json: case #${i + 1} needs id and text`)
    if (lang !== "en" && lang !== "hi" && lang !== "kn") die(`rule-cases.json: case ${id} has bad lang`)
    if (script !== "native" && script !== "romanised") die(`rule-cases.json: case ${id} has bad script`)
    const x = e.expect
    const expect: Expect = {}
    if (x.clarify === true) expect.clarify = true
    if (typeof x.kind === "string") expect.kind = x.kind
    if (typeof x.itemId === "string") expect.itemId = x.itemId
    if (typeof x.count === "number") expect.count = x.count
    if (typeof x.minutes === "number") expect.minutes = x.minutes
    if (!expect.clarify && (expect.kind === undefined || expect.itemId === undefined)) {
      die(`rule-cases.json: case ${id} needs expect.kind and expect.itemId, or clarify`)
    }
    return { id, lang, script, text, expect }
  })
  if (cases.length === 0) die("rule-cases.json: no cases")
  return { items, cases }
}

function parseArgs(argv: string[]): { baseUrl: string; delayMs: number } {
  let baseUrl = DEFAULT_URL
  let delayMs = DEFAULT_DELAY_MS
  let sawUrl = false
  for (const arg of argv) {
    if (arg.startsWith("--")) {
      const m = /^--delay=(\d+)$/.exec(arg)
      if (m === null) die(`Unknown or invalid option: ${arg}\n${USAGE}`)
      delayMs = Number(m[1])
    } else if (!sawUrl) {
      baseUrl = arg
      sawUrl = true
    } else {
      die(`Unexpected argument: ${arg}\n${USAGE}`)
    }
  }
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return die(`Invalid base URL: ${baseUrl}\n${USAGE}`)
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    die(`Base URL must be http or https: ${baseUrl}\n${USAGE}`)
  }
  return { baseUrl: baseUrl.replace(/\/+$/, ""), delayMs }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function trunc(s: string, n: number): string {
  const chars = Array.from(s.replace(/\s+/g, " "))
  return chars.length <= n ? s.replace(/\s+/g, " ") : chars.slice(0, n - 1).join("") + "…"
}

function pad(s: string, n: number): string {
  const len = Array.from(s).length
  return len >= n ? s : s + " ".repeat(n - len)
}

type Call =
  | { kind: "ok"; candidate: unknown }
  | { kind: "fail"; reason: string; network: boolean }

async function post(baseUrl: string, payload: unknown): Promise<Call> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(`${baseUrl}/api/compile-rule`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    let body: unknown
    try {
      body = await res.json()
    } catch {
      return { kind: "fail", reason: `HTTP ${res.status}, malformed body`, network: false }
    }
    const code = isRecord(body) && typeof body.error === "string" ? body.error : ""
    if (res.status === 429 || code === "upstream_error") {
      return { kind: "fail", reason: `rate limited / upstream (HTTP ${res.status}${code ? " " + code : ""})`, network: false }
    }
    if (!res.ok) {
      return { kind: "fail", reason: `HTTP ${res.status}${code ? " " + code : ""}`, network: false }
    }
    if (!isRecord(body) || body.ok !== true || !("candidate" in body)) {
      return { kind: "fail", reason: `HTTP ${res.status}, unexpected body`, network: false }
    }
    return { kind: "ok", candidate: body.candidate }
  } catch {
    const reason = controller.signal.aborted ? `timeout after ${TIMEOUT_MS / 1000}s` : "network error"
    return { kind: "fail", reason, network: true }
  } finally {
    clearTimeout(timer)
  }
}

function numberField(kind: string): string | null {
  if (kind === "sound_count") return "count"
  if (kind === "running_too_long") return "maxMinutes"
  if (kind === "stopped_early") return "expectedMinutes"
  return null
}

function expectedNumber(e: Expect): number | undefined {
  return e.kind === "sound_count" ? e.count : e.minutes
}

function evaluate(c: Case, call: Call, items: CasesFile["items"]): Row {
  const clarifyCase = c.expect.clarify === true
  const row: Row = {
    c,
    kind: "-",
    item: "-",
    num: "-",
    pass: false,
    clarifyCase,
    kindOk: null,
    itemOk: null,
    numOk: null,
    networkFail: false,
    note: "",
  }
  if (call.kind === "fail") {
    row.networkFail = call.network
    row.note = call.reason
    return row
  }
  const result = finalizeCompiled(call.candidate, items, "eval-" + c.id, c.lang)
  if (clarifyCase) {
    row.kind = result.ok ? result.rule.kind : "clarify"
    row.pass = !result.ok
    row.note = result.ok ? "expected a question, got a rule" : trunc(result.question, 50)
    return row
  }
  if (!result.ok) {
    row.note = "question: " + trunc(result.question, 50)
    return row
  }
  const r: Record<string, unknown> = { ...result.rule }
  const kind = String(r.kind)
  const itemId = String(r.soundId ?? r.machineId ?? "")
  const field = numberField(kind)
  const num = field === null ? undefined : r[field]
  row.kind = kind
  row.item = itemId
  row.num = typeof num === "number" ? String(num) : "-"
  row.kindOk = kind === c.expect.kind
  row.itemOk = itemId === c.expect.itemId
  const wantNum = expectedNumber(c.expect)
  if (wantNum !== undefined) row.numOk = num === wantNum
  row.pass = row.kindOk && row.itemOk && row.numOk !== false
  if (!row.pass) {
    const want = `${c.expect.kind}/${c.expect.itemId}${wantNum !== undefined ? "/" + wantNum : ""}`
    row.note = "expected " + want
  }
  return row
}

function pct(n: number, d: number): string {
  return d === 0 ? "n/a" : `${Math.round((100 * n) / d)}%`
}

function ratio(label: string, rows: Row[], pick: (r: Row) => boolean | null): string {
  const used = rows.map(pick).filter((v): v is boolean => v !== null)
  const ok = used.filter((v) => v).length
  return `${pad(label, 18)} ${pad(`${ok}/${used.length}`, 8)} ${pct(ok, used.length)}`
}

async function main(): Promise<void> {
  const { baseUrl, delayMs } = parseArgs(process.argv.slice(2))

  let parsed: unknown
  try {
    const path = fileURLToPath(new URL("./rule-cases.json", import.meta.url))
    parsed = JSON.parse(readFileSync(path, "utf8"))
  } catch {
    die("Could not read or parse scripts/rule-cases.json")
  }
  const { items, cases } = parseCases(parsed)

  console.log("Betaal rule compiler evaluation")
  console.log(`Base URL: ${baseUrl}`)
  console.log(`Cases:    ${cases.length}`)
  console.log(`Time:     ${new Date().toISOString()}`)
  console.log("")

  const rows: Row[] = []
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i]
    if (i > 0 && delayMs > 0) await sleep(delayMs)
    const call = await post(baseUrl, {
      text: c.text,
      lang: c.lang,
      sounds: items.sounds,
      machines: items.machines,
    })
    rows.push(evaluate(c, call, items))
  }

  console.log(
    [pad("#", 3), pad("lang", 5), pad("script", 9), pad("text", 40), pad("kind", 17), pad("item", 12), pad("num", 4), "result"].join(" "),
  )
  rows.forEach((r, i) => {
    const result = (r.pass ? "✓ OK" : "✗ MISS") + (r.note ? ` (${r.note})` : "")
    console.log(
      [
        pad(String(i + 1), 3),
        pad(r.c.lang, 5),
        pad(r.c.script, 9),
        pad(trunc(r.c.text, 40), 40),
        pad(r.kind, 17),
        pad(r.item, 12),
        pad(r.num, 4),
        result,
      ].join(" "),
    )
  })

  const ruleRows = rows.filter((r) => !r.clarifyCase)
  const clarifyRows = rows.filter((r) => r.clarifyCase)
  const group = (label: string, subset: Row[]): string => {
    const ok = subset.filter((r) => r.pass).length
    return `${pad(label, 18)} ${pad(`${ok}/${subset.length}`, 8)} ${pct(ok, subset.length)}`
  }

  console.log("")
  console.log("Summary")
  console.log("-------")
  console.log("By language")
  for (const l of ["en", "hi", "kn"]) console.log("  " + group(l, rows.filter((r) => r.c.lang === l)))
  console.log("By script")
  for (const s of ["native", "romanised"]) console.log("  " + group(s, rows.filter((r) => r.c.script === s)))
  console.log("Field accuracy (rule cases)")
  console.log("  " + ratio("kind", ruleRows, (r) => r.kindOk))
  console.log("  " + ratio("item", ruleRows, (r) => r.itemOk))
  console.log("  " + ratio("number", ruleRows, (r) => r.numOk))
  console.log("Clarify cases")
  console.log("  " + group("clarify", clarifyRows))
  console.log("Overall")
  console.log("  " + group("all cases", rows))

  if (rows.every((r) => r.networkFail)) {
    console.error(`\nEvery request failed at the network level. Is ${baseUrl} correct?`)
    process.exit(1)
  }
}

main().catch(() => die("Unexpected error"))
