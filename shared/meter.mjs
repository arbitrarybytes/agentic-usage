// What every terminal meter in this repo shares: colour bands, durations,
// per-turn deltas, the dials' text and the four layouts. Pure functions with
// no I/O, so tests call them directly. Each tool's own meter.mjs reads its
// payload and leaves the rest to this module.

/** Points ahead of pace that turn a dial amber. */
export const AHEAD_AMBER = 10
/** How long a per-turn delta stays visible when quota hasn't changed. */
export const DELTA_TTL_MS = 5 * 60_000
/** Minimum percentage-point jump before showing a per-turn delta. */
export const MIN_DELTA = 0.5
/** Rises closer together than this are one turn, and their deltas add up. */
export const BURST_GAP_MS = 2 * 60_000
/**
 * A saved bucket not seen for this long is no baseline for a delta: the
 * usage since then wasn't one turn's.
 */
export const STALE_STATE_MS = 60 * 60_000
/** How often an unchanged bucket's `seenAt` is refreshed on disk. */
export const SEEN_REFRESH_MS = 60_000
/**
 * Smallest width of one dial column in the `full` layout: label (7) + space +
 * bar (10) + space + percent (4). A longer caption widens its column.
 */
export const COLUMN = 23
/** Horizontal gap between dial columns in the wide layout. */
export const GAP = 3

/** Tolerance when checking whether a bucket's reset timestamp jumped forward. */
const RESET_JUMP_MS = 10 * 60_000

export const isNumber = v => typeof v === 'number' && Number.isFinite(v)
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

/**
 * Green below 70%, amber from 70% or 10 points ahead of pace, red from 90%.
 * Running out before the reset is always at least amber.
 */
export function bandOf(percent, pace, runsOutBeforeReset = false) {
  if (percent >= 90) return 'red'
  if (percent >= 70 || runsOutBeforeReset) return 'amber'
  if (isNumber(pace) && percent - pace >= AHEAD_AMBER) return 'amber'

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

/** Whether to print ANSI colour: not when `NO_COLOR` is set or `TERM=dumb`. */
export function colorEnabled(env = process.env) {
  return !('NO_COLOR' in env) && env.TERM !== 'dumb'
}

// --- Dials -------------------------------------------------------------------
//
// A dial: { id, label, short, percent, band, detail?, note?, resets?,
// runsOut?, isFull, caption, isWarning }, plus used, pace and resetAtMs on a
// limit, and delta once `computeDeltas` finds one.

/**
 * The pieces of a dial's text, in the order a layout writes them. `detail`
 * (the model's name) shows in the `full` layout only; `note` in every layout.
 */
export function partsOf(dial, layout) {
  const parts = []
  const add = (text, isWarning) => {
    if (text) parts.push({ text, isWarning })
  }

  if (layout === 'full') add(dial.detail, false)
  add(dial.note, false)
  add(dial.isFull ? 'limit reached' : undefined, true)
  add(dial.resets, false)
  add(dial.runsOut, true)

  return parts
}

/** Adds the whole sentence as `caption`, for views that don't truncate. */
function captioned(dial) {
  return { ...dial, caption: partsOf(dial, 'full').map(p => p.text).join(' · ') }
}

/** The context dial. `detail` is the model's name, `note` a session figure. */
export function contextDial(percent, { detail, note } = {}) {
  return captioned({
    id: 'context',
    label: 'Context',
    short: 'Ctx',
    percent,
    band: bandOf(percent),
    ...(detail && { detail }),
    ...(note && { note }),
    isFull: false,
    isWarning: false,
  })
}

/**
 * One plan-limit dial. `used` is 0 to 100; `remaining` (seconds to the reset)
 * and `window` (the window's length in seconds) may be unknown.
 */
export function limitDialOf({ id, label, short, used, remaining, window, nowMs }) {
  const percent = Math.round(used)
  const isFull = used >= 100
  let pace
  let runsOutIn

  if (!isFull && window !== undefined && remaining !== undefined) {
    const elapsed = Math.min(window, Math.max(0, window - remaining))
    pace = (elapsed / window) * 100

    // Too early in the window, or nothing used: a projection would be noise.
    if (elapsed >= window * 0.02 && used > 0) {
      const estimate = ((100 - used) * elapsed) / used
      if (estimate < remaining) runsOutIn = estimate
    }
  }

  return captioned({
    id,
    label,
    short,
    percent,
    used,
    ...(remaining !== undefined && { resetAtMs: nowMs + remaining * 1000 }),
    ...(pace !== undefined && { pace }),
    band: isFull ? 'red' : bandOf(percent, pace, runsOutIn !== undefined),
    ...(remaining !== undefined && { resets: `resets in ${duration(remaining)}` }),
    ...(runsOutIn !== undefined && { runsOut: `runs out in ~${duration(runsOutIn)}` }),
    isFull,
    isWarning: isFull || runsOutIn !== undefined,
  })
}

// --- Per-turn deltas ---------------------------------------------------------

/** Formats a positive usage delta compactly, e.g. `+3%` or `+1.5%`. */
export function formatDelta(delta) {
  const rounded = Math.round(delta * 10) / 10
  return `+${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`
}

/** The `(+3%)` tag for a dial, or '' when it has no delta worth showing. */
export function deltaTag(dial, minDelta = MIN_DELTA) {
  return isNumber(dial?.delta) && dial.delta >= minDelta ? `(${formatDelta(dial.delta)})` : ''
}

/** A dial's caption with its delta tag appended, for views that don't truncate. */
export function captionWithDelta(dial) {
  const tag = deltaTag(dial)
  if (tag === '') return dial.caption ?? ''

  return dial.caption ? `${dial.caption} ${tag}` : tag
}

/** When a saved bucket was last seen, for entries written before `seenAt` existed. */
export function seenAtOf(entry) {
  if (isNumber(entry?.seenAt)) return entry.seenAt
  if (isNumber(entry?.changedAt)) return entry.changedAt

  return undefined
}

/** Whether a saved bucket is too old to compare against. */
export function isStale(entry, nowMs, staleMs = STALE_STATE_MS) {
  const seenAt = seenAtOf(entry)
  return seenAt === undefined || nowMs - seenAt > staleMs
}

/**
 * Compares each limit dial's usage with the saved state to find a per-turn
 * delta. Rises no more than `burstMs` apart add up into one delta; a rise
 * after a longer quiet gap starts a new one. The delta is kept for `ttlMs`
 * after the last change, across redraws that don't change quota. It is saved
 * even below `minDelta`, so small steps add up, but the dial gets `delta` only
 * from `minDelta`. A saved bucket older than `staleMs` is ignored, so usage
 * built up while the meter wasn't running never shows as one turn's.
 *
 * Pure: returns the dials (with `delta` set where one is worth showing; the
 * caption is left alone, `render` places the tag), the `nextState` to save,
 * and whether it `changed`.
 */
export function computeDeltas(
  dials,
  prevState,
  nowMs,
  {
    ttlMs = DELTA_TTL_MS,
    minDelta = MIN_DELTA,
    staleMs = STALE_STATE_MS,
    seenRefreshMs = SEEN_REFRESH_MS,
    burstMs = BURST_GAP_MS,
  } = {},
) {
  const prevBuckets =
    prevState !== null && typeof prevState === 'object' && prevState.buckets && typeof prevState.buckets === 'object'
      ? prevState.buckets
      : {}
  const nextBuckets = { ...prevBuckets }
  let changed = false

  const updated = dials.map(dial => {
    if (dial.id === 'context' || !isNumber(dial.used)) return dial

    const saved = prevBuckets[dial.id]
    const prev = saved !== null && typeof saved === 'object' && !isStale(saved, nowMs, staleMs) ? saved : undefined
    const prevUsed = isNumber(prev?.used) ? prev.used : undefined
    const prevDelta = isNumber(prev?.delta) ? prev.delta : 0
    const prevChangedAt = isNumber(prev?.changedAt) ? prev.changedAt : 0
    const prevSeenAt = seenAtOf(prev) ?? 0
    const prevResetAt = isNumber(prev?.resetAtMs) ? prev.resetAtMs : undefined
    const resetAtMs = isNumber(dial.resetAtMs) ? dial.resetAtMs : undefined

    const resetJumped =
      prevResetAt !== undefined && resetAtMs !== undefined && resetAtMs - prevResetAt > RESET_JUMP_MS
    const dropped = prevUsed !== undefined && dial.used < prevUsed - 0.01

    let delta = 0
    let changedAt = prevChangedAt
    let write = false

    if (prevUsed === undefined || resetJumped || dropped) {
      // First sight, a stale baseline, or a new window: start over, no delta.
      changedAt = nowMs
      write = true
    } else if (dial.used > prevUsed + 0.01) {
      delta = (nowMs - prevChangedAt <= burstMs ? prevDelta : 0) + (dial.used - prevUsed)
      changedAt = nowMs
      write = true
    } else {
      // Unchanged usage: keep the last visible delta until the TTL runs out.
      delta = nowMs - prevChangedAt <= ttlMs ? prevDelta : 0
      if (delta === 0 && prevDelta !== 0) write = true
      // Keep the baseline fresh while the meter runs, at most once a minute.
      if (nowMs - prevSeenAt >= seenRefreshMs) write = true
    }

    if (write) {
      nextBuckets[dial.id] = {
        used: dial.used,
        delta,
        changedAt,
        seenAt: nowMs,
        ...(resetAtMs !== undefined && { resetAtMs }),
      }
      changed = true
    }

    if (delta >= minDelta) return { ...dial, delta }

    if ('delta' in dial) {
      const { delta: _drop, ...rest } = dial
      return rest
    }

    return dial
  })

  return {
    dials: updated,
    nextState: { ...(prevState && typeof prevState === 'object' ? prevState : {}), version: 1, buckets: nextBuckets },
    changed,
  }
}

// --- Layouts -----------------------------------------------------------------

/** The layout a value names: `full`, `text` or `grouped`, and `compact` for anything else. */
export function layoutOf(value) {
  return value === 'full' || value === 'text' || value === 'grouped' ? value : 'compact'
}

/**
 * The layout to draw: the last `--layout=<name>` argument, else the
 * `AGENTIC_USAGE_LAYOUT` environment variable, else `compact`.
 */
export function resolveLayout(args = [], env = {}) {
  const flag = '--layout='
  const arg = args.findLast(a => a.startsWith(flag))

  return layoutOf(arg === undefined ? env.AGENTIC_USAGE_LAYOUT : arg.slice(flag.length))
}

// --- Drawing -----------------------------------------------------------------

const SGR = { green: '32', amber: '33', red: '31', bold: '1', dim: '2', tick: '97' }

/** Wording levels: 0 is the full text, 1 the shortest. */
const LEVELS = [0, 1]

/** A dial's text at a wording level. */
function reword(text, level) {
  if (level < 1) return text

  return text.replace('resets in ', 'resets ').replace('runs out in ', 'out ')
}

// A line is drawn as segments of plain text and colour codes, so its width is
// measured and cut before any colour is added.
const seg = (text, ...codes) => ({ text, codes })
const widthOf = segments => segments.reduce((n, s) => n + s.text.length, 0)

function paint(segments, color) {
  return segments
    .map(({ text, codes }) =>
      !color || codes.length === 0 || text === '' ? text : `\x1b[${codes.join(';')}m${text}\x1b[0m`,
    )
    .join('')
}

const truncate = (text, width) => {
  if (width <= 0) return ''
  return text.length > width ? `${text.slice(0, width - 1)}…` : text
}

/** Segments cut to `width` columns, ending in an ellipsis when cut. */
function clip(segments, width) {
  if (widthOf(segments) <= width) return segments

  const out = []
  let room = width - 1
  for (const s of segments) {
    if (room <= 0) break
    out.push({ ...s, text: s.text.slice(0, room) })
    room -= s.text.length
  }

  return width > 0 ? [...out, seg('…')] : []
}

/**
 * A dial's caption fitted to `width` columns. The wording is shortened step by
 * step: `resets in` and `runs out in` shorten, then `limit reached` becomes
 * `full`. A reset time matters more than the delta tag,
 * so the tag is dropped when only that keeps the time whole. Otherwise the tag
 * is kept whole and the text before it is cut with an ellipsis. A context
 * dial's `note` is kept and the model's name before it cut.
 */
export function fitCaption(dial, width) {
  const base = dial.caption ?? ''
  const tag = deltaTag(dial)
  if (base === '') return tag.length <= width ? tag : ''

  if (dial.note && dial.detail && base.length > width) {
    const suffix = ` · ${dial.note}`
    const room = width - suffix.length

    return room >= 2 ? `${truncate(dial.detail, room)}${suffix}` : truncate(dial.note, width)
  }

  const steps = LEVELS.map(level => reword(base, level))
  const shortest = steps.at(-1).replace(/^limit reached(?= · |$)/, 'full')
  steps.push(shortest)
  const join = text => (tag === '' ? text : `${text} ${tag}`)

  const whole = steps.find(text => join(text).length <= width)
  if (whole !== undefined) return join(whole)

  const alone = steps.find(text => text.length <= width)
  if (alone !== undefined && /\bresets /.test(alone)) return alone

  if (tag === '') return truncate(shortest, width)

  const room = width - tag.length - 1
  // The text up to the run-out estimate: the part that holds the reset time.
  const reset = shortest.split(' · out ')[0]
  if (/\bresets /.test(reset) && reset.length <= width && room <= reset.length) {
    return truncate(shortest, width)
  }
  if (room >= 4) return join(truncate(shortest, room))

  // Too narrow for both: the tag says more than a stub of the caption.
  return tag.length <= width ? tag : truncate(base, width)
}

/** The bar's segments, one per run of like cells. */
function barSegments(dial, cells) {
  const step = 100 / cells
  // Multiplied first, so a whole number of cells doesn't round up to one more.
  const filled = Math.min(cells, Math.ceil((dial.percent * cells) / 100))
  const tick = dial.pace === undefined ? -1 : Math.min(cells - 1, Math.floor(dial.pace / step))

  const runs = []
  for (let i = 0; i < cells; i++) {
    const [glyph, code] =
      i === tick ? ['┃', SGR.tick] : i < filled ? ['█', SGR[dial.band]] : ['░', SGR.dim]
    const last = runs.at(-1)
    if (last && last.codes[0] === code) last.text += glyph
    else runs.push(seg(glyph, code))
  }

  return runs
}

/** A bar of `cells` cells, with the pace tick in the cell the clock has reached. */
export function bar(dial, color = true, cells = 10) {
  return paint(barSegments(dial, cells), color)
}

const percentCodes = dial => [SGR[dial.band], SGR.bold]
const textCodes = (dial, isWarning) => [isWarning ? SGR[dial.band] : SGR.dim]

/** A dial's segments in the `compact` or `text` layout. */
function rowDial(dial, layout, level) {
  const tag = deltaTag(dial)
  const out = [seg(dial.short ?? dial.label, SGR.bold), seg(' ')]
  if (layout === 'compact') out.push(...barSegments(dial, 5), seg(' '))
  out.push(seg(`${dial.percent}%`, ...percentCodes(dial)))
  if (tag !== '') out.push(seg(' '), seg(tag, ...textCodes(dial, dial.isWarning)))

  partsOf(dial, layout).forEach((part, i) => {
    if (layout === 'text') out.push(seg(', ', SGR.dim))
    else out.push(i === 0 ? seg(' ') : seg(' · ', SGR.dim))
    out.push(seg(reword(part.text, level), ...textCodes(dial, part.isWarning)))
  })

  return out
}

/**
 * A dial at the shortest wording, for a row of its own. The limit's state and
 * its reset time matter more than the delta tag: where the row is wider than
 * `width`, the tag goes first. Then `limit reached` becomes `full`, if that
 * keeps the reset time whole or if the longer text would itself be cut.
 */
function narrowDial(dial, layout, width) {
  const level = LEVELS.at(-1)
  const cell = rowDial(dial, layout, level)
  if (widthOf(cell) <= width) return cell

  const untagged = rowDial({ ...dial, delta: undefined }, layout, level)
  if (widthOf(untagged) <= width) return untagged

  const state = untagged.findIndex(s => s.text === 'limit reached')
  if (state < 0) return untagged

  const short = untagged.map((s, i) => (i === state ? { ...s, text: 'full' } : s))
  const isCut = widthOf(untagged.slice(0, state + 1)) >= width

  return isCut || widthOf(short) <= width ? short : untagged
}

/**
 * The rows of a one-row layout, as segments: one row at the longest wording
 * that fits, else as many rows as the shortest wording needs, each cut to
 * `width`.
 */
function fitRows(dials, layout, width) {
  const between = layout === 'text' ? seg(' · ', SGR.dim) : seg('   ')
  const rowOf = cells => cells.flatMap((cell, i) => (i === 0 ? cell : [between, ...cell]))

  let cells
  for (const level of LEVELS) {
    cells = dials.map(d => rowDial(d, layout, level))
    const row = rowOf(cells)
    if (widthOf(row) <= width) return [row]
  }

  const rows = []
  for (const cell of dials.map(d => narrowDial(d, layout, width))) {
    const last = rows.at(-1)
    if (last && widthOf(rowOf([...last, cell])) <= width) last.push(cell)
    else rows.push([cell])
  }

  return rows.map(row => clip(rowOf(row), width))
}

const paintRows = (rows, color) => rows.map(row => paint(row, color)).join('\n')

/** The `compact` and `text` layouts. */
const renderRow = (dials, layout, width, color) => paintRows(fitRows(dials, layout, width), color)

/** Fewest cells in the context bar of the `grouped` layout. */
const MIN_CONTEXT_CELLS = 5

/**
 * The `grouped` layout: the limits as `compact` draws them, and above them one
 * context bar that makes its row as wide as the widest of those rows.
 */
function renderGrouped(dials, width, color) {
  const context = dials.find(d => d.id === 'context')
  const limits = dials.filter(d => d !== context)
  if (context === undefined || limits.length === 0) return renderRow(dials, 'compact', width, color)

  const rows = fitRows(limits, 'compact', width)
  const label = `${context.short ?? context.label} `
  const percent = ` ${context.percent}%`
  const cells = Math.max(MIN_CONTEXT_CELLS, Math.max(...rows.map(widthOf)) - label.length - percent.length)
  const row = [
    seg(context.short ?? context.label, SGR.bold),
    seg(' '),
    ...barSegments(context, cells),
    seg(' '),
    seg(`${context.percent}%`, ...percentCodes(context)),
  ]

  return paintRows([clip(row, width), ...rows], color)
}

function head(dial) {
  return [
    seg(dial.label.slice(0, 7).padEnd(7), SGR.bold),
    seg(' '),
    ...barSegments(dial, 10),
    seg(' '),
    seg(`${dial.percent}%`.padStart(4), ...percentCodes(dial)),
  ]
}

const captionSegment = (dial, text) => seg(text, ...textCodes(dial, dial.isWarning))

/**
 * The `full` layout: two rows of bars and captions where the columns fit, one
 * row per dial where they don't.
 */
function renderFull(dials, width, color) {
  for (const level of LEVELS) {
    const captions = dials.map(d => captionWithDelta({ ...d, caption: reword(d.caption ?? '', level) }))
    const columns = captions.map(c => Math.max(COLUMN, c.length))
    if (columns.reduce((n, w) => n + w, 0) + (dials.length - 1) * GAP > width) continue

    const last = dials.length - 1
    const pad = (i, used) => (i === last ? [] : [seg(' '.repeat(columns[i] - used + GAP))])
    const top = dials.flatMap((d, i) => [...head(d), ...pad(i, widthOf(head(d)))])
    const bottom = dials.flatMap((d, i) => [captionSegment(d, captions[i]), ...pad(i, captions[i].length)])
    const rows = paint(top, color)

    return captions.some(c => c !== '') ? `${rows}\n${paint(bottom, color).trimEnd()}` : rows
  }

  // Narrow: one dial to a row, its caption beside it.
  const room = Math.max(0, width - COLUMN - 2)

  return dials
    .map(d => {
      const text = fitCaption(d, room)
      const row = text === '' ? head(d) : [...head(d), seg('  '), captionSegment(d, text)]

      return paint(clip(row, width), color)
    })
    .join('\n')
}

/**
 * The status line's text for a terminal `width` columns wide, in the `compact`,
 * `text`, `full` or `grouped` layout. No line is wider than `width`.
 */
export function render(dials, { width = 80, color = true, layout = 'compact' } = {}) {
  if (dials.length === 0) return ''

  const chosen = layoutOf(layout)

  if (chosen === 'full') return renderFull(dials, width, color)
  if (chosen === 'grouped') return renderGrouped(dials, width, color)

  return renderRow(dials, chosen, width, color)
}
