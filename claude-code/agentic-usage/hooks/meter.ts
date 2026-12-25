// The meter's arithmetic: pace, run-out, colour bands, text parts and which
// alerts a reading calls for. No `$` here, so tests can call it directly.

import type { Limit, Reading } from '../types'

export type Band = 'green' | 'amber' | 'red'

/** How the band draws: see the `layout` option in the manifest. */
export type Layout = 'full' | 'compact' | 'mini' | 'grouped' | 'text'

const LAYOUTS: readonly Layout[] = ['compact', 'mini', 'grouped', 'full', 'text']

/** One piece of a dial's text; a warning piece takes the band colour. */
export type Part = { text: string; isWarning: boolean }

/** A line beside a dial: `4h 47m` strong, then `to reset`. */
export type Line = { strong: string; rest?: string; isWarning?: boolean }

export type Dial = {
  /** Which dial: `context`, or the limit's kind. */
  id: string
  label: string
  /** The label the one-row layouts write. */
  short: string
  /** Whole percent used, 0 to 100 (more on an exceeded spend limit). */
  percent: number
  /** How far through the window the clock is, 0 to 100; absent for context. */
  pace?: number
  band: Band
  /** Context only: the tokens used of the window. */
  detail?: string
  /** When the limit's window resets, or that it has. */
  resets?: string
  /** The estimate of when the limit runs out, if before the reset. */
  runsOut?: string
  /** The dial's text as short lines, each led by the figure to highlight. */
  lines: Line[]
  /** True at 100% or more. */
  isFull: boolean
  /** Every part of the dial's text in one sentence. */
  caption: string
  /** True when the caption warns (`runs out …`, `limit reached`). */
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

const SHORT_LABELS: Record<string, string> = {
  five_hour: '5h',
  seven_day: 'Week',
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

/** Milliseconds until the limit's reset, negative once past; absent if unknown. */
function untilReset(limit: Limit, now: number): number | undefined {
  if (limit.resetsAt === undefined) return undefined
  const resetsAt = Date.parse(limit.resetsAt)

  return Number.isNaN(resetsAt) ? undefined : resetsAt - now
}

/** True once the window has reset: the measured percent no longer holds. */
function isPast(limit: Limit, now: number): boolean {
  const left = untilReset(limit, now)

  return left !== undefined && left <= 0
}

export function paceOf(limit: Limit, now: number): Pace | undefined {
  const window = WINDOWS[limit.kind]
  const left = untilReset(limit, now)
  if (window === undefined || left === undefined) return undefined

  const remaining = Math.max(0, left)
  const elapsed = Math.min(window, Math.max(0, window - remaining))
  const pace = (elapsed / window) * 100
  const used = limit.percentUsed

  // Too early in the window, or nothing used: a projection would be noise.
  if (elapsed < window * 0.02 || used <= 0 || used >= 100) return { pace, remaining }

  const runsOutIn = ((100 - used) * elapsed) / used

  return runsOutIn < remaining ? { pace, remaining, runsOutIn } : { pace, remaining }
}

/** The pieces of a dial's text, in the order a layout writes them. */
export function partsOf(dial: Omit<Dial, 'caption'>, layout: Layout): Part[] {
  const parts: Part[] = []
  const add = (text: string | undefined, isWarning: boolean) => {
    if (text !== undefined) parts.push({ text, isWarning })
  }

  if (layout === 'full') add(dial.detail, false)
  add(dial.isFull ? 'limit reached' : undefined, true)
  add(dial.resets, false)
  add(dial.runsOut, true)

  return parts
}

/** The layout an option value names; `compact` for anything else. */
export function layoutOf(value: unknown): Layout {
  const named = LAYOUTS.find(layout => layout === value)

  return named ?? 'compact'
}

/**
 * How the `grouped` layout words a limit's text: 0 as written, 1 as
 * `resets 1h 50m · out ~42m`.
 */
export type Wording = 0 | 1

export function wordingOf(text: string, wording: Wording): string {
  if (wording === 0) return text

  return text.replace(/^resets in /, 'resets ').replace(/^runs out in /, 'out ')
}

/** Cells of each limit's bar in the one-row layouts. */
export const SHORT_BAR = 5
/** Columns between two dials on a terminal row. */
export const DIAL_GAP = 3

/** The cells a bar of `cells` cells fills at `percent`. */
export function filledCells(percent: number, cells: number): number {
  return Math.min(cells, Math.ceil((percent * cells) / 100))
}

function groupedParts(dial: Dial, wording: Wording): Part[] {
  return partsOf(dial, 'grouped').map(p => ({ ...p, text: wordingOf(p.text, wording) }))
}

/** Columns the terminal row of limit dials takes. */
export function groupWidth(limits: Dial[], wording: Wording): number {
  const widths = limits.map(dial => {
    const text = groupedParts(dial, wording).map(p => p.text).join(' · ')
    const head = `${dial.short} ${'░'.repeat(SHORT_BAR)} ${dial.percent}%`

    return head.length + (text === '' ? 0 : text.length + 1)
  })

  return widths.reduce((sum, w) => sum + w, 0) + DIAL_GAP * Math.max(0, widths.length - 1)
}

/** The full wording if its row fits in `columns`, else the short one. */
export function wordingFor(limits: Dial[], columns: number): Wording {
  return groupWidth(limits, 0) <= columns ? 0 : 1
}

/** Cells of the context bar that make `Ctx <bar> 13%` take `width` columns, at least 5. */
export function contextCells(context: Dial, width: number): number {
  const around = `${context.short}  ${context.percent}%`.length

  return Math.max(SHORT_BAR, width - around)
}

/** What the terminal `grouped` layout draws. */
export type Grouped = {
  /** The context dial, if there is one. */
  context?: Dial
  /** Cells of the context bar. */
  cells: number
  /** The limit dials, each with its text as worded to fit. */
  limits: { dial: Dial; parts: Part[] }[]
}

/** The `grouped` layout of `dials` in a band `columns` wide. */
export function groupedOf(dials: Dial[], columns: number): Grouped {
  const context = dials.find(d => d.id === 'context')
  const limits = dials.filter(d => d.id !== 'context')
  const wording = wordingFor(limits, columns)
  // A row too wide even so wraps, and the context row takes the band's width.
  const width = Math.min(columns, groupWidth(limits, wording))

  return {
    ...(context && { context }),
    // With no limits to span, the bar is the `compact` one.
    cells: context && limits.length > 0 ? contextCells(context, width) : SHORT_BAR,
    limits: limits.map(dial => ({ dial, parts: groupedParts(dial, wording) })),
  }
}

/**
 * The reading to keep after a measurement. A measurement may carry no context
 * fill or omit a limit; what it omits stays as last measured.
 */
export function mergeReading(previous: Reading | null, next: Reading): Reading {
  if (previous === null) return next

  const keepContext =
    next.context.percent === undefined && previous.context.percent !== undefined
  const omitted = previous.limits.filter(p => !next.limits.some(n => n.kind === p.kind))

  return {
    context: keepContext ? previous.context : next.context,
    limits: [...next.limits, ...omitted],
  }
}

function captioned(dial: Omit<Dial, 'caption'>): Dial {
  return { ...dial, caption: partsOf(dial, 'full').map(p => p.text).join(' · ') }
}

export function contextDial(reading: Reading): Dial | undefined {
  const { context } = reading
  if (context.percent === undefined) return undefined

  const used = context.tokens === undefined ? '' : `${tokens(context.tokens)} / `

  return captioned({
    id: 'context',
    label: 'Context',
    short: 'Ctx',
    percent: context.percent,
    band: bandOf(context.percent),
    detail: `${used}${tokens(context.window)}`,
    lines: [
      context.tokens === undefined
        ? { strong: tokens(context.window), rest: 'window' }
        : { strong: tokens(context.tokens), rest: `/ ${tokens(context.window)}` },
    ],
    isFull: false,
    isWarning: false,
  })
}

export function limitDial(limit: Limit, now: number): Dial {
  const base = {
    id: limit.kind,
    label: LABELS[limit.kind] ?? limit.kind,
    short: SHORT_LABELS[limit.kind] ?? limit.kind,
  }

  if (isPast(limit, now)) {
    return captioned({
      ...base,
      percent: 0,
      band: 'green',
      resets: 'window reset',
      lines: [{ strong: 'Window reset' }],
      isFull: false,
      isWarning: false,
    })
  }

  const percent = Math.round(limit.percentUsed)
  const pace = paceOf(limit, now)
  const left = untilReset(limit, now)
  const isFull = limit.percentUsed >= 100
  const runsOutIn = pace?.runsOutIn
  let band = isFull ? 'red' : bandOf(percent, pace?.pace)
  // Running out before the reset is always at least amber.
  if (runsOutIn !== undefined && band === 'green') band = 'amber'

  return captioned({
    ...base,
    percent,
    ...(pace && { pace: pace.pace }),
    band,
    ...(left !== undefined && { resets: `resets in ${duration(left)}` }),
    ...(runsOutIn !== undefined && {
      runsOut: `runs out in ~${duration(runsOutIn)}`,
    }),
    lines: [
      ...(isFull ? [{ strong: 'Limit reached', isWarning: true }] : []),
      ...(left !== undefined ? [{ strong: duration(left), rest: 'to reset' }] : []),
      ...(runsOutIn !== undefined
        ? [{ strong: `~${duration(runsOutIn)}`, rest: 'to limit', isWarning: true }]
        : []),
    ],
    isFull,
    isWarning: isFull || runsOutIn !== undefined,
  })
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
    if (isPast(limit, now)) continue

    const label = LABELS[limit.kind] ?? limit.kind
    const window = `${limit.kind}@${limit.resetsAt ?? ''}`
    const used = Math.round(limit.percentUsed)
    const pace = paceOf(limit, now)
    const left = untilReset(limit, now)
    const resets = left === undefined ? '' : ` Resets in ${duration(left)}.`

    for (const line of [90, 80]) {
      if (limit.percentUsed >= line) {
        alerts.push({
          key: `${window}:${line}`,
          text: `${label} limit ${used}% used.${resets}`,
        })
        break
      }
    }

    if (pace !== undefined && limit.percentUsed - pace.pace >= AHEAD_TOAST) {
      const out =
        pace.runsOutIn === undefined
          ? ''
          : ` Runs out in ~${duration(pace.runsOutIn)} at this pace.`
      alerts.push({
        key: `${window}:ahead`,
        text: `${label} limit ${used}% used, ${Math.round(pace.pace)}% of the window gone.${out}`,
      })
    }
  }

  const percent = reading.context.percent
  if (percent !== undefined && percent >= CONTEXT_TOAST) {
    alerts.push({
      key: 'context:85',
      text: `Context ${percent}% full. Claude Code compacts soon; /compact now keeps what you choose.`,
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

/** The 5-hour limit's percent in a reading, if it has one; 0 once its window has reset. */
export function fiveHour(reading: Reading | null, now: number): number | undefined {
  const limit = reading?.limits.find(l => l.kind === 'five_hour')
  if (limit === undefined) return undefined

  return isPast(limit, now) ? 0 : limit.percentUsed
}
