import type { Battery, Limit } from '../types'
import { LOW } from './battery'
import { CLOSE } from './limit'

/** How full a chat is when Claude may soon sum it up to make room. */
export const NEARLY_FULL = 80
const MAC_FULL = 90

export type Meter = { label: string; percent: number; isWarning: boolean }

/** Reads macOS's `kern.memorystatus_level`, the percent of memory still free; null anywhere else. */
export function readMac(output: string): number | null {
  const free = /^\d+\s*$/.test(output) ? Number(output) : NaN
  return free <= 100 ? 100 - free : null
}

/** The bars to draw: only what has a reading. */
export function meters({ chat, mac, limit, battery, now }: { chat: number | null; mac: number | null; limit: Limit | null; battery: Battery | null; now: number }): Meter[] {
  const used = limit && limit.resetsAt > now ? limit.used : null
  return [
    { label: 'Chat memory', percent: chat, isWarning: (chat ?? 0) >= NEARLY_FULL },
    { label: 'Mac memory', percent: mac, isWarning: (mac ?? 0) >= MAC_FULL },
    { label: '5-hour limit', percent: used, isWarning: (used ?? 0) >= CLOSE },
    { label: 'Battery', percent: battery && battery.percent, isWarning: battery !== null && !battery.isPluggedIn && battery.percent <= LOW },
  ].flatMap(meter => (meter.percent === null ? [] : [{ ...meter, percent: Math.min(100, Math.max(0, Math.floor(meter.percent))) }]))
}
