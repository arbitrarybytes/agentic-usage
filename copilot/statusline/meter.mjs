// The meter's arithmetic for the GitHub Copilot CLI status line: Copilot's
// payload into dials. Pure functions with no I/O, so tests call them
// directly. Every payload field is treated as optional. Bands, deltas and
// drawing are shared with the other meters, in shared/meter.mjs.

import { clamp, contextDial, isNumber, limitDialOf } from '../../shared/meter.mjs'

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
  resolveLayout,
  STALE_STATE_MS,
} from '../../shared/meter.mjs'

/** Window length when there is no reset date to count back from: 30 days. */
export const MONTH_SECONDS = 30 * 24 * 3600

const BUCKET_LABELS = {
  premium_interactions: 'Premium',
  chat: 'Chat',
  completions: 'Completions',
}

/** The labels the one-row layouts write; other buckets keep their label. */
const SHORT_LABELS = {
  premium_interactions: 'Prem',
  chat: 'Chat',
  completions: 'Compl',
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

export function shortLabelOf(bucket) {
  const key = typeof bucket === 'string' ? bucket.trim() : ''

  return Object.hasOwn(SHORT_LABELS, key) ? SHORT_LABELS[key] : labelOf(bucket)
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

/** When a bucket resets, as epoch ms, from its timestamp strings or the fallback. */
function resetDateOf(status, fallbackResetAt = null) {
  const candidates = [status?.reset_time, status?.quota_reset_date_utc, status?.quota_reset_date, fallbackResetAt]
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const at = Date.parse(candidate)
      if (!Number.isNaN(at)) return at
    }
  }

  return undefined
}

/** Seconds until a bucket resets, from relative seconds or timestamp strings. */
export function resetInSecondsOf(status, fallbackResetAt = null, nowMs = Date.now()) {
  if (isNumber(status?.reset_in_seconds)) return Math.max(0, status.reset_in_seconds)

  const at = resetDateOf(status, fallbackResetAt)

  return at === undefined ? undefined : Math.max(0, (at - nowMs) / 1000)
}

/**
 * Seconds in the calendar month that ends at `resetMs` (UTC). The day is
 * clamped, so one month before 31 March is the last day of February. This
 * assumes the quota resets monthly.
 */
function monthEndingAt(resetMs) {
  const start = new Date(resetMs)
  const day = start.getUTCDate()
  // Day 0 of a month is the last day of the month before it.
  const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 0)).getUTCDate()
  start.setUTCMonth(start.getUTCMonth() - 1, Math.min(day, lastDay))

  return (resetMs - start.getTime()) / 1000
}

/**
 * The quota window in seconds: `window_seconds` when valid, else the month
 * before the reset date. A reset given as `reset_in_seconds` has no date, so
 * it gets `MONTH_SECONDS`.
 */
function windowOf(status, fallbackResetAt) {
  if (isNumber(status.window_seconds) && status.window_seconds > 0) return status.window_seconds

  const at = isNumber(status.reset_in_seconds) ? undefined : resetDateOf(status, fallbackResetAt)

  return at === undefined ? MONTH_SECONDS : monthEndingAt(at)
}

/**
 * The cached quota that is still current at `nowMs`: null when the cache's own
 * reset date has passed, else without the buckets whose reset date has passed.
 */
export function currentQuota(cache, nowMs) {
  if (cache === null || typeof cache !== 'object') return null

  const passed = at => at !== undefined && at <= nowMs
  if (passed(resetDateOf(null, cache.quota_reset_date_utc) ?? resetDateOf(null, cache.quota_reset_date))) {
    return null
  }

  const current = { ...cache }
  for (const key of ['quota_snapshots', 'quota']) {
    if (cache[key] !== null && typeof cache[key] === 'object') {
      current[key] = Object.fromEntries(
        Object.entries(cache[key]).filter(([, status]) => !passed(resetDateOf(status))),
      )
    }
  }

  return current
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

  return limitDialOf({
    id: bucket,
    label: labelOf(bucket),
    short: shortLabelOf(bucket),
    used: clamp((1 - remainingFraction) * 100, 0, 100),
    remaining: resetInSecondsOf(status, fallbackResetAt, nowMs),
    window: windowOf(status, fallbackResetAt),
    nowMs,
  })
}

function bucketRank(id) {
  const index = BUCKET_ORDER.indexOf(id)
  return index === -1 ? BUCKET_ORDER.length : index
}

/** The dials to draw: context first, then plan-limit buckets in display order. */
export function dialsOf(payload, nowMs = Date.now()) {
  if (payload === null || typeof payload !== 'object') return []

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

  const contextPercent = contextPercentOf(payload.context_window)
  if (contextPercent === undefined) return limits

  // Session fallback: note total_premium_requests on the context dial when no quota dials exist.
  const count = payload.cost?.total_premium_requests
  const note =
    limits.length === 0 && isNumber(count) && count >= 0 ? `${count} ${count === 1 ? 'req' : 'reqs'}` : undefined
  const detail = modelLabelOf(payload.model)

  return [contextDial(Math.round(contextPercent), { detail, note }), ...limits]
}
