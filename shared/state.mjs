// The small JSON file a status line keeps between runs, so it can show
// per-turn deltas although each run is a new process. Zero dependencies;
// every I/O error is swallowed so a status line never throws.

import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export const emptyState = () => ({ version: 1, buckets: {} })

/**
 * The state file's path: the `envVar` override when set, else `homeParts`
 * under the home directory, else `tmpName` in the system temp folder.
 */
export function resolveStateFile(env, { envVar, homeParts, tmpName }) {
  const override = typeof env?.[envVar] === 'string' ? env[envVar].trim() : ''
  if (override !== '') return override

  try {
    const home = homedir()
    if (home) return join(home, ...homeParts)
  } catch {
    // Fall through to tmpdir.
  }

  return join(tmpdir(), tmpName)
}

/** Reads the saved state, or an empty state when it's missing or unreadable. */
export function readState(filePath) {
  try {
    // Windows PowerShell 5.1 writes a byte-order mark, which JSON.parse rejects.
    const parsed = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''))
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      parsed.version === 1 &&
      parsed.buckets !== null &&
      typeof parsed.buckets === 'object'
    ) {
      return parsed
    }
  } catch {
    // Missing or unreadable file starts fresh.
  }

  return emptyState()
}

/**
 * Writes the state through a temp file and a rename, so a reader never sees
 * half a file. On failure (another process holding the file on Windows, say)
 * the temp file is removed and `false` returned.
 */
export function writeState(filePath, state) {
  const tmp = `${filePath}.${process.pid}.tmp`
  try {
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(tmp, JSON.stringify(state), 'utf8')
    renameSync(tmp, filePath)
    return true
  } catch {
    try {
      unlinkSync(tmp)
    } catch {
      // Never written, or already gone.
    }
    return false
  }
}
