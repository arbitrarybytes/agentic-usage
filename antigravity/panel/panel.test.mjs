// Run with: node --test antigravity/panel/panel.test.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  dialsFromState,
  formatSnapshotText,
  getUsageSnapshot,
  normalizeCliPayload,
  resolveAgy,
  runCommand,
} from './snapshot.mjs'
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
    // The saved +3 and this 3-point rise fall in one burst, so they add up.
    assert.match(fromCli.dials[1].caption, /\(\+6%\)$/)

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
    assert.match(again.dials[0].caption, /\(\+6%\)$/)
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
  assert.equal(dials[0].short, 'Week')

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

test('resolveAgy skips empty and relative PATH entries, so a planted file never wins', () => {
  // Every relative candidate "exists", as a file planted in the working folder would.
  const planted = file => !/^([a-z]:)?[\\/]/i.test(file) || /^[\\/](?![\\/])/.test(file)
  const winEnv = { Path: ';.;bin;..\\tools;C:relative;\\rooted;C:\\agy\\bin', PATHEXT: '.EXE' }
  assert.equal(
    resolveAgy(winEnv, 'win32', file => planted(file) || file === 'C:\\agy\\bin\\agy.exe'),
    'C:\\agy\\bin\\agy.exe',
  )
  assert.equal(resolveAgy(winEnv, 'win32', planted), null)

  const posixEnv = { PATH: ':.:bin:/opt/agy/bin' }
  const isFile = file => !file.startsWith('/') || file === '/opt/agy/bin/agy'
  assert.equal(resolveAgy(posixEnv, 'linux', isFile), '/opt/agy/bin/agy')
})

test('resolveAgy follows PATH order, then PATHEXT order', () => {
  const env = { PATH: 'C:\\first;"C:\\with space"', PATHEXT: '.CMD;.EXE' }
  const present = new Set(['C:\\first\\agy.exe', 'C:\\first\\agy.cmd', 'C:\\with space\\agy.cmd'])
  assert.equal(resolveAgy(env, 'win32', f => present.has(f)), 'C:\\first\\agy.cmd')
  assert.equal(resolveAgy({ ...env, PATHEXT: undefined }, 'win32', f => present.has(f)), 'C:\\first\\agy.exe')
  present.delete('C:\\first\\agy.cmd')
  present.delete('C:\\first\\agy.exe')
  assert.equal(resolveAgy(env, 'win32', f => present.has(f)), 'C:\\with space\\agy.cmd')
})

test('resolveAgy returns null when agy is not on PATH', () => {
  assert.equal(resolveAgy({ PATH: 'C:\\nothing' }, 'win32', () => false), null)
  assert.equal(resolveAgy({}, 'linux', () => true), null)
})

test('runCommand runs a .cmd from a path with spaces, and a timeout ends the whole tree', {
  skip: process.platform !== 'win32',
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic panel run '))
  const bin = join(dir, 'a & b')
  const pidFile = join(dir, 'pid')
  let pid
  try {
    mkdirSync(bin)
    const echo = join(bin, 'echo.cmd')
    writeFileSync(echo, '@echo %1 %2\r\n')
    assert.equal((await runCommand(echo, ['usage', '--json'])).trim(), 'usage --json')

    const script = join(bin, 'slow.js')
    writeFileSync(script, "require('fs').writeFileSync(process.argv[2], String(process.pid)); setTimeout(() => {}, 30000)")
    const slow = join(bin, 'slow.cmd')
    writeFileSync(slow, `@"${process.execPath}" "${script}" "${pidFile}"\r\n`)
    assert.equal(await runCommand(slow, [], { timeoutMs: 3000 }), null)

    assert.ok(existsSync(pidFile), 'the grandchild started')
    pid = Number(readFileSync(pidFile, 'utf8'))
    const alive = () => {
      try {
        return process.kill(pid, 0)
      } catch {
        return false
      }
    }
    for (let i = 0; i < 50 && alive(); i++) await new Promise(r => setTimeout(r, 100))
    assert.equal(alive(), false, 'the grandchild is gone')
    pid = undefined
  } finally {
    if (pid) process.kill(pid)
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('getUsageSnapshot reads the state again after the CLI probe', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-panel-race-'))
  const stateFile = join(dir, 'usage-state.json')
  const write = (family, used) =>
    writeFileSync(
      stateFile,
      JSON.stringify({
        version: 1,
        family,
        buckets: { '3p-5h': { used, delta: 0, changedAt: NOW - 1000, seenAt: NOW - 1000 } },
      }),
      'utf8',
    )
  try {
    write('gemini', 10)
    const snap = await getUsageSnapshot({
      stateFile,
      nowMs: NOW,
      // The status line saves a newer state while the CLI is still running.
      cliProbe: async () => {
        write('3p', 30)
        return { quota: { '3p-5h': { remaining_fraction: 0.65 } } }
      },
    })
    assert.deepEqual(snap.dials.map(d => d.id), ['3p-5h'])
    assert.match(snap.dials[0].caption, /\(\+5%\)$/)
    assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).family, '3p')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('server.mjs answers invalid requests with -32600 and keeps running', { timeout: 10_000 }, async () => {
  const child = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'ignore'] })
  let out = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => (out += chunk))
  try {
    const bad = ['null', '5', '"text"', 'true', '[]', '{"id":1,"method":{"toString":1,"valueOf":1}}']
    const framed = 'Content-Length: 4\r\n\r\nnull'
    child.stdin.end(`${bad.join('\n')}\n${framed}{"jsonrpc":"2.0","id":9,"method":"ping"}\n`)
    const code = await new Promise(resolve => child.on('close', resolve))
    assert.equal(code, 0)
    // A framed reply has no newline after it, so split on the headers too.
    const replies = out.split(/Content-Length: \d+\r\n\r\n|\n|(?=\{"jsonrpc")/).filter(Boolean).map(m => JSON.parse(m))
    assert.deepEqual(replies.map(r => r.error?.code ?? 'ok'), [...Array(bad.length + 1).fill(-32600), 'ok'])
    assert.ok(replies.slice(0, -1).every(r => r.id === null))
  } finally {
    child.kill()
  }
})
