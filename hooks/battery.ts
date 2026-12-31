import type { Battery } from '../types'

export const LOW = 15

/** Reads macOS's `pmset -g batt`; null on a computer with no battery. */
export function readBattery(output: string, old: Battery | null, at: number): Battery | null {
  const percent = Number(output.match(/InternalBattery.*?(\d+)%/s)?.[1] ?? NaN)
  if (Number.isNaN(percent)) return null
  const isPluggedIn = !output.includes("'Battery Power'")
  // Charging partway through would hide what the task used, so the count starts over.
  const from = old?.from && !old.isPluggedIn && !isPluggedIn && old.percent >= percent ? old.from : { percent, at }
  return { percent, isPluggedIn, from }
}

export const batteryUsed = (battery: Battery | null) => (battery && !battery.isPluggedIn ? battery.from.percent - battery.percent : 0)

/** What to say about the battery, or null while plugged in or barely touched. `ahead` is the time the task still needs. */
export function batteryNote(battery: Battery | null, now: number, ahead: number | null) {
  if (!battery || battery.isPluggedIn) return null
  const used = batteryUsed(battery)
  const text = `Battery ${battery.percent}%${used > 0 ? ` · this task used ${used}%` : ''}`
  const elapsed = now - battery.from.at
  // Readings move a point at a time, so a pace needs a few of them and some time.
  if (ahead !== null && used >= 3 && elapsed >= 60_000 && (battery.percent / used) * elapsed < ahead) {
    return { say: "Boss, your laptop's gonna quit before I do.", text: `${text} · may run out before this is done`, isWarning: true }
  }
  if (battery.percent <= LOW) return { say: "Boss, you got a charger? We're running on fumes.", text, isWarning: true }
  return used > 0 ? { text, isWarning: false } : null
}
