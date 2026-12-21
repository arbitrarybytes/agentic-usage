// Run with: node --test copilot/statusline/meter.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  MONTH_SECONDS,
  computeDeltas,
  contextPercentOf,
  dialsOf,
  duration,
  limitDial,
  modelLabelOf,
  render,
} from './meter.mjs'
import { readQuotaCache, readState, writeState } from './state.mjs'

const DAY = 24 * 3600
const NOW = Date.parse('2026-06-15T12:00:00Z')
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'statusline.mjs')
const strip = text => text.replace(/\x1b\[[0-9;]*m/g, '')

const PAYLOAD = {
  model: { id: 'claude-sonnet-4.5', display_name: 'Claude Sonnet 4.5' },
  context_window: {
    used_percentage: 24.4,
    context_window_size: 200000,
    current_context_tokens: 48800,
  },
  quota_snapshots: {
    premium_interactions: {
      percent_remaining: 18,
      quota_reset_date_utc: '2026-06-25T12:00:00Z',
    },
    chat: {
      remaining: 80,
      entitlement: 100,
      quota_reset_date_utc: '2026-06-25T12:00:00Z',
    },
    completions: {
      unlimited: true,
    },
  },
  terminal_width: 120,
}

test('modelLabelOf handles strings, objects, and missing values', () => {
  assert.equal(modelLabelOf('claude-sonnet-4.5'), 'claude-sonnet-4.5')
  assert.equal(
    modelLabelOf({ id: 'claude-sonnet-4.5', display_name: 'Claude Sonnet 4.5' }),
    'Claude Sonnet 4.5',
  )
  assert.equal(modelLabelOf({ id: 'gpt-5' }), 'gpt-5')
  assert.equal(modelLabelOf({ display_name: '   ', id: 'o3-mini' }), 'o3-mini')
  assert.equal(modelLabelOf(null), '')
  assert.equal(modelLabelOf(undefined), '')
})

test('contextPercentOf reads used_percentage or computes from token counts', () => {
  assert.equal(contextPercentOf({ used_percentage: 42.5, current_context_tokens: 1, context_window_size: 10 }), 42.5)
  assert.equal(contextPercentOf({ used_percentage: 140 }), 100)
  assert.equal(contextPercentOf({ used_percentage: -5 }), 0)
  assert.equal(
    contextPercentOf({ current_context_tokens: 50000, context_window_size: 200000 }),
    25,
  )
  assert.equal(
    contextPercentOf({ last_call_input_tokens: 30000, displayed_context_limit: 100000 }),
    30,
  )
  assert.equal(contextPercentOf({ current_context_tokens: 1000, context_window_size: 0 }), undefined)
  assert.equal(contextPercentOf({}), undefined)
  assert.equal(contextPercentOf(null), undefined)
})

test('duration matches compact format', () => {
  assert.equal(duration(20), '1m')
  assert.equal(duration(110 * 60), '1h 50m')
  assert.equal(duration(14 * 3600), '14h')
  assert.equal(duration(76 * 3600), '3d 4h')
})

test('limitDial supports percent_remaining, remaining+entitlement, remaining_fraction, and skips unlimited/disabled', () => {
  assert.equal(limitDial('completions', { unlimited: true, percent_remaining: 50 }, NOW), undefined)
  assert.equal(limitDial('chat', { disabled: true, remaining_fraction: 0.5 }, NOW), undefined)

  // 20 days into 30-day window (67% pace), 82% used -> runs out before reset.
  const prem = limitDial('premium_interactions', PAYLOAD.quota_snapshots.premium_interactions, NOW)
  assert.equal(prem.label, 'Premium')
  assert.equal(prem.percent, 82)
  assert.equal(prem.band, 'amber')
  assert.equal(prem.isWarning, true)
  assert.match(prem.caption, /^out in /)

  // 20 days into 30-day window, 20% used -> on pace, green.
  const chat = limitDial('chat', PAYLOAD.quota_snapshots.chat, NOW)
  assert.equal(chat.label, 'Chat')
  assert.equal(chat.percent, 20)
  assert.equal(chat.band, 'green')
  assert.equal(chat.caption, 'resets in 10d')

  // 3 days elapsed (10% pace), 25% used -> amber and projected to run out in 9d.
  const ahead = limitDial(
    'premium_interactions',
    { remaining_fraction: 0.75, reset_in_seconds: 27 * DAY },
    NOW,
  )
  assert.equal(ahead.band, 'amber')
  assert.equal(ahead.isWarning, true)
  assert.equal(ahead.caption, 'out in 9d')

  // >= 90% red, 100% limit reached.
  const red = limitDial(
    'premium_interactions',
    { remaining_fraction: 0.08, reset_in_seconds: 5 * DAY },
    NOW,
  )
  assert.equal(red.band, 'red')

  const maxed = limitDial(
    'premium_interactions',
    { remaining_fraction: 0, reset_in_seconds: 2 * DAY },
    NOW,
  )
  assert.equal(maxed.band, 'red')
  assert.equal(maxed.isWarning, true)
  assert.equal(maxed.caption, 'limit reached, resets in 2d')

  // Early in the window (< 2% elapsed): pace projection suppressed.
  const early = limitDial(
    'premium_interactions',
    { remaining_fraction: 0.5, reset_in_seconds: MONTH_SECONDS - 60 },
    NOW,
  )
  assert.equal(early.isWarning, false)
  assert.match(early.caption, /^resets in /)
})

test('dialsOf sorts buckets and falls back to session cost.total_premium_requests', () => {
  const dials = dialsOf(
    {
      ...PAYLOAD,
      quota_snapshots: {
        zeta: { remaining_fraction: 0.9, reset_in_seconds: 10 * DAY },
        chat: { remaining_fraction: 0.8, reset_in_seconds: 10 * DAY },
        alpha: { remaining_fraction: 0.7, reset_in_seconds: 10 * DAY },
        completions: { remaining_fraction: 0.6, reset_in_seconds: 10 * DAY },
        premium_interactions: { remaining_fraction: 0.5, reset_in_seconds: 10 * DAY },
      },
    },
    NOW,
  )
  assert.deepEqual(
    dials.map(d => d.id),
    ['context', 'premium_interactions', 'chat', 'completions', 'alpha', 'zeta'],
  )

  const singular = dialsOf(
    {
      context_window: { used_percentage: 10 },
      cost: { total_premium_requests: 1 },
    },
    NOW,
  )
  assert.equal(singular[0].caption, '1 req')

  const plural = dialsOf(
    {
      model: 'claude-sonnet-4.5',
      context_window: { used_percentage: 10 },
      cost: { total_premium_requests: 4 },
    },
    NOW,
  )
  assert.equal(plural[0].caption, 'claude-sonnet… · 4 reqs')
  assert.ok(plural[0].caption.length <= 23)
})

test('computeDeltas tracks increases, TTL expiry, reset jumps, and drops', () => {
  const base = dialsOf(PAYLOAD, NOW)
  const first = computeDeltas(base, { version: 1, buckets: {} }, NOW)
  assert.equal(first.changed, true)
  assert.equal(first.dials[1].delta, undefined)

  // +3% jump on premium_interactions (18% remaining -> 15% remaining).
  const bumpedPayload = {
    ...PAYLOAD,
    quota_snapshots: {
      ...PAYLOAD.quota_snapshots,
      premium_interactions: {
        ...PAYLOAD.quota_snapshots.premium_interactions,
        percent_remaining: 15,
      },
    },
  }
  const second = computeDeltas(dialsOf(bumpedPayload, NOW + 60_000), first.nextState, NOW + 60_000)
  assert.equal(second.changed, true)
  assert.equal(Math.round(second.dials[1].delta), 3)
  assert.match(render(second.dials, { width: 120, color: false }), /\(\+3%\)/)

  // Unchanged within TTL preserves delta without rewriting state.
  const same = computeDeltas(dialsOf(bumpedPayload, NOW + 90_000), second.nextState, NOW + 90_000)
  assert.equal(same.changed, false)
  assert.equal(Math.round(same.dials[1].delta), 3)

  // TTL expiry clears delta.
  const expired = computeDeltas(
    dialsOf(bumpedPayload, NOW + 10 * 60_000),
    second.nextState,
    NOW + 10 * 60_000,
  )
  assert.equal(expired.changed, true)
  assert.equal(expired.dials[1].delta, undefined)

  // Reset jump clears delta immediately.
  const jumped = {
    ...PAYLOAD,
    quota_snapshots: {
      ...PAYLOAD.quota_snapshots,
      premium_interactions: {
        percent_remaining: 10,
        quota_reset_date_utc: '2026-07-25T12:00:00Z',
      },
    },
  }
  const afterJump = computeDeltas(dialsOf(jumped, NOW + 120_000), second.nextState, NOW + 120_000)
  assert.equal(afterJump.changed, true)
  assert.equal(afterJump.dials[1].delta, undefined)

  // Usage drop clears delta immediately.
  const dropped = {
    ...PAYLOAD,
    quota_snapshots: {
      ...PAYLOAD.quota_snapshots,
      premium_interactions: {
        percent_remaining: 95,
        quota_reset_date_utc: '2026-06-25T12:00:00Z',
      },
    },
  }
  const afterDrop = computeDeltas(dialsOf(dropped, NOW + 120_000), second.nextState, NOW + 120_000)
  assert.equal(afterDrop.changed, true)
  assert.equal(afterDrop.dials[1].delta, undefined)
})

test('render handles wide, narrow, color, no-color, and empty dials', () => {
  assert.equal(render([]), '')

  const dials = dialsOf(PAYLOAD, NOW)
  const wide = strip(render(dials, { width: 120, color: false })).split('\n')
  assert.equal(wide.length, 2)
  assert.match(wide[0], /^Context ███░░░░░░░  24% {3}Premium ██████┃██░  82% {3}Chat    ██░░░░┃░░░  20%$/)

  const narrow = strip(render(dials, { width: 50, color: false })).split('\n')
  assert.equal(narrow.length, 3)
  for (const line of narrow) assert.ok(line.length <= 50, line)

  assert.match(render(dials, { color: true }), /\x1b\[33;1m 82%/)
  assert.doesNotMatch(render(dials, { color: false }), /\x1b/)
})

test('CLI smoke tests: malformed JSON exits 0 empty; valid JSON merges quota cache and writes state', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-usage-copilot-test-'))
  const stateFile = join(dir, 'usage-state.json')
  const quotaFile = join(dir, 'usage-quota.json')

  try {
    writeFileSync(
      quotaFile,
      JSON.stringify({
        quota_reset_date_utc: '2026-06-25T12:00:00Z',
        quota_snapshots: {
          premium_interactions: { percent_remaining: 40 },
        },
      }),
      'utf8',
    )

    const env = {
      ...process.env,
      NO_COLOR: '1',
      AGENTIC_USAGE_COPILOT_STATE_FILE: stateFile,
      AGENTIC_USAGE_COPILOT_QUOTA_FILE: quotaFile,
    }

    const bad = spawnSync(process.execPath, [SCRIPT], { input: '{not json', env, encoding: 'utf8' })
    assert.equal(bad.status, 0)
    assert.equal(bad.stdout, '')

    const empty = spawnSync(process.execPath, [SCRIPT], { input: '', env, encoding: 'utf8' })
    assert.equal(empty.status, 0)
    assert.equal(empty.stdout, '')

    const sessionPayload = JSON.stringify({
      model: 'claude-sonnet-4.5',
      context_window: { used_percentage: 15 },
      terminal_width: 100,
    })
    const ok = spawnSync(process.execPath, [SCRIPT], { input: sessionPayload, env, encoding: 'utf8' })
    assert.equal(ok.status, 0)
    assert.match(ok.stdout, /^Context /)
    assert.match(ok.stdout, /Premium /)

    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.version, 1)
    assert.equal(saved.buckets.premium_interactions.used, 60)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('state helpers handle missing, corrupt, and valid files safely', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-usage-copilot-state-'))
  const stateFile = join(dir, 'state.json')
  const quotaFile = join(dir, 'quota.json')
  try {
    assert.deepEqual(readState(stateFile), { version: 1, buckets: {} })
    writeFileSync(stateFile, '{broken json', 'utf8')
    assert.deepEqual(readState(stateFile), { version: 1, buckets: {} })

    const sample = { version: 1, buckets: { premium_interactions: { used: 35, delta: 2, changedAt: NOW } } }
    assert.equal(writeState(stateFile, sample), true)
    assert.deepEqual(readState(stateFile), sample)

    assert.equal(readQuotaCache(quotaFile), null)
    writeFileSync(quotaFile, '{"other":true}', 'utf8')
    assert.equal(readQuotaCache(quotaFile), null)
    writeFileSync(quotaFile, '{"quota_snapshots":{"chat":{"remaining_fraction":0.9}}}', 'utf8')
    assert.deepEqual(readQuotaCache(quotaFile), {
      quota_snapshots: { chat: { remaining_fraction: 0.9 } },
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a saved bucket older than an hour gives no delta', () => {
  const dials = dialsOf(PAYLOAD, NOW)
  const old = NOW - 3 * 3600 * 1000
  const prev = { version: 1, buckets: { premium_interactions: { used: 40, delta: 0, changedAt: old, seenAt: old } } }
  const result = computeDeltas(dials, prev, NOW)
  assert.equal(result.dials[1].delta, undefined)
  assert.equal(result.nextState.buckets.premium_interactions.used, 82)
})

test('colour is off with NO_COLOR or TERM=dumb, on otherwise', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-usage-copilot-color-'))
  try {
    const { NO_COLOR: _n, TERM: _t, ...base } = process.env
    const run = extra =>
      spawnSync(process.execPath, [SCRIPT], {
        input: JSON.stringify(PAYLOAD),
        env: { ...base, AGENTIC_USAGE_COPILOT_STATE_FILE: join(dir, 's.json'), ...extra },
        encoding: 'utf8',
      }).stdout

    assert.match(run({ TERM: 'xterm-256color' }), /\x1b\[/)
    assert.doesNotMatch(run({ TERM: 'dumb' }), /\x1b\[/)
    assert.doesNotMatch(run({ NO_COLOR: '1' }), /\x1b\[/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a failed state write leaves no temp file behind', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-usage-copilot-tmp-'))
  try {
    const target = join(dir, 'usage-state.json')
    mkdirSync(target)
    assert.equal(writeState(target, { version: 1, buckets: {} }), false)
    assert.deepEqual(readdirSync(dir), ['usage-state.json'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
