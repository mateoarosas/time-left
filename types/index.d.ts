export type Plan = {
  startedAt: number
  /** When the latest step finished, or `startedAt` before the first one. */
  lastDoneAt: number
  /** Steps finished this turn, kept when the list is replaced. */
  finished: number
  done: readonly boolean[]
  current: number
  /** Milliseconds a step usually takes, from past tasks. */
  usualStep: number
}

export type Place = 'above' | 'panel'

declare module 'claude-code' {
  interface PluginState {
    'time-left': { plan: Plan | null; earlier: Plan | null; now: number; startedAt: number | null; lastMs: number | null; place: Place }
  }
}
