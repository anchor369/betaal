// Detection math — pure functions
export { cosine } from "./cosine"
export { makePrototype } from "./prototypes"
export { step as debounceStep, initialDebounceState, type DebounceState } from "./debounce"
export { windowRms, type AccelSample } from "./rms"
export {
  step as hysteresisStep,
  initialHysteresisState,
  type MotionState,
  type HysteresisConfig,
  type HysteresisState,
} from "./hysteresis"
export { shouldFire } from "./background"