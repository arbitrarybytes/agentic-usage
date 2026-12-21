// Run with: node --test shared/meter.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { bandOf, captionWithDelta, colorEnabled, deltaTag, isStale, render, STALE_STATE_MS } from './meter.mjs'

test('bands: green below 70, amber from 70, 10 ahead of pace or running out, red from 90', () => {
  assert.equal(bandOf(69), 'green')
  assert.equal(bandOf(70), 'amber')
  assert.equal(bandOf(50, 39), 'amber')
  assert.equal(bandOf(50, 41), 'green')
  assert.equal(bandOf(20, 50, true), 'amber')
  assert.equal(bandOf(90, 99, true), 'red')
})

test('colour follows NO_COLOR and TERM=dumb', () => {
  assert.equal(colorEnabled({ TERM: 'xterm' }), true)
  assert.equal(colorEnabled({}), true)
  assert.equal(colorEnabled({ TERM: 'dumb' }), false)
  assert.equal(colorEnabled({ NO_COLOR: '' }), false)
})

test('delta tags show from half a point, and join the caption for untruncated views', () => {
  assert.equal(deltaTag({ delta: 0.4 }), '')
  assert.equal(deltaTag({ delta: 1.25 }), '(+1.3%)')
  assert.equal(captionWithDelta({ caption: 'out in 42m', delta: 3 }), 'out in 42m (+3%)')
  assert.equal(captionWithDelta({ caption: 'resets in 5d' }), 'resets in 5d')
  assert.equal(captionWithDelta({ caption: '', delta: 3 }), '(+3%)')
})

test('a saved bucket is stale once unseen for longer than the limit', () => {
  const now = 10 * STALE_STATE_MS
  assert.equal(isStale({ seenAt: now - STALE_STATE_MS }, now), false)
  assert.equal(isStale({ seenAt: now - STALE_STATE_MS - 1 }, now), true)
  assert.equal(isStale({ changedAt: now }, now), false)
  assert.equal(isStale({}, now), true)
})

test('render keeps every caption within its column', () => {
  const dial = { id: 'x', label: '5-hour', percent: 100, band: 'red', isWarning: true, caption: 'limit reached, resets in 4h 59m', delta: 3 }
  const [, bottom] = render([dial, { ...dial, id: 'y' }], { width: 80, color: false }).split('\n')
  assert.equal(bottom.slice(0, 23).trimEnd(), 'limit reached, r… (+3%)')
})
