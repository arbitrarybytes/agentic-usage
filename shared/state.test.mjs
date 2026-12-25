// Run with: node --test shared/state.test.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { readState } from './state.mjs'

test('a state file with a byte-order mark is read', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentic-usage-shared-state-'))
  try {
    const file = join(dir, 'state.json')
    writeFileSync(file, '\uFEFF{"version":1,"buckets":{"a":{"used":1}}}', 'utf8')
    assert.deepEqual(readState(file), { version: 1, buckets: { a: { used: 1 } } })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
