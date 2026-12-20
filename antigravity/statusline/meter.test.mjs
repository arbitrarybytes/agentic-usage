// Run with: node --test antigravity/statusline/
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { dialsOf, duration, familyOf, limitDial, render } from './meter.mjs'

const HOUR = 3600
const NOW = Date.parse('2026-01-05T12:00:00Z')
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'statusline.mjs')
const strip = text => text.replace(/\x1b\[[0-9;]*m/g, '')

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
  // 18% left at 82% per 190 minutes: about 42 minutes.
  assert.equal(dial.caption, 'out in 42m')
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
  assert.equal(week(100, 1).caption, 'limit reached, resets in 1d')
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

test('a wide terminal gets two rows: bars, then captions', () => {
  const lines = strip(render(dialsOf(PAYLOAD, NOW), { width: 120 })).split('\n')

  assert.equal(lines.length, 2)
  assert.match(lines[0], /^Context ██░░░░░░░░  14% {3}5-hour  ██████┃██░  82% {3}Weekly  ██┃░░░░░░░  20%$/)
  assert.match(lines[1], /^Gemini 4 Argon \(Medium\) +out in 42m +resets in 5d$/)
})

test('a narrow terminal gets one dial to a row, within its width', () => {
  const lines = strip(render(dialsOf(PAYLOAD, NOW), { width: 50 })).split('\n')

  assert.equal(lines.length, 3)
  for (const line of lines) assert.ok(line.length <= 50, line)
  assert.match(lines[1], /^5-hour .* 82%  out in 42m$/)
})

test('colour is ANSI, and off without it', () => {
  const dials = dialsOf(PAYLOAD, NOW)

  assert.match(render(dials, { color: true }), /\x1b\[33;1m 82%/)
  assert.doesNotMatch(render(dials, { color: false }), /\x1b/)
})

test('the script reads stdin and prints the status line, or nothing on bad input', () => {
  const run = input => execFileSync(process.execPath, [SCRIPT], { input, env: { ...process.env, NO_COLOR: '1' } }).toString()

  assert.match(run(JSON.stringify(PAYLOAD)), /^Context /)
  assert.equal(run('not json'), '')
  assert.equal(run(''), '')
})
