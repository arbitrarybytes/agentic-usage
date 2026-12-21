// The meter's arithmetic for the GitHub Copilot CLI status line: Copilot's
// payload into dials. Pure functions with no I/O, so tests call them
// directly. Every payload field is treated as optional. Bands, deltas and
// drawing are shared with the other meters, in shared/meter.mjs.

import { bandOf, clamp, COLUMN, duration, isNumber } from '../../shared/meter.mjs'

export {
  AHEAD_AMBER,
  bandOf,
  colorEnabled,
  COLUMN,
  computeDeltas,
  DELTA_TTL_MS,
  duration,
  fitCaption,
  formatDelta,
  GAP,
  MIN_DELTA,
  render,
  STALE_STATE_MS,
} from '../../shared/meter.mjs'

/** Default quota window length: 30 days in seconds. */
export const MONTH_SECONDS = 30 * 24 * 3600

const BUCKET_LABELS = {
  premium_interactions: 'Premium',
  chat: 'Chat',
  completions: 'Completions',
}

const BUCKET_ORDER = ['premium_interactions', 'chat', 'completions']

export function labelOf(bucket) {
  if (typeof bucket !== 'string' || bucket.trim() === '') return ''
  const key = bucket.trim()
  if (Object.hasOwn(BUCKET_LABELS, key)) return BUCKET_LABELS[key]

  return key
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, ch => ch.toUpperCase())
}

/** Extracts a short display label from a model string or `{ id, display_name }` object. */
export function modelLabelOf(model) {
  if (typeof model === 'string') return model.trim()
  if (model !== null && typeof model === 'object') {
    if (typeof model.display_name === 'string' && model.display_name.trim() !== '') {
      return model.display_name.trim()
    }
    if (typeof model.id === 'string' && model.id.trim() !== '') {
      return model.id.trim()
    }
  }

  return ''
}

/** Computes context window usage percentage (0..100), or undefined if unavailable. */
export function contextPercentOf(contextWindow) {
  if (contextWindow === null || typeof contextWindow !== 'object') return undefined
  if (isNumber(contextWindow.used_percentage)) {
    return clamp(contextWindow.used_percentage, 0, 100)
  }

  const tokens = isNumber(contextWindow.current_context_tokens)
    ? contextWindow.current_context_tokens
    : isNumber(contextWindow.last_call_input_tokens)
      ? contextWindow.last_call_input_tokens
      : undefined

  const limit = isNumber(contextWindow.context_window_size)
    ? contextWindow.context_window_size
    : isNumber(contextWindow.displayed_context_limit)
      ? contextWindow.displayed_context_limit
      : undefined

  if (tokens !== undefined && limit !== undefined && limit > 0) {
    return clamp((tokens / limit) * 100, 0, 100)
  }

  return undefined
}

/** Extracts remaining quota fraction (0..1) from supported Copilot snapshot shapes. */
export function remainingFractionOf(status) {
  if (status === null || typeof status !== 'object') return undefined
  if (isNumber(status.remaining_fraction)) return clamp(status.remaining_fraction, 0, 1)
  if (isNumber(status.percent_remaining)) return clamp(status.percent_remaining / 100, 0, 1)
  if (isNumber(status.remaining) && isNumber(status.entitlement) && status.entitlement > 0) {
    return clamp(status.remaining / status.entitlement, 0, 1)
  }

  return undefined
}

/** Seconds until a bucket resets, from relative seconds or timestamp strings. */
export function resetInSecondsOf(status, fallbackResetAt = null, nowMs = Date.now()) {
  if (status !== null && typeof status === 'object') {
    if (isNumber(status.reset_in_seconds)) return Math.max(0, status.reset_in_seconds)

    const candidates = [status.reset_time, status.quota_reset_date_utc, status.quota_reset_date]
    for (const candidate of candidates) {
      if (typeof candidate === 'string') {
        const at = Date.parse(candidate)
        if (!Number.isNaN(at)) return Math.max(0, (at - nowMs) / 1000)
      }
    }
  }

  if (typeof fallbackResetAt === 'string') {
    const at = Date.parse(fallbackResetAt)
    if (!Number.isNaN(at)) return Math.max(0, (at - nowMs) / 1000)
  }

  return undefined
}

/** One plan-limit dial from a quota bucket, or undefined if skipped/unreadable. */
export function limitDial(bucket, status, nowMs = Date.now(), fallbackResetAt = null) {
  if (
    status === null ||
    typeof status !== 'object' ||
    status.disabled === true ||
    status.unlimited === true
  ) {
    return undefined
  }

  const remainingFraction = remainingFractionOf(status)
  if (remainingFraction === undefined) return undefined

  const used = clamp((1 - remainingFraction) * 100, 0, 100)
  const percent = Math.round(used)
  const label = labelOf(bucket)
  const window = isNumber(status.window_seconds) && status.window_seconds > 0
    ? status.window_seconds
    : MONTH_SECONDS
  const remaining = resetInSecondsOf(status, fallbackResetAt, nowMs)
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

  if (remaining === undefined) {
    return {
      id: bucket,
      label,
      percent,
      used,
      band: bandOf(percent),
      caption: resets,
      isWarning: false,
    }
  }

  const elapsed = Math.min(window, Math.max(0, window - remaining))
  const pace = (elapsed / window) * 100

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

  return {
    id: bucket,
    label,
    percent,
    used,
    resetAtMs,
    pace,
    band: bandOf(percent, pace, false),
    caption: resets,
    isWarning: false,
  }
}

function formatContextCaption(modelLabel, reqText, maxWidth = COLUMN) {
  if (reqText === '') return modelLabel
  if (modelLabel === '') return reqText

  const suffix = ` · ${reqText}`
  const combined = `${modelLabel}${suffix}`
  if (combined.length <= maxWidth) return combined

  const room = maxWidth - suffix.length
  if (room >= 2) return `${modelLabel.slice(0, room - 1)}…${suffix}`

  return reqText
}

function bucketRank(id) {
  const index = BUCKET_ORDER.indexOf(id)
  return index === -1 ? BUCKET_ORDER.length : index
}

/** The dials to draw: context first, then plan-limit buckets in display order. */
export function dialsOf(payload, nowMs = Date.now()) {
  if (payload === null || typeof payload !== 'object') return []

  const dials = []
  const modelLabel = modelLabelOf(payload.model)
  const contextPercent = contextPercentOf(payload.context_window)
  if (contextPercent !== undefined) {
    const percent = Math.round(contextPercent)
    dials.push({
      id: 'context',
      label: 'Context',
      percent,
      band: bandOf(percent),
      caption: modelLabel,
      isWarning: false,
    })
  }

  const quotaSource =
    payload.quota_snapshots !== null && typeof payload.quota_snapshots === 'object'
      ? payload.quota_snapshots
      : payload.quota !== null && typeof payload.quota === 'object'
        ? payload.quota
        : {}

  const fallbackResetAt = payload.quota_reset_date_utc ?? payload.quota_reset_date ?? null

  const limits = Object.keys(quotaSource)
    .map(bucket => limitDial(bucket, quotaSource[bucket], nowMs, fallbackResetAt))
    .filter(Boolean)

  limits.sort((a, b) => {
    const diff = bucketRank(a.id) - bucketRank(b.id)
    return diff !== 0 ? diff : a.id.localeCompare(b.id)
  })

  // Session fallback: show total_premium_requests in the Context caption when no quota dials exist.
  if (
    limits.length === 0 &&
    dials.length > 0 &&
    isNumber(payload.cost?.total_premium_requests) &&
    payload.cost.total_premium_requests >= 0
  ) {
    const count = payload.cost.total_premium_requests
    const reqText = `${count} ${count === 1 ? 'req' : 'reqs'}`
    dials[0] = {
      ...dials[0],
      caption: formatContextCaption(modelLabel, reqText),
    }
  }

  return [...dials, ...limits]
}
