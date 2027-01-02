// Turns what Claude does into what the bar shows. No files or clocks here, so it can be tested.
import { applyCall, readCall, remaining, usualStep } from './estimate.mjs'
import { NO_WORK, suggest, withTool } from './buttons.mjs'

export const isSteps = tool => /(^|_)steps__set_steps$/.test(tool ?? '')

export function next(old, event, now, history = []) {
  const name = event.hook_event_name
  // A helper agent's work is not the chat's own.
  if (event.agent_id) return { state: old }

  if (name === 'UserPromptSubmit') {
    return { state: { startedAt: now, doneAt: null, waitingSince: null, failed: false, hasWaited: false, plan: null, quote: null, work: NO_WORK, folder: (event.cwd ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '' } }
  }
  if (!old) return { state: null }

  if (name === 'PreToolUse' && event.tool_name !== 'AskUserQuestion') return { state: old }
  if (name === 'PreToolUse' || name === 'PermissionRequest' || (name === 'Notification' && event.notification_type === 'permission_prompt')) {
    return { state: old.doneAt ? old : { ...old, hasWaited: true, waitingSince: old.waitingSince ?? now } }
  }

  if (name === 'PostToolUse' || name === 'PostToolUseFailure') {
    const state = { ...old, waitingSince: null }
    if (isSteps(event.tool_name)) {
      if (name === 'PostToolUseFailure' || old.doneAt) return { state: old }
      const { items } = readCall({ items: event.tool_input?.steps })
      const plan = items ? applyCall(old.plan, { items }, old.startedAt, now, usualStep(history)) : old.plan
      const left = plan && remaining(plan, now)
      return { state: { ...state, plan, quote: old.quote ?? (left ? now - old.startedAt + left : null) } }
    }
    const response = event.tool_response
    const text = name === 'PostToolUseFailure' ? String(event.error ?? '') : typeof response === 'string' ? response : `${response?.stdout ?? ''}\n${response?.stderr ?? ''}`
    const call = { tool: event.tool_name, command: event.tool_input?.command, run_in_background: event.tool_input?.run_in_background }
    return { state: { ...state, work: withTool(old.work ?? NO_WORK, call, { isError: name === 'PostToolUseFailure', text }) } }
  }

  if (name === 'Stop' || name === 'StopFailure') {
    const { plan } = old
    const isWhole = name === 'Stop' && !old.doneAt && !old.hasWaited && plan && plan.done.every(Boolean) && plan.finished > 0
    // Time spent waiting for the person says nothing about how long Claude takes.
    const turnMs = name === 'Stop' && !old.doneAt && !old.hasWaited ? now - old.startedAt : undefined
    return { state: { ...old, doneAt: old.doneAt ?? now, waitingSince: null, failed: name === 'StopFailure' }, turnMs, stepMs: isWhole ? (now - plan.startedAt) / plan.finished : undefined }
  }
  return { state: old }
}

/** The step estimate, as plain numbers the bar can count down from by itself. */
export function stepsFor({ plan }) {
  if (!plan) return null
  const stepsLeft = plan.done.filter(done => !done).length
  const perStep = stepsLeft ? remaining({ ...plan }, plan.lastDoneAt) / stepsLeft : 0
  return { step: plan.current + 1, total: plan.done.length, stepsLeft, perStep, lastDoneAt: plan.lastDoneAt }
}

/** What the bar needs to draw one chat's buttons. */
export function buttonsFor(state) {
  const isWorking = !state.doneAt
  return suggest(state.work ?? NO_WORK, {
    isWorking,
    isPartway: !isWorking && Boolean(state.plan) && state.plan.done.filter(done => !done).length > 1,
    isRunningOut: false,
  }).map(({ label, text }) => ({ label, text }))
}
