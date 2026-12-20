import { expect, test } from 'claude-code/testing'

import { dialsOf, duration, limitDial, readingAlerts, staleKeys, tokens } from '../hooks/meter'
import type { Reading } from '../types'

// Example figures only.
const NOW = Date.parse('2026-01-05T12:00:00Z')
const HOUR = 3_600_000
const at = (ms: number) => new Date(NOW + ms).toISOString()

const READING: Reading = {
  context: { tokens: 130_000, window: 1_000_000, percent: 13 },
  limits: [
    // 3h10m into the 5-hour window (63%), 82% used: runs out before the reset.
    { kind: 'five_hour', percentUsed: 82, resetsAt: at(1 * HOUR + 50 * 60_000) },
    // 2 days into the week, 20% used: on pace.
    { kind: 'seven_day', percentUsed: 20, resetsAt: at(5 * 24 * HOUR) },
  ],
}

const BAND = {
  plugin: 'usage-meter',
  component: 'AbovePrompt',
  requestId: 'band',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

test('tokens and durations read the way the README shows them', () => {
  expect(tokens(130_000)).toBe('130k')
  expect(tokens(1_000_000)).toBe('1M')
  expect(tokens(200_000)).toBe('200k')
  expect(duration(110 * 60_000)).toBe('1h 50m')
  expect(duration(14 * HOUR)).toBe('14h')
  expect(duration(76 * HOUR)).toBe('3d 4h')
  expect(duration(20_000)).toBe('1m')
})

test('a limit burning faster than the clock says when it runs out', () => {
  const dial = limitDial(READING.limits[0]!, NOW)

  expect(dial.label).toBe('5-hour')
  expect(dial.band).toBe('amber')
  expect(dial.isWarning).toBe(true)
  expect(dial.caption).toMatch(/^out in /)
  expect(Math.round(dial.pace!)).toBe(63)
})

test('a limit on pace says when it resets, in green', () => {
  const dial = limitDial(READING.limits[1]!, NOW)

  expect(dial.band).toBe('green')
  expect(dial.caption).toBe('resets in 5d')
  expect(dial.isWarning).toBe(false)
})

test('colour bands: amber at 70 or 10 ahead of pace, red at 90', () => {
  const week = (percentUsed: number, daysLeft: number) =>
    limitDial({ kind: 'seven_day', percentUsed, resetsAt: at(daysLeft * 24 * HOUR) }, NOW)

  expect(week(69, 0.5).band).toBe('green')
  expect(week(70, 0.5).band).toBe('amber')
  // 1 day in is 14% of the window; 25% used is 11 points ahead.
  expect(week(25, 6).band).toBe('amber')
  expect(week(91, 0.5).band).toBe('red')
  expect(week(100, 1).caption).toBe('limit reached, resets in 1d')
})

test('alerts fire once per window, and a past window is forgotten', () => {
  const alerts = readingAlerts(READING, NOW).map(a => a.key)
  const window = `five_hour@${READING.limits[0]!.resetsAt}`

  expect(alerts).toContain(`${window}:80`)
  // 82% used with 63% gone is 19 points ahead: amber, but under the toast line.
  expect(alerts).not.toContain(`${window}:ahead`)
  expect(staleKeys([`${window}:80`], READING, NOW + 2 * HOUR)).toEqual([`${window}:80`])
  expect(staleKeys([`${window}:80`], READING, NOW)).toEqual([])
})

test('the context alert clears once the context drops back', () => {
  const full: Reading = { ...READING, context: { window: 200_000, tokens: 176_000, percent: 88 } }

  expect(readingAlerts(full, NOW).map(a => a.key)).toContain('context:85')
  expect(staleKeys(['context:85'], READING, NOW)).toEqual(['context:85'])
})

test('no figures yet, no dials', () => {
  expect(dialsOf(null, NOW)).toEqual([])
  expect(dialsOf({ context: { window: 200_000 }, limits: [] }, NOW)).toEqual([])
})

test('the band draws three dials on every surface', async ($, on) => {
  on('state.get', ($, e, next) => {
    if (e.key === 'reading') return { value: { value: { shape: 'reading-1', value: READING }, version: 1 } }
    if (e.key === 'now') return { value: { value: NOW, version: 1 } }

    return next(e)
  })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })

    const context = await ui.find({ type: 'Text', text: /^Context/ })
    expect(context).toBeTruthy()
    // The terminal writes the percent in the row; the others draw it in the gauge.
    if (surface === 'terminal') expect(context?.text).toMatch(/13%/)
    expect(await ui.find({ type: 'Text', text: /130k of 1M/ })).toBeTruthy()
    // 18% left at 82% per 190 minutes: about 42 minutes, before the reset in 1h 50m.
    expect((await ui.find({ type: 'Text', text: /^out in/ }))?.text).toBe('out in 42m')
    expect(await ui.find({ type: 'Text', text: /resets in 5d/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('before the first figures the band leaves its row to the engine', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
  await ui.unmount()
})
