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

  const run = async (reason: string, done = [1, 2, 3]) => {
    await $.turn.start({ text: 'go', turnId: 't' })
    await $.tool.call({ tool: TOOL, items } as never)
    await $.tool.call({ tool: TOOL, done } as never)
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
  // Stopping early to ask something is not a finished task.
  for (let i = 0; i < 3; i++) await run('answer', [])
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

test('copes with lists that are continued, replaced, sent as text or out of range', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  mock.store(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', () => ({ result: {} }))
  const start = () => $.turn.start({ text: 'go', turnId: 't' })
  const send = (call: object) => $.tool.call({ tool: TOOL, ...call } as never)
  const end = () => $.turn.complete({ answer: '', durationMs: 1000, isAborted: false, turnId: 't', reason: 'answer' } as never)
  const wait = async (seconds: number) => { for (let i = 0; i < seconds; i++) await clock.advance(1000) }
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  const text = async () => (await ui.find({ type: 'Text' }))?.text

  // The next turn carries the list on without sending it again.
  await start()
  await send({ items })
  await end()
  await start()
  expect(await text()).toBe('0s elapsed · no steps to estimate from yet')
  await send({ advance: true })
  expect(await text()).toMatch(/^Step 2 of 4 /)
  await end()

  // Replacing the list keeps the pace of the steps already finished.
  await start()
  await send({ items: [...items, items[1]] })
  for (let i = 0; i < 4; i++) {
    await wait(120)
    await send({ advance: true })
  }
  await send({ items: items.slice(0, 3) })
  expect(await text()).toBe('Step 1 of 3 · 8m 0s elapsed · ~5 min left (likely 2–11)')
  await end()

  // One slow step does not use up the time of steps not started.
  await start()
  await send({ items })
  await wait(600)
  expect(await text()).toBe('Step 1 of 4 · 10m 0s elapsed · ~4 min left (likely 1–7)')
  await end()

  await start()
  await send({ items: JSON.stringify(items) })
  await send({ advance: 'false', start: 9 })
  expect(await text()).toMatch(/^Step 1 of 4 /)
  await send({ done: '[1]' })
  expect(await text()).toMatch(/^Step 2 of 4 /)
  await send({ items: items.map(item => ({ ...item, status: 'completed' })) })
  expect(await text()).toBe('Step 4 of 4 · 0s elapsed · wrapping up')
  await send({ items: [] })
  expect(await text()).toBe('0s elapsed · no steps to estimate from yet')
  await ui.unmount()
})

test('a store that fails still leaves a working line', async ($, on) => {
  mock.clock(on, { now: 1000 })
  on('store.get', () => { throw new Error('unreadable') })
  on('store.set', () => { throw new Error('disk full') })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', () => ({ result: {} }))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)

  await $.turn.start({ text: 'go', turnId: 't' })
  await $.tool.call({ tool: TOOL, items: items.slice(0, 1) } as never)
  expect((await ui.find({ type: 'Text' }))?.text).toMatch(/^Step 1 of 1 /)
  await $.turn.complete({ answer: '', durationMs: 5000, isAborted: false, turnId: 't', reason: 'answer' } as never)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('Last task took 5s')
  await ui.unmount()
})

test('says so when there is no side panel to move to', async ($, on) => {
  mock.store(on)
  on('ui.open', () => ({ value: { isPlaced: false, reason: 'none' } }) as never)
  on('ui.close', () => ({ value: undefined }) as never)
  on('ui.panes', () => ({ value: [] }) as never)
  const answer = await $.command.run({ command: 'time-left', args: '' } as never)
  expect((answer as { text?: string }).text).toBe('Time left is now above the message box.')
})
