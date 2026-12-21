// The meter's arithmetic for the Antigravity CLI status line: agy's payload
// into dials. Pure functions with no I/O, so tests call them directly. Every
// payload field is treated as optional. Bands, deltas and drawing are shared
// with the other meters, in shared/meter.mjs.

import { bandOf, duration, isNumber } from '../../shared/meter.mjs'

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

/** One plan-limit dial from a quota bucket, or undefined if it can't be read. */
export function limitDial(bucket, status, nowMs) {
  if (status === null || typeof status !== 'object' || status.disabled === true) return undefined
  if (!isNumber(status.remaining_fraction)) return undefined

  const used = Math.min(100, Math.max(0, (1 - status.remaining_fraction) * 100))
  const percent = Math.round(used)
  const label = labelOf(bucket)
  const window = windowOf(bucket)
  const remaining = remainingOf(status, nowMs)
  const resetAtMs = remaining === undefined ? undefined : nowMs + remaining * 1000
  const resets = remaining === undefined ? '' : `resets in ${duration(remaining)}`

  if (used >= 100) {
    return {
      id: bucket,
      label,
      percent,
      used,
      ...(resetAtMs !== undefined && { resetAtMs }),
      band: 'red',
      caption: resets === '' ? 'limit reached' : `limit reached, ${resets}`,
      isWarning: true,
    }
  }

  if (window === undefined || remaining === undefined) {
    return {
      id: bucket,
      label,
      percent,
      used,
      ...(resetAtMs !== undefined && { resetAtMs }),
      band: bandOf(percent),
      caption: resets,
      isWarning: false,
    }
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
        used,
        resetAtMs,
        pace,
        band: bandOf(percent, pace, true),
        caption: `out in ${duration(runsOutIn)}`,
        isWarning: true,
      }
    }
  }

  return { id: bucket, label, percent, used, resetAtMs, pace, band, caption: resets, isWarning: false }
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
