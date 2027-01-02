import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buttonsFor, next, stepsFor } from '../lib/state.mjs'

const root = new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')
const T0 = 1_000_000
const steps = (...status) => ({ hook_event_name: 'PostToolUse', tool_name: 'mcp__plugin_time-left-t3_steps__set_steps', tool_input: { steps: status.map((s, i) => ({ title: `s${i}`, status: s })) } })
const run = (...events) => events.reduce((state, [at, event]) => next(state, event, at).state, null)
const START = [T0, { hook_event_name: 'UserPromptSubmit', cwd: 'C:\\work\\shop' }]

test('a step list gives a quote and counts down', () => {
  const s = run(START, [T0 + 1000, steps('in_progress', 'pending', 'pending')])
  assert.equal(s.folder, 'shop')
  assert.equal(s.quote, 1000 + 209_000)
  const later = next(s, steps('completed', 'in_progress', 'pending'), T0 + 31_000).state
  assert.deepEqual([stepsFor(later).step, stepsFor(later).stepsLeft], [2, 2])
  assert.ok(stepsFor(later).perStep < 70_000)
  assert.equal(later.quote, s.quote)
})
test('waiting starts on a question and ends with the answer', () => {
  const s = run(START, [T0 + 5, { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion' }])
  assert.equal(s.waitingSince, T0 + 5)
  assert.equal(next(s, { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion' }, T0 + 9).state.waitingSince, null)
  assert.equal(next(s, { hook_event_name: 'Stop' }, T0 + 9).turnMs, undefined)
})
test('finishing records the turn and step length once', () => {
  const s = run(START, [T0, steps('pending', 'pending')], [T0 + 60_000, steps('completed', 'completed')])
  const end = next(s, { hook_event_name: 'Stop' }, T0 + 62_000)
  assert.deepEqual([end.turnMs, end.stepMs, end.state.doneAt], [62_000, 31_000, T0 + 62_000])
  const again = next(end.state, { hook_event_name: 'Stop' }, T0 + 90_000)
  assert.deepEqual([again.turnMs, again.stepMs, again.state.doneAt], [undefined, undefined, T0 + 62_000])
})
test('helpers and late events change nothing', () => {
  const s = run(START)
  assert.equal(next(s, { hook_event_name: 'Stop', agent_id: 'a' }, T0 + 9).state, s)
  const done = next(s, { hook_event_name: 'Stop' }, T0 + 9).state
  assert.equal(next(done, { hook_event_name: 'PermissionRequest' }, T0 + 10).state.waitingSince, null)
  assert.equal(next(null, { hook_event_name: 'Stop' }, T0).state, null)
})
test('buttons fit the work', () => {
  const labels = s => buttonsFor(s).map(b => b.label)
  const edited = run(START, [T0, { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: {} }])
  assert.deepEqual(labels(edited), ['TL;DR', 'Test it', 'You sure about that?'])
  const failed = next(edited, { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Exit code 1' }, T0).state
  assert.ok(labels(failed).includes('Fix it'))
  const partway = run(START, [T0, steps('completed', 'pending', 'pending')], [T0 + 9, { hook_event_name: 'Stop' }])
  assert.ok(labels(partway).includes('Keep going'))
})

const hook = (home, event, env = {}) => spawnSync(process.execPath, [join(root, 'hooks/event.mjs')], { input: JSON.stringify(event), encoding: 'utf8', env: { ...process.env, TIME_LEFT_T3_HOME: home, TIME_LEFT_T3_NO_BAR: '1', T3CODE_THREAD_ID: 'test-thread-1', ...env } })
test('the hook writes the chat file, and keeps no prompt text', () => {
  const home = mkdtempSync(join(tmpdir(), 'tl-'))
  const r = hook(home, { ...START[1], prompt: 'SECRET' })
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', ''])
  const text = readFileSync(join(home, 'chats/test-thread-1.json'), 'utf8')
  assert.ok(!text.includes('SECRET'))
  assert.match(hook(home, { hook_event_name: 'SessionStart' }).stdout, /set_steps/)
  assert.match(hook(home, { hook_event_name: 'PreToolUse', tool_name: 'mcp__x_steps__set_steps' }).stdout, /"allow"/)
  assert.equal(hook(home, { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion' }).stdout, '')
})
test('outside T3 Code it does nothing, and bad input never fails', () => {
  const home = join(tmpdir(), 'tl-none-' + process.pid)
  const r = hook(home, START[1], { T3CODE_THREAD_ID: '' })
  assert.deepEqual([r.status, r.stdout, existsSync(home)], [0, '', false])
  assert.equal(spawnSync(process.execPath, [join(root, 'hooks/event.mjs')], { input: 'x', env: { ...process.env, TIME_LEFT_T3_HOME: home, T3CODE_THREAD_ID: 'test-thread-1' } }).status, 0)
})
test('the step server answers, and offers nothing outside T3 Code', () => {
  const ask = id => { const r = execFileSync(process.execPath, [join(root, 'lib/steps-server.mjs')], { encoding: 'utf8', input: '{"id":1,"method":"initialize","params":{}}\n{"method":"notifications/initialized"}\n{"id":2,"method":"tools/list"}\n{"id":3,"method":"nope"}\n', env: { ...process.env, T3CODE_THREAD_ID: id } }); return r.trim().split('\n').map(l => JSON.parse(l)) }
  const inside = ask('abc')
  assert.equal(inside.length, 3)
  assert.equal(inside[1].result.tools[0].name, 'set_steps')
  assert.ok(inside[2].error)
  assert.equal(ask('')[1].result.tools.length, 0)
})
