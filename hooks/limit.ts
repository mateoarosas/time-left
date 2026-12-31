import type { Limit } from '../types'

export const CLOSE = 90

/** Reads the 5-hour window; null off a subscription or before the first reply. */
export function readLimit(windows: readonly { kind: string; percentUsed: number; resetsAt?: string }[]): Limit | null {
  const found = windows.find(limit => limit.kind === 'five_hour')
  const resetsAt = Date.parse(found?.resetsAt ?? '')
  if (!found || Number.isNaN(resetsAt)) return null
  return { used: found.percentUsed, resetsAt, from: null }
}

/** Counts this task's pace from its first reading, starting over when the window does. */
export function withPace(limit: Limit | null, old: Limit | null, at: number): Limit | null {
  if (!limit) return null
  const isSameWindow = old?.from && old.from.used <= limit.used && old.resetsAt > at
  return { ...limit, from: isSameWindow ? old.from : { used: limit.used, at } }
}

function hours(ms: number) {
  const minutes = Math.max(1, Math.ceil(ms / 60000))
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** What to say about the limit, or null while there is room. `at` is the task's own clock, `ahead` the time it still needs. */
export function limitNote(limit: Limit | null, now: number, at: number, ahead: number | null) {
  if (!limit || limit.resetsAt <= now) return null
  const resets = `resets in ${hours(limit.resetsAt - now)}`
  if (limit.used >= 100) return { say: "That's my hours, boss. I'm off the clock.", text: `5-hour limit reached · ${resets}` }

  const used = `5-hour limit ${Math.floor(limit.used)}% used`
  const spent = limit.from ? limit.used - limit.from.used : 0
  const elapsed = limit.from ? at - limit.from.at : 0
  // Readings move a point at a time, so a pace needs a few of them and some time.
  if (ahead !== null && spent >= 3 && elapsed >= 60_000) {
    const lasts = ((100 - limit.used) / spent) * elapsed
    if (lasts < ahead && lasts < limit.resetsAt - now) return { say: 'Boss, I might run out of hours before this is done.', text: `${used} · may run out before this is done · ${resets}` }
  }
  return limit.used >= CLOSE ? { say: "Boss, I'm almost out of hours.", text: `${used} · ${resets}` } : null
}
