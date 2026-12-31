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
  expect((await ui.find({ type: 'Text', text: /Quoted/ }))?.text).toBe('Quoted about 5 min · took 2m 0s')
  await ui.unmount()
})

test('learns the usual pace from finished tasks only', async ($, on) => {
  const clock = mock.clock(on, { now: 1000 })
  mock.store(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', () => ({ result: {} }))

  const run = async (reason: string, done = [1, 2, 3]) => {
    await $.turn.start({ text: 'go', turnId: 't' })
    await $.tool.call({ tool: TOOL, items } as never)
    await $.tool.call({ tool: TOOL, done } as never)
    await clock.advance(640_000)
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: reason === 'aborted', turnId: 't', reason } as never)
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
  expect(await shown()).toBe('Step 1 of 4 · 0s elapsed · ~11 min left (likely 5–22)')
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
  const text = async () => (await ui.find({ type: 'Text', text: /elapsed/ }))?.text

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
  expect((await ui.find({ type: 'Text', text: /Step/ }))?.text).toMatch(/^Step 1 of 1 /)
  await $.turn.complete({ answer: '', durationMs: 5000, isAborted: false, turnId: 't', reason: 'answer' } as never)
  expect((await ui.find({ type: 'Text', text: /Quoted/ }))?.text).toBe('Quoted about 1 min · took 0s')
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

/** A session whose clock, alerts and follow-up messages the test can see. */
function job($: any, on: any) {
  const clock = mock.clock(on, { now: 1000 })
  const sent: any[] = []
  const alerts: any[] = []
  const saved = new Map<string, unknown>()
  on('store.get', (_: any, e: any) => ({ value: saved.get(e.key) }))
  on('store.set', (_: any, e: any) => (saved.set(e.key, e.value), { value: undefined }))
  let hold = Promise.resolve()
  let rateLimits: any[] = []
  on('session.usage', () => ({ value: { startedAt: 0, context: {}, rateLimits } }))
  on('session.measure', (_: any, e: any) => ({ changed: e.changed }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'time-left' } }))
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  on('session.state', (_: any, e: any) => e)
  on('tool.call', () => ({ result: {} }))
  on('prompt.submit', async (_: any, e: any) => (sent.push(e), await hold, { text: e.text }))
  on('session.end', (_: any, e: any) => e)
  on('ui.notify', (_: any, e: any) => (alerts.push(e), { value: { isSent: true, channel: 'client' } }))
  return {
    sent,
    alerts,
    saved,
    /** Sets the 5-hour window and tells the mod, as the engine does. */
    use: (percentUsed: number, resetsAt = '1970-01-01T02:00:00Z') => {
      rateLimits = [{ kind: 'five_hour', percentUsed, resetsAt }]
      return $.session.measure({ context: {}, rateLimits, changed: ['rateLimits'] })
    },
    /** Leaves messages on their way until the returned function is called. */
    holdMessages: () => { let release = () => {}; hold = new Promise(done => (release = done)); return () => release() },
    start: () => $.turn.start({ text: 'go', turnId: 't' }),
    send: (call: object) => $.tool.call({ tool: TOOL, ...call }),
    end: (reason = 'answer') => $.turn.complete({ answer: '', durationMs: 1, isAborted: reason === 'aborted', turnId: 't', reason }),
    wait: async (seconds: number) => { for (let i = 0; i < seconds; i++) await clock.advance(1000) },
    state: (status: string, waitingFor?: string) => $.session.state({ status, ...(waitingFor && { waitingFor }) }),
    mount: () => $.ui.mount({ ...BAND, surface: 'desktop' }),
  }
}

test('talks like a contractor, and /time-left jokes stops it', async ($, on) => {
  const { start, send, end, wait, mount } = job($, on)
  const ui = await mount()
  const says = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined

  await start()
  expect(await says(/^Let me see what/)).toBe(true)
  await send({ items })
  expect(await says(/^Should be about 5 min, boss\.$/)).toBe(true)
  await wait(281)
  expect(await says(/^Running a bit behind/)).toBe(true)
  await wait(120)
  expect(await says(/^Found something behind the wall/)).toBe(true)
  await send({ done: [1, 2, 3] })
  await end()
  expect(await says(/^All done\. Let's not talk/)).toBe(true)
  expect(await says(/^Quoted about 5 min · took 6m 41s$/)).toBe(true)

  await $.command.run({ command: 'time-left', args: 'jokes' } as never)
  expect(await says(/All done/)).toBe(false)
  expect(await says(/^Quoted about 5 min/)).toBe(true)
  await ui.unmount()
})

test('time spent waiting on the person is shown and not held against Claude', async ($, on) => {
  const { start, send, end, wait, state, mount } = job($, on)
  const ui = await mount()
  const has = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined

  await start()
  await send({ items })
  await wait(60)
  await state('waiting', 'permission prompt')
  await wait(600)
  expect(await has(/Need your OK/)).toBe(true)
  expect(await has(/^Waiting on you for 10m 0s$/)).toBe(true)
  await state('busy')
  await wait(1)
  expect(await has(/^Step 1 of 4 · 1m 1s elapsed/)).toBe(true)
  await send({ done: [1, 2, 3] })
  await state('waiting', 'input needed')
  await wait(60)
  expect(await has(/^Got a question/)).toBe(true)
  await end()
  expect(await has(/took 1m 1s$/)).toBe(true)
  await ui.unmount()
})

test('follow-ups wait until Claude is really done, go once as one message, and can be taken back', async ($, on) => {
  const { sent, alerts, start, send, end, wait, mount } = job($, on)
  const ui = await mount()

  await start()
  await send({ items })
  await wait(90)
  await ui.press({ key: 'tests' })
  await ui.press({ key: 'tests' })
  await ui.press({ key: 'check' })
  await ui.press({ key: 'explain' })
  expect(await ui.find({ type: 'Button', key: 'send' })).toBe(undefined)
  expect(sent.length).toBe(0)
  await end()
  // Three steps still open: Claude stopped partway, so the message is held.
  expect(sent.length).toBe(0)
  expect(alerts.map(alert => alert.title)).toEqual(['Claude stopped partway'])

  await start()
  await send({ done: [1, 2, 3] })
  await end()
  expect(sent.length).toBe(1)
  expect(sent[0].text).toMatch(/^1\. Explain .*\n2\. Double-check /)

  await start()
  await end()
  expect(sent.length).toBe(1)
  // With nothing running, picking waits for Send.
  await ui.press({ key: 'tests' })
  expect(sent.length).toBe(1)
  await ui.press({ key: 'send' })
  expect(sent.length).toBe(2)
  expect(sent[1].text).toMatch(/^Run the tests/)
  expect(await ui.find({ type: 'Button', key: 'send' })).toBe(undefined)
  await ui.unmount()
})

test('alerts when done or far past the guess, once each, and can be switched off', async ($, on) => {
  const { alerts, start, send, end, wait } = job($, on)
  const titles = () => alerts.map(alert => alert.title)

  await start()
  await send({ items })
  await wait(700)
  expect(titles()).toEqual(['Running well past the guess'])
  await send({ done: [1, 2, 3] })
  await end()
  expect(titles()).toEqual(['Running well past the guess', 'Claude is done'])
  expect(alerts[1].text).toBe('Quoted about 5 min · took 11m 40s')

  await start()
  await wait(20)
  await end()
  await start()
  await wait(90)
  await end('aborted')
  expect(alerts.length).toBe(2)

  await $.command.run({ command: 'time-left', args: 'alerts' } as never)
  await start()
  await wait(90)
  await end()
  expect(alerts.length).toBe(2)
})

test('a mod loaded partway through a turn reports the real time and learns nothing', async ($, on) => {
  const { alerts, saved, start, send, wait, mount } = job($, on)
  const ui = await mount()

  await start()
  await $.session.start({ cwd: '/', source: 'startup' } as never)
  await send({ items })
  await wait(90)
  await send({ done: [1, 2, 3] })
  await $.turn.complete({ answer: '', durationMs: 90_000, isAborted: false, turnId: 't', reason: 'answer' } as never)
  expect(alerts.map(alert => alert.text)).toEqual(['Worked for 1m 30s'])
  expect(await ui.find({ type: 'Text', text: /^Quoted/ })).toBe(undefined)
  expect(saved.has('stepMs')).toBe(false)
  await ui.unmount()
})

test('closing an earlier list does not count as the quote', async ($, on) => {
  const { start, send, end, wait, mount } = job($, on)
  const ui = await mount()

  await start()
  await send({ items })
  await send({ done: [1, 2, 3] })
  await end()
  await start()
  await wait(5)
  await send({ advance: true })
  await wait(2)
  await send({ items })
  await wait(1)
  expect((await ui.find({ type: 'Text', text: /boss/ }))?.text).toMatch(/^Should be about \d+ min, boss\.$/)
  await ui.unmount()
})

test('a step finished while a prompt is open does not count the wait', async ($, on) => {
  const { start, send, wait, state, mount } = job($, on)
  const ui = await mount()
  const line = async () => (await ui.find({ type: 'Text', text: /^Step/ }))?.text

  await start()
  await send({ items })
  await wait(60)
  await state('waiting', 'permission prompt')
  await wait(600)
  await send({ advance: true })
  await state('busy')
  await wait(1)
  expect(await line()).toMatch(/^Step 2 of 4 · 1m 1s elapsed · ~[2-4] min left/)
  await ui.unmount()
})

test('a held message stays in sight, outlasts a side question and never crosses /clear', async ($, on) => {
  const { sent, start, send, end, mount } = job($, on)
  const ui = await mount()

  await start()
  await send({ items })
  await ui.press({ key: 'tests' })
  await end()
  expect((await ui.find({ type: 'Button', key: 'tests' }))?.props.label).toBe('✓ Run the tests')
  await start()
  await end()
  expect(sent.length).toBe(0)
  await $.session.end({ reason: 'clear', sessionId: 's' } as never)
  await start()
  await end()
  expect(sent.length).toBe(0)
  await ui.unmount()
})

test('pressing Send twice sends one message', async ($, on) => {
  const { sent, holdMessages, mount, start, send, end } = job($, on)
  const ui = await mount()
  await start()
  await send({ items: items.slice(0, 1) })
  await end()
  const release = holdMessages()
  await ui.press({ key: 'tests' })
  await Promise.all([ui.press({ key: 'send' }), ui.press({ key: 'send' })])
  expect(sent.length).toBe(1)
  // A new pick is a new message, even while the first is on its way.
  await ui.press({ key: 'explain' })
  await ui.press({ key: 'send' })
  expect(sent.map(message => message.text.slice(0, 7))).toEqual(['Run the', 'Explain'])
  release()
  await ui.unmount()
})

test('a long task alerts even when a follow-up goes next, and settings saved elsewhere are kept', async ($, on) => {
  const { sent, alerts, saved, start, send, end, wait, mount } = job($, on)
  const ui = await mount()
  await start()
  await send({ items })
  await ui.press({ key: 'explain' })
  await wait(90)
  await send({ done: [1, 2, 3] })
  await end()
  expect([sent.length, alerts.length]).toEqual([1, 1])

  saved.set('settings', { jokes: true, alerts: false })
  await $.command.run({ command: 'time-left', args: 'jokes' } as never)
  expect(saved.get('settings')).toEqual({ jokes: false, alerts: false })
  await ui.unmount()
})

test('warns once when the 5-hour limit is close, and forgets it after the reset', async ($, on) => {
  const { alerts, start, send, end, wait, use, mount } = job($, on)
  const ui = await mount()
  const says = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined

  await start()
  await send({ items })
  await use(89)
  await wait(2)
  expect(await says(/limit/)).toBe(false)
  await use(92.5)
  await wait(3)
  expect(await says(/^Boss, I'm almost out of hours\.$/)).toBe(true)
  expect(await says(/^5-hour limit 92% used · resets in 2h 0m$/)).toBe(true)
  await use(100)
  await wait(3)
  expect(await says(/^5-hour limit reached/)).toBe(true)
  expect(alerts.map(alert => alert.title)).toEqual(['Close to your usage limit'])

  await $.command.run({ command: 'time-left', args: 'jokes' } as never)
  expect(await says(/boss/i)).toBe(false)
  expect(await says(/^5-hour limit reached/)).toBe(true)
  await use(100, '1970-01-01T00:00:01Z')
  expect(await says(/limit/)).toBe(false)
  await use(100)
  expect(await says(/limit/)).toBe(true)
  // Nothing ticks between tasks, so a countdown would freeze.
  await end()
  expect(await says(/limit/)).toBe(false)
  await ui.unmount()
})

test('says when a task may outlast the limit, from how fast this one uses it', async ($, on) => {
  const { start, send, wait, use, mount } = job($, on)
  const ui = await mount()
  const says = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined

  await start()
  await use(70)
  await send({ items })
  await wait(60)
  await use(72)
  expect(await says(/limit/)).toBe(false)
  // 10 points a minute: 20 more last 2 minutes, and about 4 are needed.
  await use(80)
  expect(await says(/^5-hour limit 80% used · may run out before this is done/)).toBe(true)
  // The window resets before it could run out.
  await use(80, '1970-01-01T00:02:00Z')
  expect(await says(/may run out/)).toBe(false)
  await ui.unmount()
})

test('counts the pace from this task only, and starts over with a new window', async ($, on) => {
  const { alerts, start, send, end, wait, use, state, mount } = job($, on)
  const ui = await mount()
  const mayRunOut = async () => (await ui.find({ type: 'Text', text: /may run out/ })) !== undefined
  const LATER = '1970-01-01T09:00:00Z'

  // Other sessions used 30 points while this one sat idle.
  await use(40, LATER)
  await start()
  await send({ items })
  await wait(30)
  await use(70, LATER)
  await wait(40)
  expect(await mayRunOut()).toBe(false)
  await end('aborted')

  // The window resets partway through a long task.
  await start()
  await use(30, '1970-01-01T00:20:00Z')
  await send({ items: Array.from({ length: 20 }, () => items[1]) })
  await wait(1200)
  await use(40, LATER)
  await wait(120)
  await use(80, LATER)
  await wait(1)
  expect(await mayRunOut()).toBe(true)

  // Waiting on the person does not slow the pace.
  await state('waiting', 'permission')
  await wait(600)
  expect(await mayRunOut()).toBe(true)
  await state('busy')
  await wait(1)
  expect(await mayRunOut()).toBe(true)

  // The rough guess does not use up the warning at 90%.
  await use(95, LATER)
  await wait(2)
  expect(alerts.filter(alert => /usage limit/.test(alert.title)).length).toBe(2)
  await ui.unmount()
})

test('a task that stops partway does not show the receipt before it', async ($, on) => {
  const { start, send, end, mount } = job($, on)
  const ui = await mount()
  const hasReceipt = async () => (await ui.find({ type: 'Text', text: /^Quoted/ })) !== undefined
  await start()
  await send({ items })
  await send({ done: [1, 2, 3] })
  await end()
  await start()
  await end()
  expect(await hasReceipt()).toBe(true)
  await start()
  await send({ items })
  await end('error')
  expect(await hasReceipt()).toBe(false)
  await ui.unmount()
})

test('a list Claude clears no longer holds a message back', async ($, on) => {
  const { sent, start, send, end, mount } = job($, on)
  const ui = await mount()
  await start()
  await send({ items })
  await ui.press({ key: 'tests' })
  await end()
  await start()
  await send({ items: [] })
  await end()
  expect(sent.length).toBe(1)
  await ui.unmount()
})
