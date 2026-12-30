import { expect, mock, test } from 'claude-code/testing'

const TOOL = 'mcp__ccd_turn__update_plan'
const BAND = {
  plugin: 'time-left',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const
const items = ['in_progress', 'pending', 'pending', 'pending'].map((status, i) => ({ content: `s${i}`, status }))

test('counts steps, ticks, estimates and clears', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  mock.store(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', () => ({ result: {} }))

  await $.turn.start({ text: 'go', turnId: 't' })
  await $.tool.call({ tool: TOOL, items } as never)

  for (const surface of ['desktop', 'terminal', 'mobile', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface } as never)
    expect((await ui.find({ type: 'Text', text: /Step/ }))?.text).toBe('Step 1 of 4 · 0s elapsed · ~5 min left (likely 2–10)')
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  const text = async () => (await ui.find({ type: 'Text', text: /Step/ }))?.text

  for (let i = 0; i < 60; i++) await clock.advance(1000)
  expect(await text()).toBe('Step 1 of 4 · 1m 0s elapsed · ~4 min left (likely 1–8)')

  await $.tool.call({ tool: TOOL, advance: true } as never)
  expect(await text()).toBe('Step 2 of 4 · 1m 0s elapsed · ~3 min left (likely 1–7)')

  // A subagent's own plan is not this one.
  await $.tool.call({ tool: TOOL, advance: true, agentId: 'a' } as never)
  expect(await text()).toBe('Step 2 of 4 · 1m 0s elapsed · ~3 min left (likely 1–7)')

  await $.tool.call({ tool: TOOL, done: [2, 3], start: 4 } as never)
  expect(await text()).toBe('Step 4 of 4 · 1m 0s elapsed · under a minute left')
  for (let i = 0; i < 60; i++) await clock.advance(1000)
  expect(await text()).toBe('Step 4 of 4 · 2m 0s elapsed · under a minute left')

  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never)
  expect(await text()).toBe(undefined)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('Last task took 0s')
  await ui.unmount()
})

test('learns the usual pace from finished tasks only', async ($, on) => {
  mock.clock(on, { now: 1000 })
  mock.store(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', () => ({ result: {} }))

  const run = async (reason: string) => {
    await $.turn.start({ text: 'go', turnId: 't' })
    await $.tool.call({ tool: TOOL, items } as never)
    await $.turn.complete({ answer: '', durationMs: 2_400_000, isAborted: reason === 'aborted', turnId: 't', reason } as never)
  }
  const shown = async () => {
    await $.turn.start({ text: 'go', turnId: 't' })
    await $.tool.call({ tool: TOOL, items } as never)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
    const text = (await ui.find({ type: 'Text', text: /Step/ }))?.text
    await ui.unmount()
    return text
  }

  for (let i = 0; i < 3; i++) await run('aborted')
  expect(await shown()).toBe('Step 1 of 4 · 0s elapsed · ~5 min left (likely 2–10)')
  for (let i = 0; i < 3; i++) await run('answer')
  expect(await shown()).toBe('Step 1 of 4 · 0s elapsed · ~40 min left (likely 20–80)')
})

test('moves to the panel and back, by button and by command', async ($, on) => {
  mock.clock(on, { now: 1000 })
  mock.store(on)
  const calls: string[] = []
  on('command.register', () => ({ value: { command: 'time-left' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  let isPlaced = false
  on('ui.open', () => (calls.push('open'), (isPlaced = true), { value: { isPlaced: true } }) as never)
  on('ui.close', () => (calls.push('close'), (isPlaced = false), { value: undefined }) as never)
  on('ui.panes', () => ({ value: [{ id: 'time-left', isPlaced }] }) as never)
  const PANE = { plugin: 'time-left', component: 'Pane', requestId: 'time-left', surface: 'desktop', props: { title: 'Time left', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } }

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const above = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  const shown = async () => (await above.find({ type: 'Text', text: /Time left is on/ })) !== undefined
  expect(await shown()).toBe(true)

  await above.press({ key: 'move' })
  expect(await shown()).toBe(false)
  const panel = await $.ui.mount(PANE as never)
  expect((await panel.find({ type: 'Text' }))?.text).toBe('Time left is on')

  await panel.press({ key: 'move' })
  expect(await shown()).toBe(true)

  await $.command.run({ command: 'time-left', args: '' } as never)
  expect(await shown()).toBe(false)
  expect(calls).toEqual(['open', 'close', 'open'])

  // Too narrow for a panel: the line stays above the message box.
  isPlaced = false
  const narrow = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  expect((await narrow.find({ type: 'Text' }))?.text).toBe('Time left is on')
  await narrow.unmount()
  await above.unmount()
  await panel.unmount()
})
