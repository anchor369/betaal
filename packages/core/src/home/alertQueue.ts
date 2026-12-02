/**
 * Alert queue model: ordering, coalescing by rule, acknowledging and the
 * per-rule speech throttle.
 *
 * Pure module: no clock, no I/O. Time comes only from the `now` argument.
 * Inputs are never mutated.
 *
 * Notes:
 *  - Acknowledged alert ids are not remembered here, so a late re-delivery of
 *    an acknowledged alert would enqueue a new card. The web layer's
 *    `markSeen` prevents that.
 *  - The "x3, last 10 s ago" text is formatted by the UI from `count` and `lastAt`.
 *  - The spec 04 repeat scheduler is separate and is not throttled by SPEAK_MIN_GAP_MS.
 *  - Core merges alerts of the same rule with no time limit while a card is
 *    unacknowledged.
 *
 * Spec: .kiro/specs/07-multi-betaal (Requirement 7).
 */
import type { AlertSeverity } from '../alerts/patterns'

/** At most one spoken alert per rule within this period. */
export const SPEAK_MIN_GAP_MS = 30_000

export interface IncomingAlert {
  id: string
  ruleId: string
  severity: AlertSeverity
  message: string
  subject?: string
  source?: string
  speak?: boolean
  createdAt: number
}

export interface QueueCard {
  id: string
  alertIds: string[]
  ruleId: string
  severity: AlertSeverity
  message: string
  subject?: string
  source?: string
  createdAt: number
  lastAt: number
  count: number
}

/** `cards` is always sorted by `compareCards`. */
export interface AlertQueueState {
  cards: QueueCard[]
  lastSpokenAt: Record<string, number>
}

export function initialAlertQueue(): AlertQueueState {
  return { cards: [], lastSpokenAt: {} }
}

/** critical 3 > warning 2 > success = info 1. */
export function urgencyRank(s: AlertSeverity): number {
  if (s === 'critical') return 3
  if (s === 'warning') return 2
  return 1
}

/** Total order: urgency desc, createdAt asc, id asc (plain `<`, not locale). */
export function compareCards(a: QueueCard, b: QueueCard): number {
  const r = urgencyRank(b.severity) - urgencyRank(a.severity)
  if (r !== 0) return r
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
  if (a.id === b.id) return 0
  return a.id < b.id ? -1 : 1
}

function has(map: Record<string, number>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(map, key)
}

function sorted(cards: QueueCard[]): QueueCard[] {
  return [...cards].sort(compareCards)
}

export function enqueueAlert(
  state: AlertQueueState,
  alert: IncomingAlert,
  now: number,
): { state: AlertQueueState; speak: boolean; merged: boolean } {
  // 1. Already held: idempotent.
  if (state.cards.some((c) => c.alertIds.includes(alert.id))) {
    return { state, speak: false, merged: false }
  }

  let cards: QueueCard[]
  let merged = false
  const idx = state.cards.findIndex((c) => c.ruleId === alert.ruleId)
  if (idx >= 0) {
    // 2. Merge into the rule's card.
    merged = true
    const old = state.cards[idx]
    const takeText = alert.createdAt >= old.lastAt
    const card: QueueCard = {
      id: old.id,
      alertIds: [...old.alertIds, alert.id],
      ruleId: old.ruleId,
      severity: urgencyRank(alert.severity) > urgencyRank(old.severity) ? alert.severity : old.severity,
      message: takeText ? alert.message : old.message,
      createdAt: old.createdAt,
      lastAt: Math.max(old.lastAt, alert.createdAt),
      count: old.count + 1,
    }
    const subject = takeText ? alert.subject : old.subject
    const source = takeText ? alert.source : old.source
    if (subject !== undefined) card.subject = subject
    if (source !== undefined) card.source = source
    cards = sorted(state.cards.map((c, i) => (i === idx ? card : c)))
  } else {
    // 3. New card.
    const card: QueueCard = {
      id: alert.id,
      alertIds: [alert.id],
      ruleId: alert.ruleId,
      severity: alert.severity,
      message: alert.message,
      createdAt: alert.createdAt,
      lastAt: alert.createdAt,
      count: 1,
    }
    if (alert.subject !== undefined) card.subject = alert.subject
    if (alert.source !== undefined) card.source = alert.source
    cards = sorted([...state.cards, card])
  }

  // 4. Speech throttle.
  const speak =
    alert.speak !== false &&
    (!has(state.lastSpokenAt, alert.ruleId) || now - state.lastSpokenAt[alert.ruleId] >= SPEAK_MIN_GAP_MS)
  const lastSpokenAt = speak ? { ...state.lastSpokenAt, [alert.ruleId]: now } : state.lastSpokenAt

  return { state: { cards, lastSpokenAt }, speak, merged }
}

/** `id` may be a card id or any underlying alert id. Unknown id: no-op. */
export function acknowledgeCard(
  state: AlertQueueState,
  id: string,
): { state: AlertQueueState; removedIds: string[] } {
  const card = state.cards.find((c) => c.id === id || c.alertIds.includes(id))
  if (!card) return { state, removedIds: [] }
  return {
    state: { cards: state.cards.filter((c) => c !== card), lastSpokenAt: state.lastSpokenAt },
    removedIds: [...card.alertIds],
  }
}

export function acknowledgeAll(state: AlertQueueState): { state: AlertQueueState; removedIds: string[] } {
  const removedIds = state.cards.flatMap((c) => c.alertIds)
  return { state: { cards: [], lastSpokenAt: state.lastSpokenAt }, removedIds }
}

export function topCard(state: AlertQueueState): QueueCard | null {
  return state.cards.length > 0 ? state.cards[0] : null
}

export function moreCount(state: AlertQueueState): number {
  return Math.max(0, state.cards.length - 1)
}
