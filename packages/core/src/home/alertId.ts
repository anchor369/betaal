/**
 * Deterministic alert ids.
 *
 * WARNING: persisted alert ids depend on this exact algorithm (hash constants, input
 * encoding and UUID layout). It must never change once ids are stored: changing it would
 * break dedupe between old and new alerts. This is not a security feature.
 */

/** 128-bit non-cryptographic hash (cyrb128 style): four 32-bit lanes. */
function hash128(input: string): [number, number, number, number] {
  let h1 = 1779033703
  let h2 = 3144134277
  let h3 = 1013904242
  let h4 = 2773480762
  for (let i = 0; i < input.length; i++) {
    const k = input.charCodeAt(i)
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179)
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233)
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213)
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179)
  const x = h1 ^ h2 ^ h3 ^ h4
  return [(h1 ^ x) >>> 0, (h2 ^ x) >>> 0, (h3 ^ x) >>> 0, (h4 ^ x) >>> 0]
}

function hex8(n: number): string {
  return n.toString(16).padStart(8, "0")
}

/**
 * UUID-shaped id ("xxxxxxxx-xxxx-8xxx-yxxx-xxxxxxxxxxxx", y in 8 9 a b) for a rule and a
 * trigger key. The input is `JSON.stringify([ruleId, triggerKey])`, so separators inside
 * the strings cannot make two different pairs serialise alike.
 */
export function alertId(ruleId: string, triggerKey: string): string {
  const lanes = hash128(JSON.stringify([ruleId, triggerKey]))
  const h = lanes.map(hex8).join("") // 32 lowercase hex digits
  const version = "8"
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    version + h.slice(13, 16),
    variant + h.slice(17, 20),
    h.slice(20, 32),
  ].join("-")
}

/** Trigger key for machine alerts: the machine id and the run start ts. */
export function machineTriggerKey(machineId: string, runStartTs: number): string {
  return `${machineId}:${runStartTs}`
}
