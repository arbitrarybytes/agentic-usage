// The meter's arithmetic and layout for the Antigravity CLI status line.
// Pure functions over agy's status line payload: no I/O, so tests call them
// directly. Every payload field is treated as optional.

const HOUR = 3600
const DAY = 24 * HOUR

/** Points ahead of pace that turn a dial amber. */
export const AHEAD_AMBER = 10

/** Window length in seconds, from the bucket's name (the payload doesn't say). */
export function windowOf(bucket) {
  if (/(^|-)5h$/.test(bucket)) return 5 * HOUR
  if (/(^|-)weekly$/.test(bucket)) return 7 * DAY

  return undefined
}

export function labelOf(bucket) {
  if (/(^|-)5h$/.test(bucket)) return '5-hour'
  if (/(^|-)weekly$/.test(bucket)) return 'Weekly'

  return bucket
}

export function bandOf(percent, pace) {
  if (percent >= 90) return 'red'
  if (percent >= 70) return 'amber'
  if (pace !== undefined && percent - pace >= AHEAD_AMBER) return 'amber'

  return 'green'
}

export function duration(seconds) {
  const minutes = Math.max(1, Math.round(seconds / 60))
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)

  if (days >= 1) return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`
  if (hours >= 10) return `${hours}h`
  if (hours >= 1) return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`

  return `${minutes}m`
}

const isNumber = v => typeof v === 'number' && Number.isFinite(v)

/** Seconds until a bucket resets, from `reset_in_seconds` or `reset_time`. */
export function remainingOf(status, nowMs) {
  if (isNumber(status.reset_in_seconds)) return Math.max(0, status.reset_in_seconds)
  if (typeof status.reset_time === 'string') {
    const at = Date.parse(status.reset_time)
    if (!Number.isNaN(at)) return Math.max(0, (at - nowMs) / 1000)
  }

  return undefined
}

/** One plan-limit dial from a quota bucket, or undefined if it can't be read. */
export function limitDial(bucket, status, nowMs) {
  if (status === null || typeof status !== 'object' || status.disabled === true) return undefined
  if (!isNumber(status.remaining_fraction)) return undefined

  const used = Math.min(100, Math.max(0, (1 - status.remaining_fraction) * 100))
  const percent = Math.round(used)
  const label = labelOf(bucket)
  const window = windowOf(bucket)
  const remaining = remainingOf(status, nowMs)
  const resets = remaining === undefined ? '' : `resets in ${duration(remaining)}`

  if (used >= 100) {
    return {
      id: bucket,
      label,
      percent,
      band: 'red',
      caption: resets === '' ? 'limit reached' : `limit reached, ${resets}`,
      isWarning: true,
    }
  }

  if (window === undefined || remaining === undefined) {
    return { id: bucket, label, percent, band: bandOf(percent), caption: resets, isWarning: false }
  }

  const elapsed = Math.min(window, Math.max(0, window - remaining))
  const pace = (elapsed / window) * 100
  const band = bandOf(percent, pace)

  // Too early in the window, or nothing used: a projection would be noise.
  if (elapsed >= window * 0.02 && used > 0) {
    const runsOutIn = ((100 - used) * elapsed) / used
    if (runsOutIn < remaining) {
      return {
        id: bucket,
        label,
        percent,
        pace,
        // Running out before the reset is always at least amber.
        band: band === 'green' ? 'amber' : band,
        caption: `out in ${duration(runsOutIn)}`,
        isWarning: true,
      }
    }
  }

  return { id: bucket, label, percent, pace, band, caption: resets, isWarning: false }
}

/**
 * Which quota family the session's model draws on: `gemini` for Gemini
 * models, `3p` for the others (Claude and the rest), as agy names its buckets.
 */
export function familyOf(model) {
  const text = `${model?.id ?? ''} ${model?.display_name ?? ''}`.trim()
  if (text === '') return 'gemini'

  return /gemini/i.test(text) ? 'gemini' : '3p'
}

/** The dials to draw: context first, then the limits the model draws on. */
export function dialsOf(payload, nowMs) {
  if (payload === null || typeof payload !== 'object') return []

  const dials = []
  const context = payload.context_window
  if (context && isNumber(context.used_percentage)) {
    const percent = Math.round(Math.min(100, Math.max(0, context.used_percentage)))
    dials.push({
      id: 'context',
      label: 'Context',
      percent,
      band: bandOf(percent),
      caption: payload.model?.display_name ?? '',
      isWarning: false,
    })
  }

  const quota = payload.quota && typeof payload.quota === 'object' ? payload.quota : {}
  const family = familyOf(payload.model)
  const byFamily = prefix =>
    Object.keys(quota)
      .filter(bucket => bucket.startsWith(`${prefix}-`))
      .map(bucket => limitDial(bucket, quota[bucket], nowMs))
      .filter(Boolean)

  // The model's own buckets; Gemini's when those are absent or all disabled.
  let limits = byFamily(family)
  if (limits.length === 0 && family !== 'gemini') limits = byFamily('gemini')
  limits.sort((a, b) => (windowOf(a.id) ?? Infinity) - (windowOf(b.id) ?? Infinity))

  return [...dials, ...limits]
}

// --- Drawing ---------------------------------------------------------------

const SGR = { green: '32', amber: '33', red: '31', bold: '1', dim: '2', tick: '97' }

function paint(text, codes, color) {
  if (!color || codes.length === 0 || text === '') return text

  return `\x1b[${codes.join(';')}m${text}\x1b[0m`
}

/** A ten-cell bar, with the pace tick in the cell the clock has reached. */
export function bar(dial, color) {
  const filled = Math.min(10, Math.ceil(dial.percent / 10))
  const tick = dial.pace === undefined ? -1 : Math.min(9, Math.floor(dial.pace / 10))
  const cells = Array.from({ length: 10 }, (_, i) => {
    if (i === tick) return { glyph: '┃', code: SGR.tick }

    return i < filled ? { glyph: '█', code: SGR[dial.band] } : { glyph: '░', code: SGR.dim }
  })

  // One colour code per run of like cells.
  const runs = []
  for (const cell of cells) {
    const last = runs.at(-1)
    if (last && last.code === cell.code) last.text += cell.glyph
    else runs.push({ text: cell.glyph, code: cell.code })
  }

  return runs.map(run => paint(run.text, [run.code], color)).join('')
}

const COLUMN = 23 // label (7) + space + bar (10) + space + percent (4)
const GAP = 3

function head(dial, color) {
  return [
    paint(dial.label.slice(0, 7).padEnd(7), [SGR.bold], color),
    bar(dial, color),
    paint(`${dial.percent}%`.padStart(4), [SGR[dial.band], SGR.bold], color),
  ].join(' ')
}

function caption(dial, width, color) {
  const text = dial.caption.length > width ? `${dial.caption.slice(0, width - 1)}…` : dial.caption
  const codes = dial.isWarning ? [SGR[dial.band]] : [SGR.dim]

  return { text: paint(text, codes, color), length: text.length }
}

/**
 * The status line's text for a terminal `width` columns wide: two rows of
 * bars and captions where they fit, one row per dial where they don't.
 */
export function render(dials, { width = 80, color = true } = {}) {
  if (dials.length === 0) return ''

  const wide = dials.length * COLUMN + (dials.length - 1) * GAP
  if (wide <= width) {
    const top = dials.map(d => head(d, color)).join(' '.repeat(GAP))
    const bottom = dials
      .map((d, i) => {
        const c = caption(d, COLUMN, color)
        const pad = i === dials.length - 1 ? '' : ' '.repeat(COLUMN - c.length + GAP)

        return c.text + pad
      })
      .join('')

    return dials.some(d => d.caption !== '') ? `${top}\n${bottom.trimEnd()}` : top
  }

  // Narrow: one dial to a row, its caption beside it.
  const room = Math.max(0, width - COLUMN - 2)

  return dials
    .map(d => {
      const c = caption(d, room, color)

      return room > 0 && c.length > 0 ? `${head(d, color)}  ${c.text}` : head(d, color)
    })
    .join('\n')
}
