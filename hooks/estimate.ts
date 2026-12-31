import type { Plan } from '../types'

export type PlanCall = {
  items?: readonly { status: string }[]
  advance?: boolean
  done?: readonly number[]
  start?: number
}

const count = (done: readonly boolean[]) => done.filter(Boolean).length

/** The hook sees Claude's raw input, where a list or a flag can arrive as text. */
export function readCall(raw: Record<string, unknown>): PlanCall {
  const list = (value: unknown) => {
    try {
      const parsed = typeof value === 'string' ? JSON.parse(value) : value
      return Array.isArray(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }

  return {
    items: list(raw.items),
    done: list(raw.done)?.map(Number),
    advance: raw.advance === true || raw.advance === 'true',
    start: raw.start === undefined ? undefined : Number(raw.start),
  }
}

export function applyCall(plan: Plan | null, call: PlanCall, turnStartedAt: number, now: number, usual: number): Plan | null {
  if (call.items) {
    if (call.items.length === 0) return null

    const done = call.items.map(item => item.status === 'completed')
    const active = call.items.findIndex(item => item.status === 'in_progress')
    const gained = plan ? Math.max(0, count(done) - count(plan.done)) : 0

    return {
      startedAt: plan?.startedAt ?? turnStartedAt,
      usualStep: plan?.usualStep ?? usual,
      lastDoneAt: gained > 0 ? now : (plan?.lastDoneAt ?? turnStartedAt),
      finished: (plan?.finished ?? 0) + gained,
      done,
      current: active !== -1 ? active : done.includes(false) ? done.indexOf(false) : done.length - 1,
    }
  }

  if (plan === null) return null

  const ticked = new Set((call.done ?? []).map(step => step - 1))
  if (call.advance) ticked.add(plan.current)
  const done = plan.done.map((isDone, i) => isDone || ticked.has(i))
  const gained = count(done) - count(plan.done)
  const next = done.indexOf(false)
  const start = call.start !== undefined && Number.isInteger(call.start) && call.start >= 1 && call.start <= done.length ? call.start - 1 : undefined

  return {
    ...plan,
    done,
    finished: plan.finished + gained,
    lastDoneAt: gained > 0 ? now : plan.lastDoneAt,
    current: start ?? (next === -1 ? done.length - 1 : done[plan.current] ? next : plan.current),
  }
}

export function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

/** Seconds per step before there is history: about the median of past real tasks. */
const TYPICAL_STEP = 70
/** How many real steps the usual pace counts for: 2 scored best when replaying past tasks. */
const HISTORY_WEIGHT = 2

export function usualStep(history: readonly number[]) {
  if (history.length < 3) return TYPICAL_STEP * 1000
  const sorted = [...history].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

/** Milliseconds left, or null once every step is done. */
export function remaining(plan: Plan, now: number) {
  const stepsLeft = plan.done.length - count(plan.done)
  if (stepsLeft === 0) return null
  const perStep = (plan.usualStep * HISTORY_WEIGHT + plan.lastDoneAt - plan.startedAt) / (HISTORY_WEIGHT + plan.finished)

  // One slow step can use up its own time, never that of steps not started yet.
  return Math.max(perStep * stepsLeft - (now - plan.lastDoneAt), perStep * Math.max(1, stepsLeft - 1))
}

function left(ms: number | null) {
  if (ms === null) return 'wrapping up'
  const minutes = ms / 60000
  if (minutes < 0.75) return 'under a minute left'
  // A third to 2.5 times held the real time in 58% of 109 replayed tasks; half to double held it in 43%.
  return `~${Math.round(minutes)} min left (likely ${Math.max(1, Math.floor(minutes / 3))}–${Math.ceil(minutes * 2.5)})`
}

export function view(plan: Plan, now: number) {
  const ms = remaining(plan, now)
  const elapsed = now - plan.startedAt

  return {
    value: ms === null ? 1 : elapsed / (elapsed + ms),
    text: `Step ${plan.current + 1} of ${plan.done.length} · ${clock(elapsed)} elapsed · ${left(ms)}`,
  }
}
