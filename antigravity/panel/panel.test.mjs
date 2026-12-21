// Run with: node --test antigravity/panel/panel.test.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { dialsFromState, formatSnapshotText, getUsageSnapshot, normalizeCliPayload } from './snapshot.mjs'
import { buildAppHtml } from './ui-bundle.mjs'

const SERVER = join(dirname(fileURLToPath(import.meta.url)), 'server.mjs')
const NOW = Date.parse('2026-01-05T12:00:00Z')

test('ui-bundle builds a self-contained HTML document with no unresolved markers', () => {
  const html = buildAppHtml()

  assert.match(html, /<!doctype html>/i)
  assert.match(html, /<style>[\s\S]*\.dials-grid[\s\S]*<\/style>/)
  assert.match(html, /<script>[\s\S]*ui\/initialize[\s\S]*<\/script>/)
  assert.doesNotMatch(html, /<!-- STYLE -->/)
  assert.doesNotMatch(html, /<!-- SCRIPT -->/)
})

test('getUsageSnapshot uses CLI payload when available, else falls back to state file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-panel-snap-'))
  const stateFile = join(dir, 'usage-state.json')
  try {
    // 1. No CLI and no state file -> unavailable, never throws.
    const empty = await getUsageSnapshot({ stateFile, allowCli: true, nowMs: NOW, cliProbe: async () => null })
    assert.equal(empty.available, false)
    assert.equal(empty.source, 'none')
    assert.deepEqual(empty.dials, [])

    // 2. State file fallback works when CLI is unavailable.
    writeFileSync(
      stateFile,
      JSON.stringify({
        version: 1,
        buckets: {
          'gemini-5h': { used: 82, delta: 3, changedAt: NOW },
        },
      }),
      'utf8',
    )
    const fromState = await getUsageSnapshot({ stateFile, allowCli: true, nowMs: NOW, cliProbe: async () => null })
    assert.equal(fromState.available, true)
    assert.equal(fromState.source, 'state-file')
    assert.equal(fromState.dials[0].percent, 82)
    assert.equal(fromState.dials[0].caption, '(+3%)')
    assert.match(formatSnapshotText(fromState), /5-hour: 82%/)

    // 3. CLI payload takes priority when available.
    const fromCli = await getUsageSnapshot({
      stateFile,
      allowCli: true,
      nowMs: NOW,
      cliProbe: async () => ({
        model: { id: 'gemini-4-argon', display_name: 'Gemini 4 Argon (Medium)' },
        context_window: { used_percentage: 22 },
        quota: {
          'gemini-5h': { remaining_fraction: 0.15, reset_in_seconds: 3600 },
        },
      }),
    })
    assert.equal(fromCli.available, true)
    assert.equal(fromCli.source, 'agy-cli')
    assert.equal(fromCli.dials[0].id, 'context')
    assert.equal(fromCli.dials[1].percent, 85)
    assert.match(fromCli.dials[1].caption, /\(\+3%\)$/)

    // The CLI read is saved, so the status line measures from the same baseline.
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(Math.round(saved.buckets['gemini-5h'].used), 85)
    assert.equal(saved.buckets['gemini-5h'].seenAt, NOW)
    assert.equal(saved.family, 'gemini')

    // A second read with nothing new reports the same delta, within its TTL.
    const again = await getUsageSnapshot({
      stateFile,
      nowMs: NOW + 30_000,
      cliProbe: async () => ({
        model: { id: 'gemini-4-argon' },
        quota: { 'gemini-5h': { remaining_fraction: 0.15, reset_in_seconds: 3570 } },
      }),
    })
    assert.match(again.dials[0].caption, /\(\+3%\)$/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('server.mjs handles initialize, tools/list, resources/read, and tools/call over stdio', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-panel-mcp-'))
  const stateFile = join(dir, 'usage-state.json')
  writeFileSync(
    stateFile,
    JSON.stringify({
      version: 1,
      buckets: {
        'gemini-5h': { used: 45, delta: 2, changedAt: Date.now(), seenAt: Date.now() },
      },
    }),
    'utf8',
  )

  const child = spawn(process.execPath, [SERVER], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, AGENTIC_USAGE_STATE_FILE: stateFile },
  })

  const lines = []
  let rest = ''
  const waiters = []
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => {
    rest += chunk
    while (true) {
      const idx = rest.indexOf('\n')
      if (idx === -1) break
      const line = rest.slice(0, idx).trim()
      rest = rest.slice(idx + 1)
      if (!line) continue
      const parsed = JSON.parse(line)
      if (waiters.length > 0) waiters.shift()(parsed)
      else lines.push(parsed)
    }
  })

  const send = msg => {
    child.stdin.write(`${JSON.stringify(msg)}\n`)
  }
  const nextMessage = () =>
    lines.length > 0
      ? Promise.resolve(lines.shift())
      : new Promise(resolve => waiters.push(resolve))

  try {
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } })
    const initResp = await nextMessage()
    assert.equal(initResp.id, 1)
    assert.ok(initResp.result.capabilities.tools)
    assert.ok(initResp.result.capabilities.resources)

    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const toolsResp = await nextMessage()
    const openTool = toolsResp.result.tools.find(t => t.name === 'open_usage_meter')
    assert.equal(openTool._meta.ui.resourceUri, 'ui://usage-meter/app.html')
    assert.equal(openTool._meta['com.google.antigravity/ui'].entrypoints[0].type, 'aux_pane')
    const snapTool = toolsResp.result.tools.find(t => t.name === 'get_usage_snapshot')
    assert.deepEqual(snapTool._meta.ui.visibility, ['app'])

    send({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'ui://usage-meter/app.html' } })
    const resResp = await nextMessage()
    assert.equal(resResp.result.contents[0].mimeType, 'text/html;profile=mcp-app')
    assert.match(resResp.result.contents[0].text, /<style>/)

    send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_usage_snapshot', arguments: {} } })
    const callResp = await nextMessage()
    assert.equal(callResp.result.structuredContent.available, true)
    assert.ok(callResp.result.content[0].text.length > 0)
  } finally {
    child.stdin.end()
    child.kill()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the state-file fallback shows only current buckets of the session's family", () => {
  const HOUR_MS = 3600_000
  const state = {
    version: 1,
    family: 'gemini',
    buckets: {
      // Window reset three hours ago: the 95% is no longer true.
      'gemini-5h': { used: 95, delta: 0, changedAt: NOW - 4 * HOUR_MS, seenAt: NOW - 30 * 60_000, resetAtMs: NOW - 3 * HOUR_MS },
      // Current, and still inside its window.
      'gemini-weekly': { used: 40, delta: 0, changedAt: NOW - 10 * 60_000, seenAt: NOW - 5 * 60_000, resetAtMs: NOW + 72 * HOUR_MS },
      // Another family's bucket.
      '3p-5h': { used: 60, delta: 0, changedAt: NOW - 60_000, seenAt: NOW - 60_000, resetAtMs: NOW + 2 * HOUR_MS },
    },
  }

  const dials = dialsFromState(state, NOW)
  assert.deepEqual(dials.map(d => d.id), ['gemini-weekly'])
  assert.equal(dials[0].percent, 40)
  assert.ok(dials[0].pace > 0, 'pace comes from the saved reset time')
  assert.match(dials[0].caption, /^resets in 3d$/)

  // Seen too long ago: nothing current to show.
  const stale = structuredClone(state)
  stale.buckets['gemini-weekly'].seenAt = NOW - 2 * HOUR_MS
  stale.buckets['gemini-weekly'].changedAt = NOW - 2 * HOUR_MS
  assert.deepEqual(dialsFromState(stale, NOW).map(d => d.id), [])

  // A 3p session reads the 3p buckets.
  assert.deepEqual(dialsFromState({ ...state, family: '3p' }, NOW).map(d => d.id), ['3p-5h'])
})

test('getUsageSnapshot reports unavailable rather than stale figures', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-panel-stale-'))
  const stateFile = join(dir, 'usage-state.json')
  try {
    writeFileSync(
      stateFile,
      JSON.stringify({
        version: 1,
        buckets: { 'gemini-5h': { used: 95, delta: 0, changedAt: NOW - 86_400_000, resetAtMs: NOW - 3_600_000 } },
      }),
      'utf8',
    )
    const snap = await getUsageSnapshot({ stateFile, nowMs: NOW, cliProbe: async () => null })
    assert.equal(snap.available, false)
    assert.equal(snap.source, 'none')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('normalizeCliPayload converts agy usage --json command.data.groups shape', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-panel-cli-'))
  const stateFile = join(dir, 'usage-state.json')
  const cliPayload = {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              {
                id: 'gemini-weekly',
                window: 'weekly',
                remaining_fraction: 0.94667,
                reset_time: '2026-01-11T14:00:00Z',
              },
              {
                id: 'gemini-5h',
                window: '5h',
                remaining_fraction: 0.97308,
                reset_time: '2026-01-05T16:00:00Z',
              },
            ],
          },
        ],
      },
    },
  }

  try {
    const normalized = normalizeCliPayload(cliPayload)
    assert.ok(normalized.quota['gemini-5h'])
    assert.ok(normalized.quota['gemini-weekly'])

    const snap = await getUsageSnapshot({
      stateFile,
      nowMs: NOW,
      cliProbe: async () => cliPayload,
    })
    assert.equal(snap.available, true)
    assert.equal(snap.source, 'agy-cli')
    assert.deepEqual(snap.dials.map(d => d.id), ['gemini-5h', 'gemini-weekly'])
    assert.equal(snap.dials[0].percent, 3)
    assert.equal(snap.dials[1].percent, 5)
    assert.match(snap.dials[0].caption, /resets in 4h/)
    assert.match(snap.dials[1].caption, /resets in 6d 2h/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('getUsageSnapshot preserves 3p family when CLI payload omits model and handles multi-group edge cases', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-panel-3p-'))
  const stateFile = join(dir, 'usage-state.json')
  writeFileSync(
    stateFile,
    JSON.stringify({
      version: 1,
      family: '3p',
      buckets: {},
    }),
    'utf8',
  )

  const multiGroupPayload = {
    quota: {},
    command: {
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-5h', remaining_fraction: 0.9, reset_time: '2026-01-05T16:00:00Z' },
            ],
          },
          {
            name: 'Third-Party Models',
            buckets: [
              { id: '3p-5h', remaining_fraction: 0.6, reset_time: '2026-01-05T16:00:00Z' },
              { id: '3p-weekly', remaining_fraction: 0.2, disabled: true, reset_time: '2026-01-11T14:00:00Z' },
              { remaining_fraction: 0.5 },
            ],
          },
        ],
      },
    },
  }

  try {
    const snap = await getUsageSnapshot({
      stateFile,
      nowMs: NOW,
      cliProbe: async () => multiGroupPayload,
    })
    assert.equal(snap.available, true)
    assert.deepEqual(snap.dials.map(d => d.id), ['3p-5h'])
    assert.equal(snap.dials[0].percent, 40)

    const saved = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(saved.family, '3p')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('normalizeCliPayload handles edge cases cleanly', () => {
  assert.equal(normalizeCliPayload(null), null)
  assert.equal(normalizeCliPayload('bad'), null)

  const withQuota = { quota: { 'gemini-5h': { remaining_fraction: 0.5 } } }
  assert.equal(normalizeCliPayload(withQuota), withQuota)

  const noGroups = { status: 'SUCCESS', command: { name: 'usage', data: {} } }
  assert.equal(normalizeCliPayload(noGroups), noGroups)

  const emptyGroups = { command: { data: { groups: [] } } }
  assert.equal(normalizeCliPayload(emptyGroups), emptyGroups)

  const malformed = { command: { data: { groups: [null, { buckets: 'nope' }, { buckets: [null, { id: 123 }] }] } } }
  assert.equal(normalizeCliPayload(malformed), malformed)
})
