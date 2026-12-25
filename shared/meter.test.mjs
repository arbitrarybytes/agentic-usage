// Run with: node --test shared/meter.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  bandOf,
  BURST_GAP_MS,
  captionWithDelta,
  colorEnabled,
  COLUMN,
  computeDeltas,
  deltaTag,
  DELTA_TTL_MS,
  fitCaption,
  isStale,
  layoutOf,
  limitDialOf,
  render,
  resolveLayout,
  STALE_STATE_MS,
} from './meter.mjs'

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
  const dial = { id: 'x', label: '5-hour', percent: 100, band: 'red', isWarning: true, caption: 'a caption far too long for one column', delta: 3 }
  // Too narrow for its columns: one dial to a row, the caption beside the bar.
  const [line] = render([dial], { width: 42, layout: 'full', color: false }).split('\n')
  assert.equal(line.slice(25), 'a caption … (+3%)')
})

test('a full-layout column is as wide as its caption, at least 23', () => {
  const dial = { id: 'x', label: '5-hour', percent: 10, band: 'green', caption: 'a caption longer than one column' }
  const [top, bottom] = render([dial, { ...dial, caption: 'short' }], { width: 80, layout: 'full', color: false }).split('\n')
  assert.equal(top.indexOf('5-hour', 1), dial.caption.length + 3)
  assert.equal(bottom.indexOf('short'), dial.caption.length + 3)
  assert.equal(top.length, dial.caption.length + 3 + COLUMN)
})

test('a caption with a reset time is shortened so the time survives', () => {
  const fit = (caption, delta) => fitCaption({ caption, delta }, COLUMN)
  assert.equal(fit('limit reached · resets in 1h 49m'), 'full · resets 1h 49m')
  assert.equal(fit('limit reached · resets in 6d 23h'), 'full · resets 6d 23h')
  assert.equal(fit('limit reached · resets in 2d'), 'full · resets 2d')
  // The tag goes before the reset time does.
  assert.equal(fit('limit reached · resets in 6d 23h', 3), 'full · resets 6d 23h')
  assert.equal(fit('limit reached · resets in 2d', 3), 'full · resets 2d (+3%)')
  assert.equal(fit('resets in 6d 23h', 3), 'resets in 6d 23h (+3%)')
  assert.equal(fit('resets in 6d 23h', 12.5), 'resets 6d 23h (+12.5%)')
})

test('the run-out estimate is shortened, and cut, before the reset time', () => {
  const caption = 'resets in 4d 23h · runs out in ~2d 11h'
  const fit = (width, delta) => fitCaption({ caption, delta }, width)
  assert.equal(fit(60, 3), `${caption} (+3%)`)
  assert.equal(fit(45), 'resets in 4d 23h · runs out in ~2d 11h')
  assert.equal(fit(30), 'resets 4d 23h · out ~2d 11h')
  assert.equal(fit(23, 3), 'resets 4d 23h · … (+3%)')
  assert.equal(fit(16, 3), 'resets 4d 23h ·…')
})

const limit = (used, remaining, extra = {}) =>
  limitDialOf({ id: 'a', label: '5-hour', short: '5h', used, remaining, window: 5 * 3600, nowMs: 0, ...extra })
const context = { id: 'context', label: 'Context', short: 'Ctx', percent: 13, band: 'green', detail: 'Model', caption: 'Model' }
const DIALS = [context, { ...limit(82, 110 * 60), delta: 3 }, limit(20, 4 * 3600, { id: 'b', short: 'Week' })]

test('a limit dial keeps its reset time beside the run-out estimate', () => {
  assert.equal(limit(82, 110 * 60).caption, 'resets in 1h 50m · runs out in ~42m')
  assert.equal(limit(100, 110 * 60).caption, 'limit reached · resets in 1h 50m')
  assert.equal(limit(100, undefined).caption, 'limit reached')
  assert.equal(limit(50, undefined).caption, '')
  assert.equal(limit(100, 60).isFull, true)
  assert.equal(limit(100, 60).runsOut, undefined)
})

test('the compact layout is the default: one row, without the context detail', () => {
  assert.equal(
    render(DIALS, { width: 120, color: false }),
    'Ctx █░░░░ 13%   5h ███┃█ 82% (+3%) resets in 1h 50m · runs out in ~42m   Week █┃░░░ 20% resets in 4h',
  )
})

test('the text layout is one row without bars', () => {
  assert.equal(
    render(DIALS, { width: 120, layout: 'text', color: false }),
    'Ctx 13% · 5h 82% (+3%), resets in 1h 50m, runs out in ~42m · Week 20%, resets in 4h',
  )
})

test('a row is reworded to fit, then wrapped, and a wide dial cut', () => {
  const view = width => render(DIALS, { width, layout: 'text', color: false })
  assert.equal(view(90), 'Ctx 13% · 5h 82% (+3%), resets in 1h 50m, runs out in ~42m · Week 20%, resets in 4h')
  assert.equal(view(75), 'Ctx 13% · 5h 82% (+3%), resets 1h 50m, out ~42m · Week 20%, resets 4h')
  assert.equal(view(50), 'Ctx 13% · 5h 82% (+3%), resets 1h 50m, out ~42m\nWeek 20%, resets 4h')
  assert.equal(view(20), 'Ctx 13%\n5h 82%, resets 1h 5…\nWeek 20%, resets 4h')
})

test('no layout draws a line wider than the terminal, and colour adds no width', () => {
  const strip = text => text.replace(/\x1b\[[0-9;]*m/g, '')
  for (const layout of ['compact', 'text', 'full', 'grouped']) {
    for (let width = 0; width <= 130; width++) {
      const plain = render(DIALS, { width, layout, color: false })
      assert.equal(strip(render(DIALS, { width, layout, color: true })), plain)
      for (const line of plain.split('\n')) assert.ok(line.length <= width, `${layout} ${width}: ${line}`)
    }
  }
})

test('the layout comes from the argument, then the environment, else compact', () => {
  const env = { AGENTIC_USAGE_LAYOUT: 'text' }
  assert.equal(resolveLayout(['--layout=full'], env), 'full')
  assert.equal(resolveLayout([], env), 'text')
  assert.equal(resolveLayout([], {}), 'compact')
  assert.equal(resolveLayout(), 'compact')
  assert.equal(resolveLayout(['--layout=wide'], env), 'compact')
  assert.equal(resolveLayout([], { AGENTIC_USAGE_LAYOUT: 'wide' }), 'compact')
  assert.equal(layoutOf(undefined), 'compact')
})

test('a bare `limit reached` shortens to `full` where nothing longer fits', () => {
  assert.equal(fitCaption({ caption: 'limit reached' }, 13), 'limit reached')
  assert.equal(fitCaption({ caption: 'limit reached' }, 5), 'full')
})

test('a narrow row drops the delta tag, then shortens `limit reached`, before it cuts the reset time', () => {
  const dial = { ...limit(100, 110 * 60), delta: 3 }
  const at = (width, layout) => render([dial], { width, layout, color: false })
  assert.equal(at(80), '5h █████ 100% (+3%) limit reached · resets in 1h 50m')
  assert.equal(at(49), '5h █████ 100% (+3%) limit reached · resets 1h 50m')
  assert.equal(at(48), '5h █████ 100% limit reached · resets 1h 50m')
  assert.equal(at(43), '5h █████ 100% limit reached · resets 1h 50m')
  assert.equal(at(42), '5h █████ 100% full · resets 1h 50m')
  assert.equal(at(34), '5h █████ 100% full · resets 1h 50m')
  assert.equal(at(33), '5h █████ 100% limit reached · re…')
  assert.equal(at(28), '5h █████ 100% limit reached…')
  assert.equal(at(27), '5h █████ 100% full · reset…')
  assert.equal(at(30, 'text'), '5h 100%, full, resets 1h 50m')
})

const groupedView = (width, dials = DIALS) => render(dials, { width, layout: 'grouped', color: false }).split('\n')
const contextAt = percent => ({ ...context, percent })

test('grouped draws the limits as compact does, under a context bar as wide as their widest row', () => {
  const [top, limits, ...rest] = groupedView(120)
  assert.deepEqual(rest, [])
  assert.equal(limits, render(DIALS.slice(1), { width: 120, color: false }))
  assert.match(top, /^Ctx █+░+ 13%$/)
  assert.equal(top.length, limits.length)
  // 13% of the cells, rounded up, and no pace tick.
  const cells = limits.length - 'Ctx  13%'.length
  assert.equal(top.split('█').length - 1, Math.ceil((13 * cells) / 100))
})

test('the grouped context row is as wide as the widest limits row at every width and reading', () => {
  for (const percent of [0, 1, 7, 14, 55, 99, 100]) {
    for (const used of [0, 20, 82, 100]) {
      for (const remaining of [undefined, 60, 110 * 60]) {
        const dials = [contextAt(percent), limit(used, remaining), limit(20, 4 * 3600, { id: 'b', short: 'Week' })]
        for (let width = 13; width <= 140; width++) {
          const [top, ...rows] = groupedView(width, dials)
          assert.deepEqual(rows, render(dials.slice(1), { width, color: false }).split('\n'))
          const widest = Math.max(...rows.map(r => r.length))
          const head = 'Ctx '.length + ` ${percent}%`.length
          assert.equal(top.length, Math.min(width, Math.max(head + 5, widest)), `${percent} ${used} ${width}`)
          assert.ok(rows.every(r => r.length <= width))
          if (top.endsWith('…')) continue
          const cells = top.length - head
          assert.equal(top.split('█').length - 1, Math.ceil((percent * cells) / 100), `${percent} ${width}`)
        }
      }
    }
  }
})

test('the grouped context bar has at least 5 cells and never passes the width', () => {
  const dials = [contextAt(14), limit(2, undefined)]
  assert.deepEqual(groupedView(80, dials), ['Ctx █░░░░ 14%', '5h █░░░░ 2%'])
  assert.deepEqual(groupedView(10, dials), ['Ctx █░░░░…', '5h █░░░░ …'])
  assert.deepEqual(groupedView(0, dials), ['', ''])
})

test('grouped limits use the compact wording levels, then wrap', () => {
  const longest = groupedView(120)[1]
  assert.match(longest, /resets in 1h 50m · runs out in ~42m /)
  assert.match(groupedView(longest.length - 1)[1], /resets 1h 50m · out ~42m /)
  const narrow = groupedView(50)
  assert.equal(narrow.length, 3)
  assert.equal(narrow[1], '5h ███┃█ 82% (+3%) resets 1h 50m · out ~42m')
  assert.equal(narrow[2], 'Week █┃░░░ 20% resets 4h')
  assert.equal(narrow[0].length, narrow[1].length)
})

test('grouped with no limits is the compact context dial; with no context, only the limits', () => {
  const alone = [{ ...context, note: '4 reqs' }]
  assert.deepEqual(groupedView(80, alone), ['Ctx █░░░░ 13% 4 reqs'])
  const limits = DIALS.slice(1)
  assert.deepEqual(groupedView(120, limits), render(limits, { width: 120, color: false }).split('\n'))
})

test('grouped is chosen by the argument or the environment variable', () => {
  assert.equal(layoutOf('grouped'), 'grouped')
  assert.equal(resolveLayout(['--layout=grouped'], {}), 'grouped')
  assert.equal(resolveLayout([], { AGENTIC_USAGE_LAYOUT: 'grouped' }), 'grouped')
})

// The delta shown after each `[used, atMs]` reading of one bucket.
const run = readings => {
  let state = { version: 1, buckets: {} }
  return readings.map(([used, atMs]) => {
    const result = computeDeltas([{ id: 'a', used }], state, atMs)
    state = result.nextState
    return result.dials[0].delta
  })
}

const T = 10 * STALE_STATE_MS

test('rises in one burst add up, so a small step keeps the delta', () => {
  const [, first, second] = run([[10, T], [13, T + 1000], [13.25, T + 2000]])
  assert.equal(first, 3)
  assert.equal(second, 3.25)
})

test('steps below the minimum add up until they are worth showing', () => {
  assert.deepEqual(run([[10, T], [10.25, T + 1000], [10.5, T + 2000]]), [undefined, undefined, 0.5])
})

test('a rise after a quiet gap starts a new delta', () => {
  const [, , later] = run([[10, T], [13, T + 1000], [14, T + 1001 + BURST_GAP_MS]])
  assert.equal(later, 1)
  const [, , edge] = run([[10, T], [13, T + 1000], [14, T + 1000 + BURST_GAP_MS]])
  assert.equal(edge, 4)
  const [, , , gone] = run([[10, T], [13, T + 1000], [13, T + 60_000], [13, T + 1001 + DELTA_TTL_MS]])
  assert.equal(gone, undefined)
})
