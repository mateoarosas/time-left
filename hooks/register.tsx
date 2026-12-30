import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import { applyCall, clock, readCall, usualStep, view } from './estimate'
import type { Place } from '../types'

const PANEL = 'time-left'
const plan = atom({ plugin: 'time-left', key: 'plan' } as const, null)
/** The list from an earlier turn, which Claude may carry on without sending it again. */
const earlier = atom({ plugin: 'time-left', key: 'earlier' } as const, null)
const now = atom({ plugin: 'time-left', key: 'now' } as const, 0)
const startedAt = atom({ plugin: 'time-left', key: 'startedAt' } as const, null)
const lastMs = atom({ plugin: 'time-left', key: 'lastMs' } as const, null)
const place = atom({ plugin: 'time-left', key: 'place' } as const, 'above')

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

async function status($: EngineInterface): Promise<{ text: string; value?: number }> {
  const start = await read($, startedAt)
  if (start === null) {
    const last = await read($, lastMs)
    return { text: last === null ? 'Time left is on' : `Last task took ${clock(last)}` }
  }
  const current = await read($, plan)
  const at = await read($, now)
  return current ? view(current, at) : { text: `${clock(at - start)} elapsed · no steps to estimate from yet` }
}

export const register: Register = on => {
  let tick: Timer | undefined

  on('session.start', async ($, e, next) => {
    await update($, startedAt, () => null)
    await update($, plan, () => null)
    await update($, earlier, () => null)
    await $.command.register({ name: 'time-left', description: 'Move the time estimate: above the message box or in a side panel' })
    if ((await $.store.get('place')) === 'panel') {
      await update($, place, () => 'panel' as const)
      void $.ui.open({ id: PANEL, title: 'Time left' })
    }

    return next(e)
  })

  on('command.run', { command: 'time-left' }, async $ => ({
    text: (await move($)) === 'panel' ? 'Time left is now in a side panel.' : 'Time left is now above the message box.',
  }))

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
      tick ??= $.clock.every(1000, async () => {
        const t = await $.clock.now()
        await update($, now, () => t)
      })
    }

    return next(e)
  })

  on('tool.call', { tool: 'mcp__ccd_turn__update_plan' }, async ($, e, next) => {
    const answer = await next(e)
    if (e.agentId !== undefined || answer.deny !== undefined || answer.isError) return answer

    const usual = usualStep(await pastSteps($))
    const at = await $.clock.now()
    const turnAt = (await read($, startedAt)) ?? at
    const call = readCall(e as Record<string, unknown>)
    const before = await read($, earlier)
    const resumed = before && !call.items ? { ...before, startedAt: turnAt, lastDoneAt: turnAt, finished: 0, usualStep: usual } : null
    await update($, now, () => at)
    await update($, plan, old => applyCall(old ?? resumed, call, turnAt, at, usual))

    return answer
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      tick?.cancel()
      tick = undefined
      const last = await read($, plan)
      await update($, startedAt, () => null)
      await update($, plan, () => null)
      if (last) {
        await update($, earlier, () => last)
        // Claude leaves the last step open; more than one open means it stopped partway.
        const open = last.done.filter(isDone => !isDone).length
        const steps = last.finished + open
        if (e.reason === 'answer' && open <= 1 && steps > 0) {
          await update($, lastMs, () => e.durationMs)
          // shortcut: two sessions saving at once can lose one sample; use ifVersion if that ever matters
          await $.store.set('stepMs', [...(await pastSteps($)), e.durationMs / steps].slice(-50))
        }
      }
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await inPanel($))) return next(e)

    const { Box, Button, Progress, Text } = $.ui.resolve(e)
    const { text, value } = await status($)

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" alignItems="center" gap={1}>
          <Text dimColor>{text}</Text>
          <Box flexGrow={1} />
          <Button key="move" plain dimColor label="Move to side" onPress={() => move($)} />
        </Box>
        {value !== undefined && <Progress label="Task" value={value} />}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANEL }, async ($, e) => {
    const { Box, Button, Progress, Text } = $.ui.resolve(e)
    const { text, value } = await status($)

    return (
      <Box flexDirection="column" gap={1}>
        <Text>{text}</Text>
        {value !== undefined && <Progress label="Task" value={value} />}
        <Button key="move" label="Move above message box" onPress={() => move($)} />
      </Box>
    )
  })
}
