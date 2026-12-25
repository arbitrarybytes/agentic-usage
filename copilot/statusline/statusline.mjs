#!/usr/bin/env node
// usage-meter status line for the GitHub Copilot CLI.
//
// Copilot CLI runs this command with the session's state as JSON on stdin and
// displays what it prints. Zero network calls, never throws: on empty or
// malformed input it prints nothing and exits cleanly.

import { colorEnabled, computeDeltas, currentQuota, dialsOf, render, resolveLayout } from './meter.mjs'
import { readQuotaCache, readState, resolveQuotaFile, resolveStateFile, writeState } from './state.mjs'

let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => (input += chunk))
process.stdin.on('end', () => {
  let out = ''
  try {
    const parsed = JSON.parse(input)
    let payload = parsed !== null && typeof parsed === 'object' ? parsed : null

    if (payload) {
      const hasQuota =
        (payload.quota_snapshots !== null && typeof payload.quota_snapshots === 'object') ||
        (payload.quota !== null && typeof payload.quota === 'object')

      if (!hasQuota) {
        const nowMs = Date.now()
        const cache = currentQuota(readQuotaCache(resolveQuotaFile(process.env), nowMs), nowMs)
        if (cache) {
          payload = {
            ...payload,
            ...(cache.quota_snapshots !== undefined && { quota_snapshots: cache.quota_snapshots }),
            ...(cache.quota !== undefined && { quota: cache.quota }),
            ...(cache.quota_reset_date_utc !== undefined && {
              quota_reset_date_utc: cache.quota_reset_date_utc,
            }),
            ...(cache.quota_reset_date !== undefined && {
              quota_reset_date: cache.quota_reset_date,
            }),
          }
        }
      }

      const width = payload.terminal_width > 0 ? payload.terminal_width : 80
      const nowMs = Date.now()
      const stateFile = resolveStateFile(process.env)
      const prevState = readState(stateFile)
      const rawDials = dialsOf(payload, nowMs)
      const { dials, nextState, changed } = computeDeltas(rawDials, prevState, nowMs)

      if (changed) writeState(stateFile, nextState)
      const layout = resolveLayout(process.argv.slice(2), process.env)
      out = render(dials, { width, layout, color: colorEnabled(process.env) })
    }
  } catch {
    out = ''
  }

  if (out !== '') process.stdout.write(`${out}\n`)
})
