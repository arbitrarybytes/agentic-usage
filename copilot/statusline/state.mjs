// Where the Copilot CLI status line keeps its state between runs, and the
// optional local quota cache it reads. Reading and writing state are shared
// with the other meters, in shared/state.mjs. Every I/O error is swallowed so
// the status line never throws.

import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { resolveStateFile as resolveFrom } from '../../shared/state.mjs'

export { readState, writeState } from '../../shared/state.mjs'

/** A quota cache file older than this is no longer current. */
export const QUOTA_CACHE_MAX_AGE_MS = 24 * 60 * 60_000

/**
 * The state file: `AGENTIC_USAGE_COPILOT_STATE_FILE` when set, else
 * `~/.copilot/usage-state.json`, else a file in the temp folder.
 */
export function resolveStateFile(env = process.env) {
  return resolveFrom(env, {
    envVar: 'AGENTIC_USAGE_COPILOT_STATE_FILE',
    homeParts: ['.copilot', 'usage-state.json'],
    tmpName: 'agentic-usage-copilot-state.json',
  })
}

/**
 * Resolves the optional local quota cache file path.
 * Checks `AGENTIC_USAGE_COPILOT_QUOTA_FILE`, then `~/.copilot/usage-quota.json`,
 * returning `null` if the home directory is unavailable.
 */
export function resolveQuotaFile(env = process.env) {
  const override =
    typeof env.AGENTIC_USAGE_COPILOT_QUOTA_FILE === 'string'
      ? env.AGENTIC_USAGE_COPILOT_QUOTA_FILE.trim()
      : ''
  if (override !== '') return override

  try {
    const home = homedir()
    if (home) return join(home, '.copilot', 'usage-quota.json')
  } catch {
    // No home directory available.
  }

  return null
}

/**
 * Reads an optional local quota cache JSON file.
 * Returns the parsed object if it contains `quota_snapshots` or `quota` and the
 * file was written within `QUOTA_CACHE_MAX_AGE_MS`, else `null`.
 */
export function readQuotaCache(filePath, nowMs = Date.now()) {
  if (typeof filePath !== 'string' || filePath === '') return null

  try {
    if (nowMs - statSync(filePath).mtimeMs > QUOTA_CACHE_MAX_AGE_MS) return null

    // Windows PowerShell 5.1 writes a byte-order mark, which JSON.parse rejects.
    const parsed = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''))
    if (parsed !== null && typeof parsed === 'object') {
      const hasSnapshots =
        parsed.quota_snapshots !== null && typeof parsed.quota_snapshots === 'object'
      const hasQuota = parsed.quota !== null && typeof parsed.quota === 'object'
      if (hasSnapshots || hasQuota) return parsed
    }
  } catch {
    // Missing, unreadable, or invalid cache is ignored.
  }

  return null
}
