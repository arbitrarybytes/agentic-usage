// Run with: node --test antigravity/statusline/
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { computeDeltas, dialsOf, duration, familyOf, fitCaption, limitDial, render } from './meter.mjs'
import { readState, writeState } from './state.mjs'

const HOUR = 3600
const NOW = Date.parse('2026-01-05T12:00:00Z')
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'statusline.mjs')
const strip = text => text.replace(/\x1b\[[0-9;]*m/g, '')
const withoutColorEnv = () => {
  const { NO_COLOR: _n, TERM: _t, ...env } = process.env
  return env
}

// Shaped like agy's documented payload; example figures only.
const PAYLOAD = {
  version: '1.5.30',
  product: 'antigravity',
  model: { id: 'gemini-4-argon', display_name: 'Gemini 4 Argon (Medium)', effort: 'medium' },
  context_window: {
    total_input_tokens: 88244,
    total_output_tokens: 5120,
    context_window_size: 1048576,
    used_percentage: 14.24,
    remaining_percentage: 85.76,
    current_usage: null,
  },
  quota: {
    // 3h10m into the 5-hour window (63%), 82% used: runs out before the reset.
    'gemini-5h': { remaining_fraction: 0.18, reset_in_seconds: 110 * 60 },
    // 2 days into the week, 20% used: on pace.
    'gemini-weekly': { remaining_fraction: 0.8, reset_in_seconds: 5 * 24 * HOUR },
    '3p-5h': { remaining_fraction: 1, reset_in_seconds: 5 * HOUR, disabled: true },
    '3p-weekly': { remaining_fraction: 0.5, reset_in_seconds: 3 * 24 * HOUR },
  },
  terminal_width: 120,
}

test('durations read the way the Claude Code meter shows them', () => {
  assert.equal(duration(110 * 60), '1h 50m')
  assert.equal(duration(14 * HOUR), '14h')
  assert.equal(duration(76 * HOUR), '3d 4h')
  assert.equal(duration(20), '1m')
})

test('a Gemini model gets context and the Gemini limits, shortest window first', () => {
  const dials = dialsOf(PAYLOAD, NOW)

  assert.deepEqual(dials.map(d => d.label), ['Context', '5-hour', 'Weekly'])
  assert.equal(dials[0].percent, 14)
  assert.equal(dials[0].caption, 'Gemini 4 Argon (Medium)')
})

test('a limit burning faster than the clock says when it runs out', () => {
  const dial = limitDial('gemini-5h', PAYLOAD.quota['gemini-5h'], NOW)

  assert.equal(dial.percent, 82)
  assert.equal(dial.band, 'amber')
  assert.equal(dial.isWarning, true)
  // 18% left at 82% per 190 minutes: about 42 minutes. The reset time stays.
  assert.equal(dial.resets, 'resets in 1h 50m')
  assert.equal(dial.runsOut, 'runs out in ~42m')
  assert.equal(dial.caption, 'resets in 1h 50m · runs out in ~42m')
  assert.equal(dial.short, '5h')
  assert.equal(Math.round(dial.pace), 63)
})

test('a limit on pace says when it resets, in green', () => {
  const dial = limitDial('gemini-weekly', PAYLOAD.quota['gemini-weekly'], NOW)

  assert.equal(dial.band, 'green')
  assert.equal(dial.caption, 'resets in 5d')
})

test('colour bands: amber at 70 or 10 ahead of pace, red at 90', () => {
  const week = (used, daysLeft) =>
    limitDial('gemini-weekly', { remaining_fraction: 1 - used / 100, reset_in_seconds: daysLeft * 24 * HOUR }, NOW)

  assert.equal(week(69, 0.5).band, 'green')
  assert.equal(week(70, 0.5).band, 'amber')
  // 1 day in is 14% of the window; 25% used is 11 points ahead.
  assert.equal(week(25, 6).band, 'amber')
  assert.equal(week(91, 0.5).band, 'red')
  assert.equal(week(100, 1).caption, 'limit reached · resets in 1d')
})

test('reset_time stands in when reset_in_seconds is missing', () => {
  const dial = limitDial('gemini-5h', { remaining_fraction: 0.9, reset_time: '2026-01-05T14:00:00Z' }, NOW)

  assert.equal(dial.caption, 'resets in 2h')
})

test('a non-Gemini model draws on the 3p buckets, skipping disabled ones', () => {
  const claude = { ...PAYLOAD, model: { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' } }

  assert.equal(familyOf(claude.model), '3p')
  assert.deepEqual(dialsOf(claude, NOW).map(d => d.id), ['context', '3p-weekly'])
})

test('with no 3p figures, a non-Gemini model falls back to the Gemini buckets', () => {
  const other = {
    ...PAYLOAD,
    model: { id: 'gpt-oss', display_name: 'GPT-OSS' },
    quota: { 'gemini-5h': PAYLOAD.quota['gemini-5h'] },
  }

  assert.deepEqual(dialsOf(other, NOW).map(d => d.id), ['context', 'gemini-5h'])
})

test('missing or malformed fields draw nothing rather than fail', () => {
  assert.deepEqual(dialsOf({}, NOW), [])
  assert.deepEqual(dialsOf(null, NOW), [])
  assert.deepEqual(dialsOf({ quota: { 'gemini-5h': { reset_in_seconds: 10 } } }, NOW), [])
  assert.equal(render([]), '')
})

test('the full layout in a wide terminal gets two rows: bars, then captions', () => {
  const lines = strip(render(dialsOf(PAYLOAD, NOW), { width: 120, layout: 'full' })).split('\n')

  assert.equal(lines.length, 2)
  assert.match(lines[0], /^Context ██░░░░░░░░  14% {3}5-hour  ██████┃██░  82% +Weekly  ██┃░░░░░░░  20%$/)
  assert.match(lines[1], /^Gemini 4 Argon \(Medium\) {3}resets in 1h 50m · runs out in ~42m {3}resets in 5d$/)
})

test('the full layout in a narrow terminal gets one dial to a row, within its width', () => {
  const lines = strip(render(dialsOf(PAYLOAD, NOW), { width: 50, layout: 'full' })).split('\n')

  assert.equal(lines.length, 3)
  for (const line of lines) assert.ok(line.length <= 50, line)
  assert.match(lines[1], /^5-hour .* 82%  resets 1h 50m · out ~42m$/)
})

test('colour is ANSI, and off without it', () => {
  const dials = dialsOf(PAYLOAD, NOW)

  assert.match(render(dials, { color: true }), /\x1b\[33;1m82%/)
  assert.match(render(dials, { color: true, layout: 'full' }), /\x1b\[33;1m 82%/)
  assert.doesNotMatch(render(dials, { color: false }), /\x1b/)
})

test('the script reads stdin and prints the status line, or nothing on bad input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-usage-test-'))
  const stateFile = join(dir, 'usage-state.json')
  try {
    const run = input =>
      execFileSync(process.execPath, [SCRIPT], {
        input,
        env: { ...process.env, NO_COLOR: '1', AGENTIC_USAGE_STATE_FILE: stateFile },
      }).toString()

    assert.match(run(JSON.stringify(PAYLOAD)), /^Ctx /)
    assert.equal(run('not json'), '')
    assert.equal(run(''), '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('computeDeltas tracks increases, preserves within TTL, expires, and resets', () => {
  const base = dialsOf(PAYLOAD, NOW)
  const first = computeDeltas(base, { version: 1, buckets: {} }, NOW)

  assert.equal(first.changed, true)
  assert.equal(first.dials[1].delta, undefined)

  // Usage rises by 3% on gemini-5h (0.18 -> 0.15 remaining_fraction).
  const higher = {
    ...PAYLOAD,
    quota: {
      ...PAYLOAD.quota,
      'gemini-5h': { remaining_fraction: 0.15, reset_in_seconds: 109 * 60 },
    },
  }
  const second = computeDeltas(dialsOf(higher, NOW + 60_000), first.nextState, NOW + 60_000)

  assert.equal(second.changed, true)
  assert.equal(Math.round(second.dials[1].delta), 3)
  assert.match(strip(render(second.dials, { width: 120 })), /85% \(\+3%\) resets in 1h 49m · runs out in ~\S+/)
  assert.match(strip(render(second.dials, { width: 120, layout: 'full' })), /runs out in ~\S+ \(\+3%\)/)

  // Unchanged call within TTL preserves the delta without rewriting state.
  const third = computeDeltas(dialsOf(higher, NOW + 90_000), second.nextState, NOW + 90_000)
  assert.equal(third.changed, false)
  assert.equal(Math.round(third.dials[1].delta), 3)

  // After TTL expires, delta disappears and state updates.
  const expired = computeDeltas(dialsOf(higher, NOW + 10 * 60_000), second.nextState, NOW + 10 * 60_000)
  assert.equal(expired.changed, true)
  assert.equal(expired.dials[1].delta, undefined)

  // Window reset clears delta immediately.
  const reset = {
    ...PAYLOAD,
    quota: {
      ...PAYLOAD.quota,
      'gemini-5h': { remaining_fraction: 0.99, reset_in_seconds: 5 * HOUR },
    },
  }
  const afterReset = computeDeltas(dialsOf(reset, NOW + 120_000), second.nextState, NOW + 120_000)
  assert.equal(afterReset.changed, true)
  assert.equal(afterReset.dials[1].delta, undefined)
})

test('statusline.mjs persists state and prints (+delta%) across invocations', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-usage-delta-'))
  const stateFile = join(dir, 'usage-state.json')
  try {
    const run = payload =>
      execFileSync(process.execPath, [SCRIPT], {
        input: JSON.stringify(payload),
        env: { ...process.env, NO_COLOR: '1', AGENTIC_USAGE_STATE_FILE: stateFile },
      }).toString()

    const firstOut = strip(run(PAYLOAD))
    assert.doesNotMatch(firstOut, /\(\+/)

    const bumped = {
      ...PAYLOAD,
      quota: {
        ...PAYLOAD.quota,
        'gemini-5h': { remaining_fraction: 0.15, reset_in_seconds: 109 * 60 },
      },
    }
    const secondOut = strip(run(bumped))
    assert.match(secondOut, /\(\+3%\)/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('state helpers handle missing, corrupt, and valid files safely', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-usage-state-'))
  const file = join(dir, 'state.json')
  try {
    assert.deepEqual(readState(file), { version: 1, buckets: {} })

    writeFileSync(file, '{broken json', 'utf8')
    assert.deepEqual(readState(file), { version: 1, buckets: {} })

    const sample = { version: 1, buckets: { 'gemini-5h': { used: 42, delta: 2, changedAt: NOW } } }
    assert.equal(writeState(file, sample), true)
    assert.deepEqual(readState(file), sample)
    assert.deepEqual(readdirSync(dir), ['state.json'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a saved bucket older than an hour is no baseline: no delta, fresh start', () => {
  const dials = dialsOf(PAYLOAD, NOW)
  const used = dials[1].used
  const yesterday = NOW - 24 * HOUR * 1000
  const old = { version: 1, buckets: { [dials[1].id]: { used: used - 40, delta: 0, changedAt: yesterday, seenAt: yesterday } } }

  const result = computeDeltas(dials, old, NOW)
  assert.equal(result.dials[1].delta, undefined)
  assert.equal(result.changed, true)
  assert.equal(result.nextState.buckets[dials[1].id].used, used)
  assert.equal(result.nextState.buckets[dials[1].id].seenAt, NOW)
  assert.doesNotMatch(strip(render(result.dials, { width: 120 })), /\(\+/)

  // Entries saved before seenAt existed are aged by changedAt.
  const legacy = { version: 1, buckets: { [dials[1].id]: { used: used - 40, delta: 0, changedAt: yesterday } } }
  assert.equal(computeDeltas(dials, legacy, NOW).dials[1].delta, undefined)
})

test('an unchanged bucket refreshes its seenAt at most once a minute', () => {
  const dials = dialsOf(PAYLOAD, NOW)
  const first = computeDeltas(dials, { version: 1, buckets: {} }, NOW)

  assert.equal(computeDeltas(dials, first.nextState, NOW + 30_000).changed, false)
  const later = computeDeltas(dials, first.nextState, NOW + 61_000)
  assert.equal(later.changed, true)
  assert.equal(later.nextState.buckets[dials[1].id].seenAt, NOW + 61_000)
  assert.equal(later.nextState.buckets[dials[1].id].changedAt, NOW)

  // Seen every minute, a bucket idle for two hours still measures the next turn.
  let state = first.nextState
  for (let t = 60_000; t <= 2 * HOUR * 1000; t += 60_000) state = computeDeltas(dials, state, NOW + t).nextState
  const bumped = dials.map((d, i) => (i === 1 ? { ...d, used: d.used + 3 } : d))
  const after = computeDeltas(bumped, state, NOW + 2 * HOUR * 1000 + 1)
  assert.equal(Math.round(after.dials[1].delta), 3)
})

test('a long caption keeps its reset time, else it is cut and the delta tag kept', () => {
  const dial = { caption: 'limit reached · resets in 4h 59m', delta: 3 }
  assert.equal(fitCaption(dial, 23), 'full · resets 4h 59m')
  assert.equal(fitCaption({ caption: 'out in 34m, a long note', delta: 3 }, 23), 'out in 34m, a lo… (+3%)')

  // "resets in" shortens to "resets" before anything is cut.
  assert.equal(fitCaption({ caption: 'resets in 4d 23h', delta: 1.5 }, 23), 'resets 4d 23h (+1.5%)')
  assert.equal(fitCaption({ caption: 'out in 34m', delta: 3 }, 23), 'out in 34m (+3%)')
  assert.equal(fitCaption({ caption: '', delta: 3 }, 23), '(+3%)')
  // Too narrow for both, the tag wins; no delta, plain truncation.
  assert.equal(fitCaption({ caption: 'limit reached', delta: 3 }, 8), '(+3%)')
  assert.equal(fitCaption({ caption: 'limit reached · resets in 4h 59m' }, 23), 'full · resets 4h 59m')

  const full = {
    ...PAYLOAD,
    quota: { ...PAYLOAD.quota, 'gemini-5h': { remaining_fraction: 0, reset_in_seconds: 4 * HOUR + 59 * 60 } },
  }
  const dials = dialsOf(full, NOW).map(d => (d.id === 'gemini-5h' ? { ...d, delta: 3 } : d))
  // The reset time is whole, so the tag is dropped to make room for it.
  const out = strip(render(dials, { width: 50, layout: 'full' }))
  assert.match(out, /full · resets 4h 59m/)
  assert.doesNotMatch(out, /\(\+3%\)/)
})

test('colour is off with NO_COLOR or TERM=dumb', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-usage-color-'))
  try {
    const run = extra =>
      execFileSync(process.execPath, [SCRIPT], {
        input: JSON.stringify(PAYLOAD),
        env: { ...withoutColorEnv(), AGENTIC_USAGE_STATE_FILE: join(dir, 's.json'), ...extra },
      }).toString()

    assert.match(run({ TERM: 'xterm-256color' }), /\x1b\[/)
    assert.doesNotMatch(run({ TERM: 'dumb' }), /\x1b\[/)
    assert.doesNotMatch(run({ NO_COLOR: '1' }), /\x1b\[/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the script saves the model's quota family for the panel", () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-usage-family-'))
  const stateFile = join(dir, 'usage-state.json')
  try {
    const run = payload =>
      execFileSync(process.execPath, [SCRIPT], {
        input: JSON.stringify(payload),
        env: { ...process.env, NO_COLOR: '1', AGENTIC_USAGE_STATE_FILE: stateFile },
      })

    run(PAYLOAD)
    assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).family, 'gemini')
    run({ ...PAYLOAD, model: { id: 'claude-sonnet', display_name: 'Claude Sonnet' } })
    assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).family, '3p')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a failed write leaves no temp file behind', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-usage-tmp-'))
  try {
    // A directory where the file should be makes the rename fail on every platform.
    const target = join(dir, 'usage-state.json')
    mkdirSync(target)
    assert.equal(writeState(target, { version: 1, buckets: {} }), false)
    assert.deepEqual(readdirSync(dir), ['usage-state.json'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a limit at exactly 100% shows in every layout at every width', () => {
  for (const reset of [{ reset_in_seconds: 110 * 60 }, {}]) {
    const full = { remaining_fraction: 0, ...reset }
    const dials = dialsOf({ ...PAYLOAD, quota: { 'gemini-5h': full, 'gemini-weekly': full } }, NOW)
    for (const layout of ['compact', 'text', 'full', 'grouped']) {
      for (let width = 30; width <= 140; width++) {
        const out = render(dials, { width, layout, color: false })
        const where = `${layout} ${width}: ${out}`
        assert.ok(out.includes('100%'), where)
        assert.match(out, layout === 'full' ? /limit reached|full/ : /limit reached/, where)
        for (const line of out.split('\n')) assert.ok(line.length <= width, where)
      }
    }
  }
})

test('a payload with no quota draws the context dial only', () => {
  const { quota: _quota, ...payload } = PAYLOAD
  assert.equal(render(dialsOf(payload, NOW), { width: 80, color: false }), 'Ctx █░░░░ 14%')
})
