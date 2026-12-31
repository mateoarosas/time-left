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
export type Waiting = { since: number; on: string }
/** The 5-hour usage window. */
export type Limit = {
  used: number
  resetsAt: number
  /** This task's first reading, which its pace is counted from; null until Claude first replies. */
  from: { used: number; at: number } | null
}
export type Receipt = { quote: number; took: number }

declare module 'claude-code' {
  interface PluginState {
    'time-left': {
      plan: Plan | null
      earlier: Plan | null
      now: number
      /** When the turn started, moved later by any time spent waiting on the person. */
      startedAt: number | null
      place: Place
      /** The first estimate for the whole turn, in milliseconds. */
      quote: number | null
      waiting: Waiting | null
      receipt: Receipt | null
      limit: Limit | null
      /** The follow-ups to send, as one message, once Claude is done. */
      chosen: readonly string[]
      settings: { jokes: boolean; alerts: boolean }
    }
  }
}
