import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import { FOLLOW_UPS, amount, finished, message, receipt as receiptText, waiting as waitingLine, working } from './contractor'
import { applyCall, clock, readCall, remaining, usualStep, view } from './estimate'
import { CLOSE, limitNote, readLimit, withPace } from './limit'
import type { Place, Plan } from '../types'

const PANEL = 'time-left'
const plan = atom({ plugin: 'time-left', key: 'plan' } as const, null)
/** The list from an earlier turn, which Claude may carry on without sending it again. */
const earlier = atom({ plugin: 'time-left', key: 'earlier' } as const, null)
const now = atom({ plugin: 'time-left', key: 'now' } as const, 0)
const startedAt = atom({ plugin: 'time-left', key: 'startedAt' } as const, null)
const place = atom({ plugin: 'time-left', key: 'place' } as const, 'above')
const quote = atom({ plugin: 'time-left', key: 'quote' } as const, null)
const waiting = atom({ plugin: 'time-left', key: 'waiting' } as const, null)
const receipt = atom({ plugin: 'time-left', key: 'receipt' } as const, null)
const limit = atom({ plugin: 'time-left', key: 'limit' } as const, null)
const chosen = atom({ plugin: 'time-left', key: 'chosen' } as const, [])
const settings = atom({ plugin: 'time-left', key: 'settings' } as const, { jokes: true, alerts: true })

/** Shorter turns are over before anyone has walked away. */
const ALERT_AFTER_MS = 60_000

const PROMPT = `When you keep a task list with mcp__ccd_turn__update_plan, the person sees a live time estimate worked out from it. Mark each step finished as soon as it is, alongside your next tool call, and never several late at once. If the work turns out bigger or smaller than planned, send the changed list right away.`

async function pastSteps($: EngineInterface): Promise<number[]> {
  const saved = await $.store.get('stepMs').catch(() => undefined)
  return Array.isArray(saved) ? saved.filter(ms => typeof ms === 'number') : []
}

async function remember($: EngineInterface, to: Place) {
  await update($, place, () => to)
  await $.store.set('place', to)
}

/** A narrow window can leave the panel open but undrawn; the line must then stay above the message box. */
async function inPanel($: EngineInterface) {
  return (await read($, place)) === 'panel' && (await $.ui.panes()).some(pane => pane.id === PANEL && pane.isPlaced)
}

async function move($: EngineInterface) {
  let to: Place = (await inPanel($)) ? 'above' : 'panel'
  if (to === 'panel' && !(await $.ui.open({ id: PANEL, title: 'Time left' })).isPlaced) to = 'above'
  if (to === 'above') await $.ui.close({ id: PANEL })
  await remember($, to)
  return to
}

type Status = { say?: string; text: string; limitText?: string; value?: number; hasFollowUps: boolean }

async function readNote($: EngineInterface) {
  const time = await read($, now)
  // The task's clock stands still while a prompt is open.
  const at = (await read($, waiting))?.since ?? time
  const current = await read($, plan)
  return limitNote(await read($, limit), time, at, current && remaining(current, at))
}

async function status($: EngineInterface): Promise<Status> {
  const start = await read($, startedAt)
  const isJoking = (await read($, settings)).jokes
  if (start === null) {
    const last = await read($, receipt)
    // A held message must stay in sight, so it can be taken back.
    if (last === null) return { text: 'Time left is on', hasFollowUps: (await read($, chosen)).length > 0 }
    return { say: isJoking ? finished(last.quote, last.took) : undefined, text: receiptText(last.quote, last.took), hasFollowUps: true }
  }

  const note = await readNote($)
  const current = await read($, plan)
  const at = await read($, now)
  const held = await read($, waiting)
  if (held) {
    return { say: isJoking ? waitingLine(held.on) : undefined, text: `Waiting on you for ${clock(at - held.since)}`, limitText: note?.text, hasFollowUps: true }
  }
  const stepsLeft = current ? current.done.filter(isDone => !isDone).length : 0
  const say = isJoking ? (note?.say ?? working(await read($, quote), at - start, stepsLeft)) : undefined
  const shown = current ? view(current, at) : { text: `${clock(at - start)} elapsed · no steps to estimate from yet` }
  return { ...shown, say, limitText: note?.text, hasFollowUps: true }
}

/** Held for a moment so a client can drop it if the person is back; a terminal raises it at once. */
async function alert($: EngineInterface, title: string, text: string) {
  if ((await read($, settings)).alerts) await $.ui.notify(text, { title, key: 'time-left', delayMs: 3000, untilBack: true }).catch(() => undefined)
}

async function send($: EngineInterface, consent?: string) {
  let ids: readonly string[] = []
  await update($, chosen, old => {
    ids = old
    return []
  })
  if (ids.length === 0) return
  const failed = () => $.ui.toast('Could not send your follow-up')
  // Not awaited: it resolves only once the session is idle, which a hook would hold up.
  void $.prompt
    .submit({ text: message(ids), asUser: true, ...(consent && { consent }) })
    .then(result => (result.drop === undefined ? undefined : failed()), failed)
}

/** Time spent waiting on the person is taken out of the task's time. */
async function resume($: EngineInterface) {
  const held = await read($, waiting)
  if (held === null) return
  const waited = (await $.clock.now()) - held.since
  await update($, waiting, () => null)
  await update($, startedAt, at => (at === null ? null : at + waited))
  await update($, plan, old => old && { ...old, startedAt: old.startedAt + waited, lastDoneAt: old.lastDoneAt + waited })
  await update($, limit, old => old && { ...old, from: old.from && { ...old.from, at: old.from.at + waited } })
}

/** Nothing from one conversation may carry into the next, least of all a held message. */
async function reset($: EngineInterface) {
  await update($, startedAt, () => null)
  await update($, plan, () => null)
  await update($, earlier, () => null)
  await update($, quote, () => null)
  await update($, waiting, () => null)
  await update($, receipt, () => null)
  await update($, chosen, () => [])
}

const openSteps = (list: Plan | null) => (list ? list.done.filter(isDone => !isDone).length : 0)

async function followUpButtons($: EngineInterface, { Box, Button, Text }: Pick<ReturnType<EngineInterface['ui']['resolve']>, 'Box' | 'Button' | 'Text'>) {
  const ids = await read($, chosen)
  const isWorking = (await read($, startedAt)) !== null
  const toggle = (id: string) => update($, chosen, old => (old.includes(id) ? old.filter(other => other !== id) : [...old, id]))

  return (
    <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap={1}>
      <Text dimColor>{isWorking ? "When you're done:" : 'Next:'}</Text>
      {FOLLOW_UPS.map(({ id, label }) => (
        <Button key={id} variant={ids.includes(id) ? 'primary' : 'secondary'} label={ids.includes(id) ? `✓ ${label}` : label} onPress={() => toggle(id)} />
      ))}
      {!isWorking && ids.length > 0 && <Button key="send" variant="primary" label="Send" onPress={() => send($, 'Pressed "Send"')} />}
    </Box>
  )
}

export const register: Register = on => {
  let tick: Timer | undefined
  let isLateTold = false
  /** The usage window already warned about, by when it resets: once for the rough guess, once for being close. */
  let paceToldUntil = 0
  let closeToldUntil = 0

  on('session.start', async ($, e, next) => {
    await reset($)
    const saved = (await $.store.get('settings').catch(() => undefined)) as { jokes?: unknown; alerts?: unknown } | undefined
    await update($, settings, () => ({ jokes: saved?.jokes !== false, alerts: saved?.alerts !== false }))
    await $.command.register({ name: 'time-left', description: 'Move the time estimate, or add "jokes" or "alerts" to switch those on or off' })
    if ((await $.store.get('place')) === 'panel') {
      await update($, place, () => 'panel' as const)
      void $.ui.open({ id: PANEL, title: 'Time left' })
    }

    return next(e)
  })

  // /clear starts a new conversation without a session.start.
  on('session.end', async ($, e, next) => {
    tick?.cancel()
    tick = undefined
    await reset($)

    return next(e)
  })

  on('command.run', { command: 'time-left' }, async ($, e) => {
    const word = e.args.trim()
    if (word === 'jokes' || word === 'alerts') {
      // Another session may have saved the other setting since this one started.
      const saved = (await $.store.get('settings').catch(() => undefined)) as object | undefined
      await update($, settings, old => ({ ...old, ...saved, [word]: !old[word] }))
      const changed = await read($, settings)
      await $.store.set('settings', changed)
      return { text: `Time left ${word} are now ${changed[word] ? 'on' : 'off'}.` }
    }
    if (word) return { text: 'Use /time-left to move it, /time-left jokes or /time-left alerts to switch those on or off.' }
    return { text: (await move($)) === 'panel' ? 'Time left is now in a side panel.' : 'Time left is now above the message box.' }
  })

  on('session.state', async ($, e, next) => {
    if (e.status !== 'waiting') await resume($)
    else if ((await read($, startedAt)) !== null) {
      const at = await $.clock.now()
      await update($, now, () => at)
      await update($, waiting, old => old ?? { since: at, on: e.waitingFor ?? '' })
    }

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    const at = await $.clock.now()
    await update($, now, () => at)
    const taskAt = (await read($, waiting))?.since ?? at
    await update($, limit, old => withPace(readLimit(e.rateLimits), old, taskAt))

    return next(e)
  })

  // Closing the panel by hand puts the line back, so it is never lost.
  on('ui.close', { id: PANEL }, async ($, e, next) => {
    if (e.origin.kind === 'person') await remember($, 'above')

    return next(e)
  })

  on('prompt.compose', async ($, e, next) => {
    const { sections } = await next(e)
    return { sections: [...sections, { id: 'time-left:pace', text: PROMPT, scope: 'session' }] }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const at = await $.clock.now()
      await update($, now, () => at)
      await update($, plan, () => null)
      await update($, startedAt, () => at)
      await update($, quote, () => null)
      await update($, waiting, () => null)
      isLateTold = false
      const usage = await $.session.usage().catch(() => null)
      // This reading can be old, so the pace is counted from the first one in the task.
      await update($, limit, old => (usage ? readLimit(usage.rateLimits) : old && { ...old, from: null }))
      tick ??= $.clock.every(1000, async () => {
        const t = await $.clock.now()
        await update($, now, () => t)
        const note = await readNote($)
        const usageNow = await read($, limit)
        const isClose = usageNow !== null && usageNow.used >= CLOSE
        if (note && usageNow && t >= (isClose ? closeToldUntil : paceToldUntil)) {
          paceToldUntil = usageNow.resetsAt
          if (isClose) closeToldUntil = usageNow.resetsAt
          await alert($, 'Close to your usage limit', `${note.text}.`)
        }
        const start = await read($, startedAt)
        const quoted = await read($, quote)
        if (isLateTold || start === null || quoted === null || (await read($, waiting))) return
        // The guess is often 2x off, so only well past that is worth an alert.
        if (t - start > quoted * 2 + ALERT_AFTER_MS) {
          isLateTold = true
          await alert($, 'Running well past the guess', `Quoted ${amount(quoted)}, now at ${clock(t - start)}.`)
        }
      })
    }

    return next(e)
  })

  on('tool.call', { tool: 'mcp__ccd_turn__update_plan' }, async ($, e, next) => {
    const answer = await next(e)
    if (e.agentId !== undefined || answer.deny !== undefined || answer.isError) return answer

    const usual = usualStep(await pastSteps($))
    const time = await $.clock.now()
    // While a prompt is open the task's clock stands still; resume() moves it on afterwards.
    const at = (await read($, waiting))?.since ?? time
    const turnAt = (await read($, startedAt)) ?? at
    const call = readCall(e as Record<string, unknown>)
    const before = await read($, earlier)
    const resumed = before && !call.items ? { ...before, startedAt: turnAt, lastDoneAt: turnAt, finished: 0, usualStep: usual } : null
    // A list that was sent replaces the earlier one, even when it is empty.
    if (call.items) await update($, earlier, () => null)
    await update($, now, () => time)
    await update($, plan, old => applyCall(old ?? resumed, call, turnAt, at, usual))
    const current = await read($, plan)
    // Null when this only closed the last step of an earlier list: too soon to quote.
    const ahead = current && remaining(current, at)
    if (ahead !== null) await update($, quote, old => old ?? at - turnAt + ahead)

    return answer
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      tick?.cancel()
      tick = undefined
      await resume($)
      const last = await read($, plan)
      // Null when the mod was loaded partway through the turn, so there is nothing to quote or learn from.
      const start = await read($, startedAt)
      const took = start === null ? e.durationMs : (await $.clock.now()) - start
      const quoted = start === null ? null : await read($, quote)
      await update($, startedAt, () => null)
      await update($, plan, () => null)
      if (last) await update($, earlier, () => last)

      // Claude leaves the last step open; more than one open means it stopped partway.
      const open = openSteps(last)
      const isDone = e.reason === 'answer' && open <= 1
      // A side question has no list of its own, so the unfinished one still counts.
      if (isDone && openSteps(last ?? (await read($, earlier))) <= 1) await send($)
      if (isDone && last && quoted !== null) await update($, receipt, () => ({ quote: quoted, took }))
      // The receipt before it would read as this task's result.
      else if (last || took >= ALERT_AFTER_MS) await update($, receipt, () => null)
      if (took >= ALERT_AFTER_MS && e.reason !== 'aborted') {
        const detail = isDone && last && quoted !== null ? receiptText(quoted, took) : `Worked for ${clock(took)}`
        await alert($, isDone ? 'Claude is done' : 'Claude stopped partway', detail)
      }
      const steps = last ? last.finished + open : 0
      if (isDone && start !== null && steps > 0) {
        // shortcut: two sessions saving at once can lose one sample; use ifVersion if that ever matters
        await $.store.set('stepMs', [...(await pastSteps($)), took / steps].slice(-50))
      }
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await inPanel($))) return next(e)

    const elements = $.ui.resolve(e)
    const { Box, Button, Progress, Text } = elements
    const { say, text, limitText, value, hasFollowUps } = await status($)

    return (
      <Box flexDirection="column">
        {say && <Text>{say}</Text>}
        <Box flexDirection="row" alignItems="center" gap={1}>
          <Text dimColor>{text}</Text>
          <Box flexGrow={1} />
          <Button key="move" plain dimColor label="Move to side" onPress={() => move($)} />
        </Box>
        {limitText && <Text color="warning">{limitText}</Text>}
        {value !== undefined && <Progress label="Task" value={value} />}
        {hasFollowUps && (await followUpButtons($, elements))}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANEL }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Button, Progress, Text } = elements
    const { say, text, limitText, value, hasFollowUps } = await status($)

    return (
      <Box flexDirection="column" gap={1}>
        {say && <Text bold>{say}</Text>}
        <Text>{text}</Text>
        {limitText && <Text color="warning">{limitText}</Text>}
        {value !== undefined && <Progress label="Task" value={value} />}
        {hasFollowUps && (await followUpButtons($, elements))}
        <Button key="move" label="Move above message box" onPress={() => move($)} />
      </Box>
    )
  })
}
