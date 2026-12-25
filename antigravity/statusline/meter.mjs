// The meter's arithmetic for the Antigravity CLI status line: agy's payload
// into dials. Pure functions with no I/O, so tests call them directly. Every
// payload field is treated as optional. Bands, deltas and drawing are shared
// with the other meters, in shared/meter.mjs.

import { contextDial, isNumber, limitDialOf } from '../../shared/meter.mjs'

export {
  AHEAD_AMBER,
  bandOf,
  captionWithDelta,
  colorEnabled,
  computeDeltas,
  DELTA_TTL_MS,
  duration,
  fitCaption,
  formatDelta,
  MIN_DELTA,
  render,
  resolveLayout,
  STALE_STATE_MS,
} from '../../shared/meter.mjs'

const HOUR = 3600
const DAY = 24 * HOUR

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

/** Seconds until a bucket resets, from `reset_in_seconds` or `reset_time`. */
export function remainingOf(status, nowMs) {
  if (isNumber(status.reset_in_seconds)) return Math.max(0, status.reset_in_seconds)
  if (typeof status.reset_time === 'string') {
    const at = Date.parse(status.reset_time)
    if (!Number.isNaN(at)) return Math.max(0, (at - nowMs) / 1000)
  }

  return undefined
}

/** The label the one-row layouts write. */
export function shortLabelOf(bucket) {
  if (/(^|-)5h$/.test(bucket)) return '5h'
  if (/(^|-)weekly$/.test(bucket)) return 'Week'

  return bucket
}

/** One plan-limit dial from a quota bucket, or undefined if it can't be read. */
export function limitDial(bucket, status, nowMs) {
  if (status === null || typeof status !== 'object' || status.disabled === true) return undefined
  if (!isNumber(status.remaining_fraction)) return undefined

  return limitDialOf({
    id: bucket,
    label: labelOf(bucket),
    short: shortLabelOf(bucket),
    used: Math.min(100, Math.max(0, (1 - status.remaining_fraction) * 100)),
    remaining: remainingOf(status, nowMs),
    window: windowOf(bucket),
    nowMs,
  })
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
    dials.push(contextDial(percent, { detail: payload.model?.display_name }))
  }

  return [...dials, ...limitsOf(payload.quota, familyOf(payload.model), nowMs)]
}

/**
 * The limit dials one quota family draws on, shortest window first: the
 * family's own buckets, or Gemini's when those are absent or all disabled.
 */
export function limitsOf(quota, family, nowMs) {
  const buckets = quota !== null && typeof quota === 'object' ? quota : {}
  const byFamily = prefix =>
    Object.keys(buckets)
      .filter(bucket => bucket.startsWith(`${prefix}-`))
      .map(bucket => limitDial(bucket, buckets[bucket], nowMs))
      .filter(Boolean)

  let limits = byFamily(family)
  if (limits.length === 0 && family !== 'gemini') limits = byFamily('gemini')

  return limits.sort((a, b) => (windowOf(a.id) ?? Infinity) - (windowOf(b.id) ?? Infinity))
}
