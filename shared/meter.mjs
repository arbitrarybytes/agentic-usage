// What every terminal meter in this repo shares: colour bands, durations,
// per-turn deltas and the two-row layout. Pure functions with no I/O, so
// tests call them directly. Each tool's own meter.mjs turns its payload into
// dials and leaves the rest to this module.

/** Points ahead of pace that turn a dial amber. */
export const AHEAD_AMBER = 10
/** How long a per-turn delta stays visible when quota hasn't changed. */
export const DELTA_TTL_MS = 5 * 60_000
/** Minimum percentage-point jump before showing a per-turn delta. */
export const MIN_DELTA = 0.5
/**
 * A saved bucket not seen for this long is no baseline for a delta: the
 * usage since then wasn't one turn's.
 */
export const STALE_STATE_MS = 60 * 60_000
/** How often an unchanged bucket's `seenAt` is refreshed on disk. */
export const SEEN_REFRESH_MS = 60_000
/** Width of one dial column: label (7) + space + bar (10) + space + percent (4). */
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
 * delta, and keeps the last delta for `ttlMs` across redraws that don't change
 * quota. A saved bucket older than `staleMs` is ignored, so usage built up
 * while the meter wasn't running never shows as one turn's.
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
      delta = dial.used - prevUsed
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

// --- Drawing -----------------------------------------------------------------

const SGR = { green: '32', amber: '33', red: '31', bold: '1', dim: '2', tick: '97' }

function paint(text, codes, color) {
  if (!color || codes.length === 0 || text === '') return text

  return `\x1b[${codes.join(';')}m${text}\x1b[0m`
}

const truncate = (text, width) => {
  if (width <= 0) return ''
  return text.length > width ? `${text.slice(0, width - 1)}…` : text
}

/**
 * A dial's caption fitted to `width` columns. The delta tag is kept whole
 * and the caption before it is shortened first: `resets in` becomes `resets`,
 * then the text is cut with an ellipsis.
 */
export function fitCaption(dial, width) {
  const base = dial.caption ?? ''
  const tag = deltaTag(dial)
  if (tag === '') return truncate(base, width)
  if (base === '') return tag.length <= width ? tag : ''

  const join = text => `${text} ${tag}`
  if (join(base).length <= width) return join(base)

  const shorter = base.replace('resets in ', 'resets ')
  if (join(shorter).length <= width) return join(shorter)

  const room = width - tag.length - 1
  if (room >= 4) return join(truncate(shorter, room))

  // Too narrow for both: the tag says more than a stub of the caption.
  return tag.length <= width ? tag : truncate(base, width)
}

/** A ten-cell bar, with the pace tick in the cell the clock has reached. */
export function bar(dial, color = true) {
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

function head(dial, color) {
  return [
    paint(dial.label.slice(0, 7).padEnd(7), [SGR.bold], color),
    bar(dial, color),
    paint(`${dial.percent}%`.padStart(4), [SGR[dial.band], SGR.bold], color),
  ].join(' ')
}

function caption(dial, width, color) {
  const text = fitCaption(dial, width)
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
    const captions = dials.map(d => caption(d, COLUMN, color))
    const bottom = captions
      .map((c, i) => (i === captions.length - 1 ? c.text : c.text + ' '.repeat(COLUMN - c.length + GAP)))
      .join('')

    return captions.some(c => c.length > 0) ? `${top}\n${bottom.trimEnd()}` : top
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
