// Runs on Claude's events inside T3 Code and keeps one small file per chat for the bar to read.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buttonsFor, isSteps, next, stepsFor } from '../lib/state.mjs'

const thread = process.env.T3CODE_THREAD_ID ?? ''
if (!/^[\w-]{8,80}$/.test(thread)) process.exit(0)

const home = process.env.TIME_LEFT_T3_HOME ?? join(homedir(), '.time-left-t3')
const file = join(home, 'chats', `${thread}.json`)
const pace = join(home, 'steps.json')
const turns = join(home, 'turns.json')
const readJson = (path, or) => { try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return or } }
const writeJson = (path, value) => { const draft = `${path}.${process.pid}`; writeFileSync(draft, JSON.stringify(value)); renameSync(draft, path) }
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** Several tools can finish at once; only one may change the file at a time. */
function locked(work) {
  const lock = `${file}.lock`
  for (let i = 0; i < 100; i++) {
    try { mkdirSync(lock) } catch {
      try { if (Date.now() - statSync(lock).mtimeMs > 5000) rmSync(lock, { recursive: true, force: true }) } catch {}
      pause(20)
      continue
    }
    try { return work() } finally { rmSync(lock, { recursive: true, force: true }) }
  }
}

function openBar() {
  if (process.platform !== 'win32' || process.env.TIME_LEFT_T3_NO_BAR || existsSync(join(home, 'off'))) return
  // The bar touches this file every few seconds while it is open.
  try { if (Date.now() - statSync(join(home, 'bar.alive')).mtimeMs < 15_000) return } catch {}
  const script = join(dirname(fileURLToPath(import.meta.url)), '..', 'bar.ps1')
  // Through `start`, since PowerShell quits at once when it is opened detached, and a child that isn't dies with this hook.
  const line = `start "time-left" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -Sta -WindowStyle Hidden -File "${script}"`
  spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref()
}

try {
  const event = JSON.parse(readFileSync(0, 'utf8'))
  mkdirSync(dirname(file), { recursive: true })
  locked(() => {
    const history = readJson(pace, [])
    const { state, stepMs, turnMs } = next(readJson(file, null), event, Date.now(), history)
    if (state) writeJson(file, { ...state, thread, cli: process.env.T3CODE_CLI_PATH ?? '', steps: stepsFor(state), buttons: buttonsFor(state) })
    if (stepMs) writeJson(pace, [...history, Math.round(stepMs)].slice(-50))
    if (turnMs) writeJson(turns, [...readJson(turns, []), turnMs].slice(-200))
  })
  const say = more => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event.hook_event_name, ...more } }))
  if (event.hook_event_name === 'UserPromptSubmit' && !event.agent_id) openBar()
  // The step list only draws the bar, so it never needs to ask.
  if (event.hook_event_name === 'PreToolUse' && isSteps(event.tool_name)) say({ permissionDecision: 'allow', permissionDecisionReason: 'time-left-t3 step list' })
  if (event.hook_event_name === 'SessionStart') say({ additionalContext: 'The person sees a live time estimate worked out from the step list you keep with the set_steps tool (time-left-t3). For work of 3 or more steps, set the list first, and mark each step completed as soon as it is, alongside your next tool call, never several late at once. Skip it for quick answers, and do not mention it.' })
} catch {
  // The estimate is never worth stopping Claude for.
}
