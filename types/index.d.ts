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
export type Receipt = { quote: number; took: number; battery: number }
export type Battery = {
  percent: number
  isPluggedIn: boolean
  /** This task's first reading on battery, which its use is counted from. */
  from: { percent: number; at: number }
}
export type Button = { id: string; label: string; text: string }
/** What Claude has done in the latest task, so the buttons can fit it. */
export type Work = { hasTools: boolean; hasEdits: boolean; tests: 'passed' | 'failed' | null }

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
      chosen: readonly Button[]
      settings: { jokes: boolean; alerts: boolean; battery: boolean; bars: boolean }
      battery: Battery | null
      /** How full the chat is, in percent. */
      memory: number | null
      /** How much of the Mac's memory is in use, in percent. */
      mac: number | null
      work: Work
      /** The buttons the person added. */
      own: readonly Button[]
    }
  }
}
