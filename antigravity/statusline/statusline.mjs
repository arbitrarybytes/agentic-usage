#!/usr/bin/env node
// usage-meter status line for the Antigravity CLI (agy).
//
// agy runs this whenever its state changes, at most every 300 ms, with the
// session's state as JSON on stdin, and shows what it prints. It must finish
// within 5 seconds, and 30 failures in a row turn it off for the session, so
// it never throws: on input it can't read it prints nothing.

import { dialsOf, render } from './meter.mjs'

let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => (input += chunk))
process.stdin.on('end', () => {
  let out = ''
  try {
    const payload = JSON.parse(input)
    const width = Number.isFinite(payload?.terminal_width) ? payload.terminal_width : 80
    const color = !('NO_COLOR' in process.env)

    out = render(dialsOf(payload, Date.now()), { width, color })
  } catch {
    out = ''
  }
  process.stdout.write(out)
})
