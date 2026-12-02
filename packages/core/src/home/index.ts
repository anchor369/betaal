export {
  FUSE_WINDOW_MS,
  FUSE_PRUNE_MS,
  initialFusionState,
  fuse,
} from "./fuse"

export type {
  Detection,
  Cluster,
  FusionState,
  LogicalEvent,
} from "./fuse"

export { BRAIN_ONLINE_MS, electBrain } from "./brain"

export type { BrainCandidate } from "./brain"

export { alertId, machineTriggerKey } from "./alertId"

export {
  SPEAK_MIN_GAP_MS,
  initialAlertQueue,
  urgencyRank,
  compareCards,
  enqueueAlert,
  acknowledgeCard,
  acknowledgeAll,
  topCard,
  moreCount,
} from "./alertQueue"

export type {
  IncomingAlert,
  QueueCard,
  AlertQueueState,
} from "./alertQueue"

export { MAX_LAG_MS, toEngineInput } from "./order"
