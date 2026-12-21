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
async function probeAgyUsage({ timeoutMs = 2000 } = {}) {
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
 * Returns a normalized snapshot for the MCP App UI.
 * Never throws: returns `{ available: false, ... }` when no source has data.
 */
export async function getUsageSnapshot({
  stateFile = resolveStateFile(process.env),
  allowCli = true,
  nowMs = Date.now(),
  cliProbe = probeAgyUsage,
} = {}) {
  const prevState = readState(stateFile)

  if (allowCli) {
    const payload = await cliProbe()
    if (payload) {
      const rawDials = dialsOf(payload, nowMs)
      if (rawDials.length > 0) {
        // Save what was read, as the status line does, so both measure
        // deltas from the same baseline.
        const { dials, nextState, changed } = computeDeltas(rawDials, prevState, nowMs)
        const family = familyOf(payload.model)
        if (changed || prevState.family !== family) writeState(stateFile, { ...nextState, family })
        return {
          available: true,
          source: 'agy-cli',
          updatedAt: new Date(nowMs).toISOString(),
          dials: forPanel(dials),
        }
      }
    }
  }

  const stateDials = dialsFromState(prevState, nowMs)
  if (stateDials.length > 0) {
    return {
      available: true,
      source: 'state-file',
      updatedAt: new Date(nowMs).toISOString(),
      dials: forPanel(stateDials),
    }
  }

  return {
    available: false,
    source: 'none',
    updatedAt: new Date(nowMs).toISOString(),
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
