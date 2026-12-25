#!/usr/bin/env node
// usage-meter status line for the Antigravity CLI (agy).
//
// agy runs this whenever its state changes, at most every 300 ms, with the
// session's state as JSON on stdin, and shows what it prints. It must finish
// within 5 seconds, and 30 failures in a row turn it off for the session, so
// it never throws: on input it can't read it prints nothing.

import { colorEnabled, computeDeltas, dialsOf, familyOf, render, resolveLayout } from './meter.mjs'
import { readState, resolveStateFile, writeState } from './state.mjs'

let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => (input += chunk))
process.stdin.on('end', () => {
  let out = ''
  try {
    const payload = JSON.parse(input)
    const width = payload?.terminal_width > 0 ? payload.terminal_width : 80
    const nowMs = Date.now()
    const stateFile = resolveStateFile(process.env)
    const prevState = readState(stateFile)
    const { dials, nextState, changed } = computeDeltas(dialsOf(payload, nowMs), prevState, nowMs)

    // The model's quota family, so the panel's fallback shows the same buckets.
    const family = familyOf(payload?.model)
    if (changed || prevState.family !== family) writeState(stateFile, { ...nextState, family })
    const layout = resolveLayout(process.argv.slice(2), process.env)
    out = render(dials, { width, layout, color: colorEnabled(process.env) })
  } catch {
    out = ''
  }
  process.stdout.write(out)
})
