// Detection math — pure functions
export { cosine } from "./cosine"
export { makePrototype, defaultThreshold } from "./prototypes"
export { debounceStep, initialDebounceState, type DebounceState } from "./debounce"
export { windowRms, type AccelSample } from "./rms"
export {
  step as hysteresisStep,
  initialHysteresisState,
  type MotionState,
  type HysteresisConfig,
  type HysteresisState,
} from "./hysteresis"
export { shouldFire, evaluate } from "./background"
export { resampleLinear } from "./resample"
export { frameRms } from "./audio"
