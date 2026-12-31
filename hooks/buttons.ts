import type { Button, Work } from '../types'

/** In the order Claude should do them. */
const ALL: Record<string, Omit<Button, 'id'>> = {
  finish: { label: 'Finish the rest', text: 'Carry on with the steps you have not finished yet.' },
  fix: { label: 'Fix the failing tests', text: 'If any tests are still failing, find out why, fix the cause rather than the test, and run them again.' },
  tests: {
    label: 'Run the tests',
    text: 'Run the tests that cover what you just changed and tell me the results. If there are none, say so instead of writing any.',
  },
  explain: { label: 'What changed?', text: 'Explain what you just changed, in plain language and a few sentences.' },
  recap: { label: 'Short version?', text: 'Sum up what you found in plain language and a few sentences.' },
  check: {
    label: 'You sure about that?',
    text: 'Double-check the work you just did. Look for anything unfinished, untested, or claimed but not verified, and tell me what you find before changing anything.',
  },
  handoff: {
    label: 'Save our place',
    text: 'Write a short handoff note in HANDOFF.md, so a new chat can carry on from here: what is done, what is left, and anything not checked yet.',
  },
}

export const NO_WORK: Work = { hasTools: false, hasEdits: false, tests: null }

const RUNNER = String.raw`(?:(?:npx|bunx|pnpm exec|yarn|uv run|poetry run|bundle exec|python3? -m) +)?(?:\S*/)?(?:jest|vitest(?: run)?|pytest|unittest|rspec|phpunit|playwright test|node --test|(?:npm|pnpm|yarn|bun|deno|go|cargo|swift|dotnet|mix|gradlew?|mvn|make)(?: --?\S+(?: [^-\s]\S*)??)*(?: run)? (?:test|t)(?::\S+)?|xcodebuild .*\btest)`
/** A test tool being run, not only named. */
const RUNS_TESTS = new RegExp(String.raw`(?:^|&&|\|\||[;|\n(])\s*(?:\w+=\S* +)*${RUNNER}(?=\s|[;|&)]|$)`)
/** Nothing after it can hide how the tests went. */
const ENDS_IN_TESTS = new RegExp(RUNS_TESTS.source + String.raw`(?:[^|;&\n]|\d?>&\d)*$`)

type Call = { tool: string; command?: unknown; run_in_background?: unknown; agentId?: unknown }
type Answer = { isError?: boolean; isReadOnly?: boolean; text?: string }

/** Null when the result cannot be told, so nothing is claimed about it. */
function testResult(call: Call & { command: string }, { isError, text = '' }: Answer): Work['tests'] {
  if (call.run_in_background === true) return null
  if (ENDS_IN_TESTS.test(call.command)) return isError ? (text.startsWith('Exit code') ? 'failed' : null) : 'passed'
  // Piped or followed by something else, the exit code is not the tests' own; the summary may still say.
  if (/\b[1-9]\d* (failed|failing|failures?)\b/i.test(text)) return 'failed'
  return !isError && /\b[1-9]\d* (passed|passing)\b/i.test(text) ? 'passed' : null
}

/** Follows what Claude does, so the buttons can fit it. */
export function withTool(work: Work, call: Call, answer: Answer): Work {
  const { tool, command } = call
  if (tool === 'Edit' || tool === 'Write' || tool === 'NotebookEdit') {
    // An edit makes the last test run out of date.
    return answer.isError ? { ...work, hasTools: true } : { hasTools: true, hasEdits: true, tests: null }
  }
  if (tool === 'Bash' && typeof command === 'string' && RUNS_TESTS.test(command)) {
    // A subagent's test run says nothing about the main chat's work.
    return { ...work, hasTools: true, tests: call.agentId === undefined ? testResult({ ...call, command }, answer) : work.tests }
  }
  const isChange = (tool === 'Bash' || tool.startsWith('mcp__')) && !answer.isError && !answer.isReadOnly
  return { ...work, hasTools: true, hasEdits: work.hasEdits || isChange }
}

/** Drops what is no longer true by the time Claude is done. */
export const stillFits = (work: Work) => ({ id }: Button) => id !== 'finish' && !(id === 'fix' && work.tests === 'passed')

/** Which buttons fit right now. */
export function suggest(work: Work, now: { isWorking: boolean; isPartway: boolean; isRunningOut: boolean }): Button[] {
  // While Claude works it may still edit something, so only finished work counts as reading alone.
  const isReading = !now.isWorking && work.hasTools && !work.hasEdits && work.tests === null
  const ids = [
    now.isRunningOut && 'handoff',
    now.isPartway && 'finish',
    work.tests === 'failed' ? 'fix' : work.tests === null && !isReading && 'tests',
    isReading ? 'recap' : 'explain',
    'check',
  ]
  return ids.filter(id => typeof id === 'string').map(id => ({ id, ...ALL[id]! }))
}

/** One message for everything chosen, so Claude answers it all in one go. */
export function message(picks: readonly Button[]) {
  const order = Object.keys(ALL)
  // The person's own buttons go last, in the order picked.
  const rank = ({ id }: Button) => (id in ALL ? order.indexOf(id) : order.length)
  const chosen = [...picks].sort((a, b) => rank(a) - rank(b))
  return chosen.length > 1 ? chosen.map(({ text }, i) => `${i + 1}. ${text}`).join('\n') : (chosen[0]?.text ?? '')
}

export const MOST_OWN = 6

/** Reads `Label: message`; null when either half is missing. */
export function readOwn(typed: string): Button | null {
  // Not the colon of a web address.
  const at = typed.search(/:(?!\/\/)/)
  const label = typed.slice(0, at).trim()
  const text = typed.slice(at + 1).trim()
  return at > 0 && label && label.length <= 30 && text ? { id: `own:${label.toLowerCase()}`, label, text } : null
}

/** What was saved may come from an older version, or be damaged. */
export function savedOwn(saved: unknown): Button[] {
  if (!Array.isArray(saved)) return []
  return saved.flatMap(item => (typeof item?.label === 'string' && typeof item?.text === 'string' ? (readOwn(`${item.label}:${item.text}`) ?? []) : [])).slice(0, MOST_OWN)
}
