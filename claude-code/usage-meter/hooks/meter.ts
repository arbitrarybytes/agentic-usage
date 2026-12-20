// The meter's arithmetic: pace, run-out, colour bands, captions and which
// alerts a reading calls for. No `$` here, so tests can call it directly.

import type { Limit, Reading } from '../types'

export type Band = 'green' | 'amber' | 'red'

export type Dial = {
  /** Which dial: `context`, or the limit's kind. */
  id: string
  label: string
  /** Whole percent used, 0 to 100 (more on an exceeded spend limit). */
  percent: number
  /** How far through the window the clock is, 0 to 100; absent for context. */
  pace?: number
  band: Band
  caption: string
  /** True when the caption warns (`out in …`, `limit reached`). */
  isWarning: boolean
}

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** How long each known window runs, in milliseconds. */
const WINDOWS: Record<string, number> = {
  five_hour: 5 * HOUR,
  seven_day: 7 * DAY,
}

const LABELS: Record<string, string> = {
  five_hour: '5-hour',
  seven_day: 'Weekly',
  spend_limit: 'Spend',
}

/** Points ahead of pace that turn a dial amber. */
export const AHEAD_AMBER = 10
/** Points ahead of pace that raise a toast. */
export const AHEAD_TOAST = 20
/** Share of the 5-hour limit one turn may use before a toast. */
export const TURN_TOAST = 3
/** Context share at which a heavy model's turns get a toast. */
export const HEAVY_CONTEXT = 40
/** Context share that gets a toast. */
export const CONTEXT_TOAST = 85

/** The models the meter calls heavy: their turns cost the most. */
export function isHeavy(model: string | undefined): boolean {
  return model !== undefined && /opus|fable/i.test(model)
}

export function modelName(model: string): string {
  const match = /opus|fable|sonnet|haiku/i.exec(model)
  if (match === null) return model
  const word = match[0].toLowerCase()

  return word.charAt(0).toUpperCase() + word.slice(1)
}

export function bandOf(percent: number, pace?: number): Band {
  if (percent >= 90) return 'red'
  if (percent >= 70) return 'amber'
  if (pace !== undefined && percent - pace >= AHEAD_AMBER) return 'amber'

  return 'green'
}

export function tokens(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`

  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
}

export function duration(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)

  if (days >= 1) return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`
  if (hours >= 10) return `${hours}h`
  if (hours >= 1) return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`

  return `${minutes}m`
}

/** Where a limit stands against its clock at `now`. */
export type Pace = {
  /** Percent of the window elapsed, 0 to 100. */
  pace: number
  /** Milliseconds until the window resets. */
  remaining: number
  /** Milliseconds until the limit runs out at the current rate, if it would. */
  runsOutIn?: number
}

export function paceOf(limit: Limit, now: number): Pace | undefined {
  const window = WINDOWS[limit.kind]
  if (window === undefined || limit.resetsAt === undefined) return undefined

  const resetsAt = Date.parse(limit.resetsAt)
  if (Number.isNaN(resetsAt)) return undefined

  const remaining = Math.max(0, resetsAt - now)
  const elapsed = Math.min(window, Math.max(0, window - remaining))
  const pace = (elapsed / window) * 100
  const used = limit.percentUsed

  // Too early in the window, or nothing used: a projection would be noise.
  if (elapsed < window * 0.02 || used <= 0 || used >= 100) return { pace, remaining }

  const runsOutIn = ((100 - used) * elapsed) / used

  return runsOutIn < remaining ? { pace, remaining, runsOutIn } : { pace, remaining }
}

export function contextDial(reading: Reading): Dial | undefined {
  const { context } = reading
  if (context.percent === undefined) return undefined

  const used = context.tokens === undefined ? '' : `${tokens(context.tokens)} of `

  return {
    id: 'context',
    label: 'Context',
    percent: context.percent,
    band: bandOf(context.percent),
    caption: `${used}${tokens(context.window)}`,
    isWarning: false,
  }
}

export function limitDial(limit: Limit, now: number): Dial {
  const percent = Math.round(limit.percentUsed)
  const label = LABELS[limit.kind] ?? limit.kind
  const pace = paceOf(limit, now)
  const resets = pace === undefined ? '' : `resets in ${duration(pace.remaining)}`

  if (limit.percentUsed >= 100) {
    return {
      id: limit.kind,
      label,
      percent,
      ...(pace && { pace: pace.pace }),
      band: 'red',
      caption: resets === '' ? 'limit reached' : `limit reached, ${resets}`,
      isWarning: true,
    }
  }

  const band = bandOf(percent, pace?.pace)

  if (pace?.runsOutIn !== undefined) {
    return {
      id: limit.kind,
      label,
      percent,
      pace: pace.pace,
      // Running out before the reset is always at least amber.
      band: band === 'green' ? 'amber' : band,
      caption: `out in ${duration(pace.runsOutIn)}`,
      isWarning: true,
    }
  }

  return {
    id: limit.kind,
    label,
    percent,
    ...(pace && { pace: pace.pace }),
    band,
    caption: resets,
    isWarning: false,
  }
}

/** The dials to draw, context first; none before the first figures. */
export function dialsOf(reading: Reading | null, now: number): Dial[] {
  if (reading === null) return []

  const context = contextDial(reading)
  const order = ['five_hour', 'seven_day']
  const limits = [...reading.limits].sort(
    (a, b) => rank(order, a.kind) - rank(order, b.kind),
  )

  return [...(context ? [context] : []), ...limits.map(l => limitDial(l, now))]
}

function rank(order: string[], kind: string): number {
  const i = order.indexOf(kind)

  return i === -1 ? order.length : i
}

/** A toast the reading calls for, keyed so it shows once. */
export type Alert = { key: string; text: string }

/**
 * The limit and context alerts a reading calls for. A key for a limit names
 * its reset, so each fires once per window; a context key is dropped (see
 * `staleKeys`) once the context falls back below its line.
 */
export function readingAlerts(reading: Reading, now: number): Alert[] {
  const alerts: Alert[] = []

  for (const limit of reading.limits) {
    const label = LABELS[limit.kind] ?? limit.kind
    const window = `${limit.kind}@${limit.resetsAt ?? ''}`
    const used = Math.round(limit.percentUsed)
    const pace = paceOf(limit, now)
    const resets = pace ? `; it resets in ${duration(pace.remaining)}` : ''

    for (const line of [90, 80]) {
      if (limit.percentUsed >= line) {
        alerts.push({
          key: `${window}:${line}`,
          text: `${label} limit at ${used}%${resets}.`,
        })
        break
      }
    }

    if (pace !== undefined && limit.percentUsed - pace.pace >= AHEAD_TOAST) {
      const out = pace.runsOutIn === undefined ? '' : `: out in ${duration(pace.runsOutIn)}`
      alerts.push({
        key: `${window}:ahead`,
        text: `${label} limit at ${used}% with ${Math.round(pace.pace)}% of the window gone${out}.`,
      })
    }
  }

  const percent = reading.context.percent
  if (percent !== undefined && percent >= CONTEXT_TOAST) {
    alerts.push({
      key: 'context:85',
      text: `Context at ${percent}%: Claude Code will compact soon. /compact now keeps what you choose.`,
    })
  }

  return alerts
}

/** Keys that no longer hold: a past window, a context back below its line. */
export function staleKeys(keys: string[], reading: Reading, now: number): string[] {
  const percent = reading.context.percent ?? 0

  return keys.filter(key => {
    if (key === 'context:85') return percent < CONTEXT_TOAST
    if (key === 'context:heavy') return percent < HEAVY_CONTEXT

    // `<kind>@<resetsAt>:<what>`; the ISO time holds colons of its own.
    const from = key.indexOf('@')
    const to = key.lastIndexOf(':')
    if (from === -1 || to <= from + 1) return false
    const resetsAt = Date.parse(key.slice(from + 1, to))

    return !Number.isNaN(resetsAt) && resetsAt <= now
  })
}

/** The 5-hour limit's percent in a reading, if it has one. */
export function fiveHour(reading: Reading | null): number | undefined {
  return reading?.limits.find(l => l.kind === 'five_hour')?.percentUsed
}
