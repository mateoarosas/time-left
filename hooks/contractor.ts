import type { Receipt } from '../types'
import { clock } from './estimate'

const LATE = [
  'Running a bit behind, boss. Traffic.',
  'Found something behind the wall. Gonna need a bit longer.',
  'Whoever worked on this before me, I tell ya.',
  'Just gotta run back to the truck.',
  'Almost done. For real this time.',
]
const EXCUSE_MS = 120_000

export function amount(ms: number) {
  const minutes = Math.round(ms / 60000)
  return minutes < 1 ? 'under a minute' : `about ${minutes} min`
}

export function working(quote: number | null, elapsed: number, stepsLeft: number) {
  if (quote === null) return "Let me see what we're working with."
  if (elapsed > quote) return LATE[Math.floor((elapsed - quote) / EXCUSE_MS) % LATE.length]!
  return stepsLeft <= 1 ? 'Just cleaning up, boss.' : `Should be ${amount(quote)}, boss.`
}

export function waiting(on: string) {
  return on === 'permission prompt' || on === 'sandbox request' ? "I'm just standing here, boss. Need your OK." : 'Got a question for you, boss.'
}

export function finished(quote: number, took: number) {
  if (took > quote * 1.25) return "All done. Let's not talk about the time."
  return took < quote * 0.75 ? "Done early. Don't get used to it." : 'Right on time. Write that down.'
}

export const receipt = ({ quote, took, battery }: Receipt) =>
  `Quoted ${amount(quote)} · took ${clock(took)}${battery ? ` · used ${battery}% battery` : ''}`
