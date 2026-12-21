// Reads live Antigravity usage from `agy usage --json` (when available) or
// falls back to the shared statusline state file, normalizing into dials that
// match the Claude Code and Antigravity CLI meters.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import {
  captionWithDelta,
  computeDeltas,
  dialsOf,
  familyOf,
  limitsOf,
  STALE_STATE_MS,
} from '../statusline/meter.mjs'
import { readState, resolveStateFile, writeState } from '../statusline/state.mjs'

const execFileAsync = promisify(execFile)

/**
 * Attempts to read JSON usage data from `agy usage --json`.
 * Returns `null` if `agy` is missing, times out, fails, or returns non-JSON.
 */
async function probeAgyUsage({ timeoutMs = 15000 } = {}) {
  try {
    const isWin = process.platform === 'win32'
    const { stdout } = await execFileAsync('agy', ['usage', '--json'], {
      timeout: timeoutMs,
      windowsHide: true,
      shell: isWin,
      maxBuffer: 512 * 1024,
    })
    const trimmed = String(stdout ?? '').trim()
    if (trimmed === '') return null
    const parsed = JSON.parse(trimmed)
    return parsed !== null && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** The panel's dials carry the delta in the caption, since the UI shows it as text. */
const forPanel = dials => dials.map(dial => ({ ...dial, caption: captionWithDelta(dial) }))

/**
 * Rebuilds limit dials from the status line's saved state. Only buckets the
 * status line saw within `staleMs`, whose window hasn't reset since, and that
 * belong to the session's quota family are shown: anything else would be an
 * old figure passed off as current.
 */
export function dialsFromState(state, nowMs, { staleMs = STALE_STATE_MS } = {}) {
  const buckets = state?.buckets && typeof state.buckets === 'object' ? state.buckets : {}
  const quota = {}
  for (const [id, entry] of Object.entries(buckets)) {
    if (entry === null || typeof entry !== 'object' || !Number.isFinite(entry.used)) continue
    const seenAt = Number.isFinite(entry.seenAt) ? entry.seenAt : entry.changedAt
    if (!Number.isFinite(seenAt) || nowMs - seenAt > staleMs) continue
    const hasReset = Number.isFinite(entry.resetAtMs)
    if (hasReset && entry.resetAtMs <= nowMs) continue

    quota[id] = {
      remaining_fraction: 1 - entry.used / 100,
      ...(hasReset && { reset_in_seconds: (entry.resetAtMs - nowMs) / 1000 }),
    }
  }

  const family = state?.family === '3p' ? '3p' : 'gemini'
  // Usage equals the saved figure, so this only carries a delta still inside its TTL.
  return computeDeltas(limitsOf(quota, family, nowMs), state, nowMs).dials
}

/**
 * Normalizes `agy usage --json` output into the status line payload shape
 * expected by `dialsOf`. The CLI nests quota buckets under
 * `command.data.groups[].buckets[]`, while status line payloads use `quota`.
 */
export function normalizeCliPayload(payload) {
  if (payload === null || typeof payload !== 'object') return null
  if (payload.quota && typeof payload.quota === 'object' && Object.keys(payload.quota).length > 0) return payload

  const groups = payload.command?.data?.groups
  if (!Array.isArray(groups)) return payload

  const quota = {}
  for (const group of groups) {
    const buckets = group?.buckets
    if (!Array.isArray(buckets)) continue
    for (const bucket of buckets) {
      if (bucket && typeof bucket === 'object' && typeof bucket.id === 'string') {
        quota[bucket.id] = bucket
      }
    }
  }

  return Object.keys(quota).length > 0 ? { ...payload, quota } : payload
}

/** True when a payload explicitly identifies a model. */
function hasModelInfo(model) {
  return Boolean(
    model &&
      typeof model === 'object' &&
      (String(model.id ?? '').trim() !== '' || String(model.display_name ?? '').trim() !== ''),
  )
}

/**
 * Returns a normalized snapshot for the MCP App UI.
 * Never throws: returns `{ available: false, ... }` when no source has data.
 */
export async function getUsageSnapshot({
  stateFile = resolveStateFile(process.env),
  allowCli = true,
  nowMs,
  cliProbe = probeAgyUsage,
} = {}) {
  const prevState = readState(stateFile)

  if (allowCli) {
    const payload = normalizeCliPayload(await cliProbe())
    const now = nowMs ?? Date.now()
    if (payload) {
      const explicitModel = hasModelInfo(payload.model)
      const family = explicitModel ? familyOf(payload.model) : prevState.family === '3p' ? '3p' : 'gemini'
      const rawDials = dialsOf(
        explicitModel ? payload : { ...payload, model: { id: family } },
        now,
      )
      if (rawDials.length > 0) {
        // Save what was read, as the status line does, so both measure
        // deltas from the same baseline. Preserve saved family when the CLI omits model.
        const { dials, nextState, changed } = computeDeltas(rawDials, prevState, now)
        const savedFamily = explicitModel ? family : prevState.family
        if (changed || prevState.family !== savedFamily) {
          writeState(stateFile, { ...nextState, ...(savedFamily ? { family: savedFamily } : {}) })
        }
        return {
          available: true,
          source: 'agy-cli',
          updatedAt: new Date(now).toISOString(),
          dials: forPanel(dials),
        }
      }
    }
  }

  const now = nowMs ?? Date.now()
  const stateDials = dialsFromState(prevState, now)
  if (stateDials.length > 0) {
    return {
      available: true,
      source: 'state-file',
      updatedAt: new Date(now).toISOString(),
      dials: forPanel(stateDials),
    }
  }

  return {
    available: false,
    source: 'none',
    updatedAt: new Date(now).toISOString(),
    reason: 'No live data from `agy usage --json`, and nothing current in the status line state file.',
    dials: [],
  }
}

/** Formats a compact text summary for the model (`content` field of CallToolResult). */
export function formatSnapshotText(snapshot) {
  if (!snapshot.available || snapshot.dials.length === 0) {
    return snapshot.reason || 'Usage snapshot is currently unavailable.'
  }
  const parts = snapshot.dials.map(d => {
    const cap = d.caption ? ` (${d.caption})` : ''
    return `${d.label}: ${d.percent}%${cap}`
  })
  return `Usage [${snapshot.source}]: ${parts.join(' | ')}`
}
