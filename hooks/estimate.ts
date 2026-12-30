import type { Plan } from '../types'

export type PlanCall = {
  items?: readonly { status: string }[]
  advance?: boolean
  done?: readonly number[]
  start?: number
}

const count = (done: readonly boolean[]) => done.filter(Boolean).length

export function applyCall(plan: Plan | null, call: PlanCall, turnStartedAt: number, now: number, usual: number): Plan | null {
  if (call.items) {
    const done = call.items.map(item => item.status === 'completed')
    const active = call.items.findIndex(item => item.status === 'in_progress')
    const isProgress = plan !== null && count(done) > count(plan.done)

    return {
      startedAt: plan?.startedAt ?? turnStartedAt,
      usualStep: plan?.usualStep ?? usual,
      lastDoneAt: isProgress ? now : (plan?.lastDoneAt ?? turnStartedAt),
      doneBefore: Math.min(plan?.doneBefore ?? count(done), count(done)),
      done,
      current: active === -1 ? Math.max(0, done.indexOf(false)) : active,
    }
  }

  if (plan === null) return null

  const finished = new Set((call.done ?? []).map(step => step - 1))
  if (call.advance) finished.add(plan.current)
  const done = plan.done.map((isDone, i) => isDone || finished.has(i))
  const next = done.indexOf(false)

  return {
    ...plan,
    done,
    lastDoneAt: count(done) > count(plan.done) ? now : plan.lastDoneAt,
    current: call.start !== undefined ? call.start - 1 : done[plan.current] && next !== -1 ? next : plan.current,
  }
}

export function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

/** Seconds per step before there is history: the median of 61 real tasks. */
const TYPICAL_STEP = 70
/** How many real steps the usual pace counts for: 2 scored best when replaying those tasks. */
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
  const stepsDone = count(plan.done) - plan.doneBefore
  const perStep = (plan.usualStep * HISTORY_WEIGHT + plan.lastDoneAt - plan.startedAt) / (HISTORY_WEIGHT + stepsDone)

  // Never less than one step: replays showed anything lower promises too much.
  return Math.max(perStep * stepsLeft - (now - plan.lastDoneAt), perStep)
}

function left(ms: number | null) {
  if (ms === null) return 'wrapping up'
  const minutes = ms / 60000
  if (minutes < 0.75) return 'under a minute left'
  // Half to double held the real time in about half of the replayed tasks.
  return `~${Math.round(minutes)} min left (likely ${Math.max(1, Math.floor(minutes / 2))}–${Math.ceil(minutes * 2)})`
}

export function view(plan: Plan, now: number) {
  const ms = remaining(plan, now)
  const elapsed = now - plan.startedAt

  return {
    value: ms === null ? 1 : elapsed / (elapsed + ms),
    text: `Step ${plan.current + 1} of ${plan.done.length} · ${clock(elapsed)} elapsed · ${left(ms)}`,
  }
}
