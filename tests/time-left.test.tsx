import { expect, mock, test } from 'claude-code/testing'
import { clock } from '../hooks/estimate'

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
    expect((await ui.find({ type: 'Text', text: /Step/ }))?.text).toBe('Step 1 of 4 · 0s elapsed · ~5 min left (likely 1–12)')
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  const text = async () => (await ui.find({ type: 'Text', text: /Step/ }))?.text

  for (let i = 0; i < 60; i++) await clock.advance(1000)
  expect(await text()).toBe('Step 1 of 4 · 1m 0s elapsed · ~4 min left (likely 1–10)')

  await $.tool.call({ tool: TOOL, advance: true } as never)
  expect(await text()).toBe('Step 2 of 4 · 1m 0s elapsed · ~3 min left (likely 1–9)')

  // A subagent's own plan is not this one.
  await $.tool.call({ tool: TOOL, advance: true, agentId: 'a' } as never)
  expect(await text()).toBe('Step 2 of 4 · 1m 0s elapsed · ~3 min left (likely 1–9)')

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
  expect(await shown()).toBe('Step 1 of 4 · 0s elapsed · ~5 min left (likely 1–12)')
  // Stopping early to ask something is not a finished task.
  for (let i = 0; i < 3; i++) await run('answer', [])
  expect(await shown()).toBe('Step 1 of 4 · 0s elapsed · ~5 min left (likely 1–12)')
  for (let i = 0; i < 3; i++) await run('answer')
  expect(await shown()).toBe('Step 1 of 4 · 0s elapsed · ~11 min left (likely 3–27)')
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
  expect(await text()).toBe('Step 1 of 3 · 8m 0s elapsed · ~5 min left (likely 1–13)')
  await end()

  // One slow step does not use up the time of steps not started.
  await start()
  await send({ items })
  await wait(600)
  expect(await text()).toBe('Step 1 of 4 · 10m 0s elapsed · ~4 min left (likely 1–9)')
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
  let isFailing = false
  let reply: object = {}
  let power = 'desktop, no battery'
  let free = ''
  on('process.run', (_: any, e: any) => ({ value: { exitCode: 0, stdout: JSON.stringify(e).includes('memorystatus_level') ? free : power, stderr: '' } }))
  on('tool.call', () => (isFailing ? { result: {}, isError: true, text: 'Exit code 1', ...reply } : { result: {}, ...reply }))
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
    /** Sets how much of the Mac's memory is free, as macOS prints it. */
    macFree: (output: string) => (free = output),
    charge: (percent: number, source = 'Battery') => (power = `Now drawing from '${source} Power'\n -InternalBattery-0 (id=1)\t${percent}%; discharging; 2:00 remaining present: true`),
    tool: async (tool: string, input: object = {}, fails = false, answer: object = {}) => {
      isFailing = fails
      reply = answer
      await $.tool.call({ tool, ...input })
      isFailing = false
      reply = {}
    },
    fill: (percent: number) => $.session.measure({ context: { window: 200000, percent }, rateLimits, changed: ['context'] }),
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
  expect(saved.get('settings')).toEqual({ jokes: false, alerts: false, battery: true, bars: true })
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
  expect(await says(/limit (\d|reached)/)).toBe(false)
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
  expect(await says(/limit (\d|reached)/)).toBe(false)
  await use(100)
  expect(await says(/limit (\d|reached)/)).toBe(true)
  // Nothing ticks between tasks, so a countdown would freeze.
  await end()
  expect(await says(/limit (\d|reached)/)).toBe(false)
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
  expect(await says(/limit (\d|reached)/)).toBe(false)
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

const buttons = async (ui: any) => {
  const found = []
  for (const key of ['finish', 'fix', 'tests', 'explain', 'recap', 'check', 'handoff']) if (await ui.find({ type: 'Button', key })) found.push(key)
  return found
}

test('the buttons change with what Claude just did', async ($, on) => {
  const { sent, start, send, end, tool, fill, mount } = job($, on)
  const ui = await mount()

  await start()
  await tool('Read')
  expect(await buttons(ui)).toEqual(['tests', 'explain', 'check'])
  await end()
  // It only read things, so there is nothing to test.
  expect(await buttons(ui)).toEqual(['recap', 'check'])

  await start()
  await tool('Edit')
  await tool('Bash', { command: 'cd app && npm test' }, true)
  expect(await buttons(ui)).toEqual(['fix', 'explain', 'check'])
  await ui.press({ key: 'fix' })
  await tool('Bash', { command: 'npx vitest run' })
  // The pick no longer fits, but can still be taken back.
  expect(await buttons(ui)).toEqual(['fix', 'explain', 'check'])
  await ui.press({ key: 'fix' })
  expect(await buttons(ui)).toEqual(['explain', 'check'])
  await tool('Write')
  expect(await buttons(ui)).toEqual(['tests', 'explain', 'check'])
  await fill(85)
  expect((await ui.find({ type: 'Text', text: /memory/ }))?.text).toBe('Chat memory 85% full')
  expect(await buttons(ui)).toEqual(['tests', 'explain', 'check', 'handoff'])
  await end()

  await start()
  await fill(10)
  await send({ items })
  await tool('Edit')
  await end()
  expect(await buttons(ui)).toEqual(['finish', 'tests', 'explain', 'check'])
  await ui.press({ key: 'finish' })
  await ui.press({ key: 'send' })
  expect(sent.map(message => message.text)).toEqual(['Carry on with the steps you have not finished yet.'])
  await ui.unmount()
})

test('a person can add and remove their own buttons', async ($, on) => {
  const { sent, saved, start, end, mount } = job($, on)
  const ui = await mount()
  const say = async (args: string) => ((await $.command.run({ command: 'time-left', args } as never)) as { text: string }).text

  expect(await say('add nothing here')).toMatch(/^Write it as/)
  expect(await say('add Commit it: Commit this, message: "done"')).toBe('Added the button "Commit it".')
  expect(saved.get('buttons')).toEqual([{ id: 'own:commit it', label: 'Commit it', text: 'Commit this, message: "done"' }])
  await start()
  await ui.press({ key: 'own:commit it' })
  await ui.press({ key: 'check' })
  await end()
  expect(sent[0].text).toMatch(/^1\. Double-check [^\n]*\n2\. Commit this, message: "done"$/)

  await say('add COMMIT IT: Something else')
  expect((saved.get('buttons') as unknown[]).length).toBe(1)
  for (let i = 0; i < 5; i++) await say(`add B${i}: x`)
  expect(await say('add B9: x')).toMatch(/already have 6/)
  expect(await say('remove nope')).toMatch(/^No button of yours is called "nope"\. You have: /)
  await ui.press({ key: 'own:b0' })
  expect(await say('remove b0')).toBe('Removed the button "B0".')
  expect(await ui.find({ type: 'Button', key: 'own:b0' })).toBe(undefined)

  // Damaged or missing saves leave the built-in buttons working.
  saved.set('buttons', [{ label: 5 }, null, { label: 'Ok', text: 'fine' }])
  await $.session.start({ cwd: '/', source: 'startup' } as never)
  expect(await ui.find({ type: 'Button', key: 'own:b1' })).toBe(undefined)
  await start()
  expect(await ui.find({ type: 'Button', key: 'own:ok' })).not.toBe(undefined)
  await ui.unmount()
})

test('counts the battery a task used, and warns once when it is low', async ($, on) => {
  const { alerts, start, send, end, wait, charge, mount } = job($, on)
  const ui = await mount()
  const says = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined

  charge(80)
  await start()
  await send({ items })
  await wait(5)
  expect(await says(/Battery \d/)).toBe(false)
  charge(78)
  await wait(60)
  expect(await says(/^Battery 78% · this task used 2%$/)).toBe(true)
  await send({ done: [1, 2, 3] })
  charge(77)
  await end()
  expect(await says(/ · used 3% battery$/)).toBe(true)

  charge(15)
  await start()
  await wait(125)
  expect(await says(/running on fumes/)).toBe(true)
  expect(alerts.filter(alert => alert.title === 'Battery is low').length).toBe(1)
  charge(16, 'AC')
  await wait(60)
  expect(await says(/Battery \d/)).toBe(false)

  charge(15)
  await wait(60)
  expect(await says(/^Battery 15%$/)).toBe(true)
  await $.command.run({ command: 'time-left', args: 'battery' } as never)
  await wait(61)
  expect(await says(/Battery \d/)).toBe(false)
  await end('aborted')
  await ui.unmount()
})

test('says when the battery may not last the task', async ($, on) => {
  const { alerts, start, send, wait, charge, mount } = job($, on)
  const ui = await mount()
  charge(26)
  await start()
  await wait(1)
  await send({ items: Array.from({ length: 20 }, () => items[1]) })
  charge(18)
  await wait(65)
  // 8 points a minute: 18 more last about 2 minutes, and over 20 are needed.
  expect((await ui.find({ type: 'Text', text: /^Battery/ }))?.text).toBe('Battery 18% · this task used 8% · may run out before this is done')
  expect(alerts.map(alert => alert.title)).toEqual(['Battery may not last'])
  await ui.unmount()
})

test('alerts once when Claude has waited on the person for a while', async ($, on) => {
  const { alerts, start, state, wait } = job($, on)
  await start()
  await state('waiting', 'permission prompt')
  await wait(5)
  await state('busy')
  await wait(20)
  expect(alerts.length).toBe(0)
  await state('waiting', 'permission prompt')
  await wait(300)
  expect(alerts.map(({ title, text }) => [title, text])).toEqual([['Claude is waiting on you', 'It needs your OK to go on.']])
  await state('busy')
  await state('waiting', 'input needed')
  await wait(12)
  expect(alerts[1].text).toBe('It has a question for you.')
})

test('tells how tests went only when it can', async ($, on) => {
  const { start, tool, mount } = job($, on)
  const ui = await mount()
  const after = async (command: string, fails = false, answer: object = {}, input: object = {}) => {
    await start()
    await tool('Edit')
    await tool('Bash', { command, ...input }, fails, answer)
    return (await buttons(ui)).find(key => key === 'fix' || key === 'tests') ?? 'passed'
  }

  expect(await after('CI=1 npx vitest run src/a.ts 2>&1')).toBe('passed')
  expect(await after('./gradlew test', true)).toBe('fix')
  expect(await after('python3 -m unittest', true)).toBe('fix')
  // A pipe hides the exit code, so only the summary counts.
  expect(await after('npm test 2>&1 | tail -20')).toBe('tests')
  expect(await after('npm test 2>&1 | tail -20', false, { text: 'Tests: 2 failed, 9 passed' })).toBe('fix')
  expect(await after('npm test 2>&1 | tail -20', false, { text: ' 9 pass\nTests: 0 failed, 9 passed' })).toBe('passed')
  expect(await after('npm test || true')).toBe('tests')
  expect(await after('npm test', false, {}, { run_in_background: true })).toBe('tests')
  // Stopped by the person, not failed.
  expect(await after('npm test', true, { text: 'Interrupted' })).toBe('tests')
  for (const command of ['npm install -D vitest', 'cat jest.config.js', 'which pytest', 'make test-data', 'git commit -m "npm test"']) expect(await after(command)).toBe('tests')
  // Many flags must not slow it down.
  expect(await after(`npm ${'--a '.repeat(5000)}x`)).toBe('tests')

  await start()
  await tool('Bash', { command: 'npm test' })
  await tool('Bash', { command: 'pytest', agentId: 'a' }, true)
  expect(await buttons(ui)).toEqual(['explain', 'check'])
  await ui.unmount()
})

test('a pick that is no longer true is not sent', async ($, on) => {
  const { sent, start, send, end, tool, mount } = job($, on)
  const ui = await mount()
  await start()
  await tool('Bash', { command: 'npm test' }, true)
  await ui.press({ key: 'fix' })
  await tool('Bash', { command: 'npm test' })
  await end()
  expect(sent.length).toBe(0)

  await start()
  await send({ items })
  await end()
  // Only the task list was used, and a side question comes between.
  expect(await buttons(ui)).toContain('finish')
  await start()
  await end()
  expect(await buttons(ui)).toContain('finish')
  await ui.press({ key: 'finish' })
  await start()
  await send({ done: [1, 2, 3, 4] })
  await end()
  expect(sent.length).toBe(0)
  await ui.unmount()
})

test('work through the terminal is not taken for reading', async ($, on) => {
  const { start, end, tool, fill, mount } = job($, on)
  const ui = await mount()
  await start()
  await tool('Bash', { command: 'ls' }, false, { isReadOnly: true })
  await end()
  expect(await buttons(ui)).toEqual(['recap', 'check'])
  await start()
  await tool('Bash', { command: 'git push' })
  await end()
  expect(await buttons(ui)).toEqual(['tests', 'explain', 'check'])
  await fill(92)
  expect((await ui.find({ type: 'Text', text: /memory/ }))?.text).toBe('Chat memory 92% full')
  await ui.unmount()
})

test('a changed button sends its new message, and odd ones are read right', async ($, on) => {
  const { sent, saved, start, end, mount } = job($, on)
  const ui = await mount()
  const say = async (args: string) => ((await $.command.run({ command: 'time-left', args } as never)) as { text: string }).text
  await say('add Ship: OLD')
  await start()
  await ui.press({ key: 'own:ship' })
  await say('add Ship: NEW')
  await end()
  expect(sent.map(({ text }) => text)).toEqual(['NEW'])
  expect(await say('add Commit: /commit')).toMatch(/cannot run a slash command/)
  expect(await say('add Check https://x.com page')).toMatch(/^Write it as/)
  expect(await say('add-on: x')).toMatch(/^Use \/time-left/)
  expect((saved.get('buttons') as unknown[]).length).toBe(1)
  await ui.unmount()
})

test('still warns at 15% after saying the battery may not last', async ($, on) => {
  const { alerts, start, send, wait, charge } = job($, on)
  charge(26)
  await start()
  await wait(1)
  await send({ items: Array.from({ length: 20 }, () => items[1]) })
  charge(18)
  await wait(65)
  charge(12)
  await wait(130)
  const power = alerts.filter(({ title }) => /Battery/.test(title))
  expect(power.map(({ title }) => title)).toEqual(['Battery may not last', 'Battery is low'])
  expect(power[0].key).toBe('time-left:battery')
})

test('bars show each reading, follow it, and can be switched off', async ($, on) => {
  const { saved, start, wait, use, fill, charge, macFree, mount } = job($, on)
  const ui = await mount()
  const say = (args: string) => $.command.run({ command: 'time-left', args } as never)
  const percents = async () => (await ui.findAll({ type: 'Text', text: /^\d+%$/ })).map((found: { text: string }) => found.text)
  expect(await percents()).toEqual([])

  macFree('18\n')
  charge(76)
  await start()
  await use(30)
  await fill(45)
  await wait(1)
  expect(await percents()).toEqual(['45%', '82%', '30%', '76%'])
  macFree('60\n')
  await wait(10)
  expect(await percents()).toEqual(['45%', '40%', '30%', '76%'])

  // A computer that is not a Mac answers with nothing useful.
  macFree('sysctl: unknown oid')
  await wait(10)
  expect(await percents()).toEqual(['45%', '30%', '76%'])

  await say('bars')
  expect(await percents()).toEqual([])
  expect((saved.get('settings') as { bars: boolean }).bars).toBe(false)
  await ui.unmount()
})

test('long times read in hours', () => {
  expect(clock(3_599_000)).toBe('59m 59s')
  expect(clock(462 * 60_000)).toBe('7h 42m')
})
