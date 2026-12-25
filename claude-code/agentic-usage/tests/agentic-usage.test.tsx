import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import {
  contextCells,
  dialsOf,
  duration,
  filledCells,
  fiveHour,
  groupWidth,
  groupedOf,
  layoutOf,
  limitDial,
  mergeReading,
  partsOf,
  readingAlerts,
  staleKeys,
  tokens,
  wordingFor,
  wordingOf,
} from '../hooks/meter'
import { FILL, dialSvg, pillBarSvg, toneOf } from '../hooks/gauge'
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
  plugin: 'agentic-usage',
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
  expect(dial.resets).toBe('resets in 1h 50m')
  expect(dial.runsOut).toBe('runs out in ~42m')
  expect(dial.caption).toBe('resets in 1h 50m · runs out in ~42m')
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
  expect(week(100, 1).caption).toBe('limit reached · resets in 1d')
  expect(limitDial({ kind: 'seven_day', percentUsed: 100 }, NOW).caption).toBe('limit reached')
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

test('the turn cost starts from 0 once the 5-hour window has reset', () => {
  expect(fiveHour(READING, NOW)).toBe(82)
  expect(fiveHour(READING, NOW + 2 * HOUR)).toBe(0)
  expect(fiveHour(null, NOW)).toBeUndefined()
})

test('no figures yet, no dials', () => {
  expect(dialsOf(null, NOW)).toEqual([])
  expect(dialsOf({ context: { window: 200_000 }, limits: [] }, NOW)).toEqual([])
})

test('a limit past its reset reads empty and raises nothing', () => {
  const limit = { kind: 'five_hour', percentUsed: 95, resetsAt: at(-1) }
  const dial = limitDial(limit, NOW)

  expect(dial.percent).toBe(0)
  expect(dial.band).toBe('green')
  expect(dial.pace).toBe(undefined)
  expect(dial.isWarning).toBe(false)
  expect(dial.isFull).toBe(false)
  expect(dial.caption).toBe('window reset')
  expect(readingAlerts({ context: { window: 200_000 }, limits: [limit] }, NOW)).toEqual([])
})

test('a spend limit says when it resets, without a pace', () => {
  const limit = { kind: 'spend_limit', percentUsed: 85, resetsAt: at(3 * 24 * HOUR) }
  const dial = limitDial(limit, NOW)

  expect(dial.caption).toBe('resets in 3d')
  expect(dial.pace).toBe(undefined)
  expect(dial.runsOut).toBe(undefined)
  expect(readingAlerts({ context: { window: 200_000 }, limits: [limit] }, NOW)[0]?.text).toBe(
    'Spend limit 85% used. Resets in 3d.',
  )
})

test('toasts name the reset, and the estimate from the current pace', () => {
  expect(readingAlerts(READING, NOW)[0]?.text).toBe(
    '5-hour limit 82% used. Resets in 1h 50m.',
  )

  // 63% of the window gone and 90% used: 27 points ahead.
  const fast: Reading = {
    context: { window: 200_000 },
    limits: [{ kind: 'five_hour', percentUsed: 90, resetsAt: at(110 * 60_000) }],
  }

  // Without a projection the toast is one sentence; without a reset, so is the other.
  const spent: Reading = { ...fast, limits: [{ ...fast.limits[0]!, percentUsed: 100 }] }
  expect(readingAlerts(spent, NOW)[1]?.text).toBe(
    '5-hour limit 100% used, 63% of the window gone.',
  )
  const undated = { ...fast, limits: [{ kind: 'five_hour', percentUsed: 82 }] }
  expect(readingAlerts(undated, NOW)[0]?.text).toBe('5-hour limit 82% used.')
  const full: Reading = { context: { window: 200_000, percent: 88 }, limits: [] }
  expect(readingAlerts(full, NOW)[0]?.text).toBe(
    'Context 88% full. Claude Code compacts soon; /compact now keeps what you choose.',
  )

  expect(readingAlerts(fast, NOW)[1]?.text).toBe(
    '5-hour limit 90% used, 63% of the window gone. Runs out in ~21m at this pace.',
  )
})

test('the token detail belongs to the full layout alone', () => {
  const context = dialsOf(READING, NOW)[0]!

  expect(partsOf(context, 'full').map(p => p.text)).toEqual(['130k / 1M'])
  expect(partsOf(context, 'compact')).toEqual([])
  expect(partsOf(context, 'text')).toEqual([])
  expect(layoutOf(undefined)).toBe('compact')
  expect(layoutOf('text')).toBe('text')
  expect(layoutOf('mini')).toBe('mini')
})

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const
const PROJECTING = 'resets in 1h 50m · runs out in ~42m'

/** Answers the plugin's state with the example reading at NOW. */
const seed = (on: On, reading: Reading = READING) => {
  on('state.get', ($, e, next) => {
    if (e.key === 'reading') return { value: { value: { shape: 'reading-1', value: reading }, version: 1 } }
    if (e.key === 'now') return { value: { value: NOW, version: 1 } }

    return next(e)
  })
}

test('by default the band is compact on every surface', async ($, on) => {
  seed(on)

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })

    if (surface === 'terminal') {
      expect(await ui.find({ type: 'Text', text: /130k \/ 1M/ })).toBeFalsy()
      expect(await ui.find({ type: 'Svg' })).toBeFalsy()
      expect((await ui.find({ type: 'Text', text: /^Ctx/ }))?.text).toBe('Ctx █░░░░ 13%')
      expect((await ui.find({ type: 'Text', text: /^5h/ }))?.text).toBe(`5h ███┃█ 82% ${PROJECTING}`)
      expect((await ui.find({ type: 'Text', text: /^Week/ }))?.text).toBe('Week █┃░░░ 20% resets in 5d')
    } else {
      const dials = await ui.findAll({ type: 'Svg' })
      expect(dials.map(d => d.props.alt)).toEqual(['Context 13%', '5-hour 82%', 'Weekly 20%'])
      expect(await ui.find({ type: 'Text', text: /^Context$/ })).toBeTruthy()
      expect(await ui.find({ type: 'Text', text: /^130k \/ 1M$/ })).toBeTruthy()
      expect(await ui.find({ type: 'Text', text: /^1h 50m to reset$/ })).toBeTruthy()
      expect(await ui.find({ type: 'Text', text: /^~42m to limit$/ })).toBeTruthy()
      expect(await ui.find({ type: 'Text', text: /^5d to reset$/ })).toBeTruthy()
    }
    await ui.unmount()
  }
})

test('the full layout draws bars or gauges with captions', { options: { layout: 'full' } }, async ($, on) => {
  seed(on)

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })

    const context = await ui.find({ type: 'Text', text: /^Context/ })
    expect(context).toBeTruthy()
    // The terminal writes the percent in the row; the others draw it in the gauge.
    if (surface === 'terminal') expect(context?.text).toMatch(/13%/)
    else expect(await ui.find({ type: 'Svg' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /130k \/ 1M/ })).toBeTruthy()
    if (surface === 'terminal') {
      expect((await ui.find({ type: 'Text', text: /runs out/ }))?.text).toBe(PROJECTING)
      expect(await ui.find({ type: 'Text', text: /resets in 5d/ })).toBeTruthy()
    } else {
      expect(await ui.find({ type: 'Text', text: /^~42m to limit$/ })).toBeTruthy()
      expect(await ui.find({ type: 'Text', text: /^5d to reset$/ })).toBeTruthy()
    }
    await ui.unmount()
  }
})

test('the text layout is one row without bars', { options: { layout: 'text' } }, async ($, on) => {
  seed(on)

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })

    expect(await ui.find({ type: 'Svg' })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /[█░┃]/ })).toBeFalsy()
    expect((await ui.find({ type: 'Text', text: /^Ctx/ }))?.text).toBe('Ctx 13% ·')
    expect((await ui.find({ type: 'Text', text: /^5h/ }))?.text).toBe(
      '5h 82%, resets in 1h 50m, runs out in ~42m ·',
    )
    expect((await ui.find({ type: 'Text', text: /^Week/ }))?.text).toBe('Week 20%, resets in 5d')
    await ui.unmount()
  }
})

test('the dial is green to 50, yellow to 80, then red', () => {
  expect([0, 49, 50, 79, 80, 104].map(toneOf)).toEqual(['green', 'green', 'yellow', 'yellow', 'red', 'red'])

  const [context, fiveHours] = dialsOf(READING, NOW)
  const count = (svg: string, text: string) => svg.split(text).length - 1
  const lit = (percent: number) => {
    const svg = dialSvg({ ...context!, percent })

    return Object.values(FILL).map(colour => count(svg, `fill="${colour}"`))
  }
  expect(lit(0)).toEqual([0, 0, 0])
  expect(lit(46)).toEqual([5, 0, 0])
  expect(lit(64)).toEqual([5, 2, 0])
  expect(lit(85)).toEqual([5, 3, 1])
  expect(lit(104)).toEqual([5, 3, 2])

  // The pace tick: none for the context, at a window's start or at the limit.
  const tick = 'stroke="#6B7280"'
  expect(dialSvg(context!)).not.toContain(tick)
  expect(dialSvg(fiveHours!)).toContain(tick)
  expect(dialSvg({ ...fiveHours!, pace: 1 })).not.toContain(tick)
  expect(dialSvg({ ...fiveHours!, isFull: true })).not.toContain(tick)
})

test('segments light up in turn, and only a high dial pulses', () => {
  const [context] = dialsOf(READING, NOW)
  const delays = (order: number) =>
    [...dialSvg({ ...context!, percent: 30 }, order).matchAll(/--d:(\d+)ms/g)].map(m => Number(m[1]))

  expect(delays(0)).toEqual([0, 55, 110])
  expect(delays(1)).toEqual([180, 235, 290])
  expect(dialSvg({ ...context!, percent: 79 })).not.toContain('class="on last"')
  expect(dialSvg({ ...context!, percent: 80 })).toContain('class="on last"')
  // Without motion the drawing is already complete.
  expect(dialSvg(context!)).toContain('prefers-reduced-motion:no-preference')
})

test('the pill bar has twenty pills in the colours of the scale', () => {
  const lit = (percent: number) => {
    const svg = pillBarSvg(percent)

    return Object.values(FILL).map(colour => svg.split(`stroke="${colour}"`).length - 1)
  }
  expect(lit(0)).toEqual([0, 0, 0])
  expect(lit(46)).toEqual([10, 0, 0])
  expect(lit(64)).toEqual([10, 3, 0])
  expect(lit(100)).toEqual([10, 6, 4])
  expect(lit(104)).toEqual([10, 6, 4])
  expect(pillBarSvg(46).split('stroke="#8A8A8A"').length - 1).toBe(20)
  // No size of its own: it takes the width of the dials under it.
  expect(pillBarSvg(46)).not.toMatch(/<svg[^>]* width=/)
})

test('mini draws the context as a bar over the two limit dials', { options: { layout: 'mini' } }, async ($, on) => {
  seed(on)

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })

    if (surface === 'terminal') {
      // The same as `grouped`.
      expect((await ui.find({ type: 'Text', text: /^Ctx/ }))?.text).toBe(
        `Ctx ${'█'.repeat(10)}${'░'.repeat(60)} 13%`,
      )
    } else {
      const drawings = await ui.findAll({ type: 'Svg' })
      expect(drawings.map(d => d.props.alt)).toEqual(['Context 13%', '5-hour 82%', 'Weekly 20%'])
      expect(drawings.map(d => d.props.width)).toEqual([undefined, 68, 68])
      expect(await ui.find({ type: 'Text', text: /^Context 13%$/ })).toBeTruthy()
      expect(await ui.find({ type: 'Text', text: /^130k \/ 1M$/ })).toBeTruthy()
    }
    await ui.unmount()
  }
})

test('the lines beside a dial lead with the figure', () => {
  const text = (reading: Reading) =>
    dialsOf(reading, NOW).map(d => d.lines.map(l => [l.strong, l.rest].filter(Boolean).join(' ')))

  expect(text(READING)).toEqual([['130k / 1M'], ['1h 50m to reset', '~42m to limit'], ['5d to reset']])
  expect(
    text({
      context: { window: 200_000, percent: 5 },
      limits: [
        { kind: 'five_hour', percentUsed: 100, resetsAt: at(HOUR) },
        { kind: 'seven_day', percentUsed: 50, resetsAt: at(-HOUR) },
      ],
    }),
  ).toEqual([['200k window'], ['Limit reached', '1h to reset'], ['Window reset']])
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

/** The `grouped` terminal row of limits as one string, three columns between dials. */
const limitsRow = (reading: Reading, columns: number) =>
  groupedOf(dialsOf(reading, NOW), columns)
    .limits.map(({ dial, parts }) => {
      const text = parts.map(p => p.text).join(' · ')

      return `${dial.short} ░░░░░ ${dial.percent}%${text && ` ${text}`}`
    })
    .join('   ')

test('grouped: the context row is as wide as the limits row', () => {
  const used = (fiveHourUsed: number, contextUsed: number): Reading => ({
    context: { window: 200_000, percent: contextUsed },
    limits: [{ ...READING.limits[0]!, percentUsed: fiveHourUsed }, READING.limits[1]!],
  })
  const readings = [
    READING,
    used(20, 0),
    used(82, 100),
    used(100, 7),
    { ...READING, limits: [READING.limits[1]!] },
  ]

  for (const reading of readings) {
    const group = groupedOf(dialsOf(reading, NOW), 200)
    const row1 = `Ctx ${'░'.repeat(group.cells)} ${group.context!.percent}%`

    expect(row1.length).toBe(limitsRow(reading, 200).length)
  }
})

test('grouped: the wording shortens when the row does not fit', () => {
  const dials = dialsOf(READING, NOW)
  const limits = dials.slice(1)
  const long = groupWidth(limits, 0)
  const short = groupWidth(limits, 1)

  expect(long).toBe(limitsRow(READING, 200).length)
  expect(wordingFor(limits, long)).toBe(0)
  expect(wordingFor(limits, long - 1)).toBe(1)
  expect(wordingFor(limits, short - 1)).toBe(1)
  expect(limitsRow(READING, short)).toBe(
    '5h ░░░░░ 82% resets 1h 50m · out ~42m   Week ░░░░░ 20% resets 5d',
  )
  expect(wordingOf('limit reached', 1)).toBe('limit reached')
  expect(wordingOf('window reset', 1)).toBe('window reset')

  // Wrapped: the context row takes the band's width.
  const narrow = groupedOf(dials, 30)
  expect(`Ctx ${'░'.repeat(narrow.cells)} 13%`.length).toBe(30)
})

test('grouped: the context bar keeps 5 cells, and fills by rounding up', () => {
  const context = dialsOf(READING, NOW)[0]!

  expect(contextCells(context, 4)).toBe(5)
  expect(groupedOf(dialsOf(READING, NOW), 8).cells).toBe(5)
  expect(filledCells(0, 40)).toBe(0)
  expect(filledCells(13, 40)).toBe(6)
  expect(filledCells(7, 100)).toBe(7)
  expect(filledCells(120, 40)).toBe(40)
})

test('grouped: without limits or without context there is one row', () => {
  const only = groupedOf(dialsOf({ ...READING, limits: [] }, NOW), 100)
  expect(only.limits).toEqual([])
  expect(only.cells).toBe(5)

  const limits = groupedOf(dialsOf({ ...READING, context: { window: 200_000 } }, NOW), 100)
  expect(limits.context).toBe(undefined)
  expect(limits.limits.map(l => l.dial.id)).toEqual(['five_hour', 'seven_day'])
  expect(layoutOf('grouped')).toBe('grouped')
})

test('the grouped layout draws the context bar over the limits', { options: { layout: 'grouped' } }, async ($, on) => {
  seed(on)

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })

    expect(await ui.find({ type: 'Svg' })).toBeFalsy()
    expect(await ui.find({ type: 'Text', text: /130k \/ 1M/ })).toBeFalsy()
    if (surface === 'terminal') {
      // Limits row: 48 + 3 + 27 = 78 columns, so 70 cells between `Ctx ` and ` 13%`.
      expect((await ui.find({ type: 'Text', text: /^Ctx/ }))?.text).toBe(
        `Ctx ${'█'.repeat(10)}${'░'.repeat(60)} 13%`,
      )
      expect((await ui.find({ type: 'Text', text: /^5h/ }))?.text).toBe(`5h ███┃█ 82% ${PROJECTING}`)
      expect((await ui.find({ type: 'Text', text: /^Week/ }))?.text).toBe('Week █┃░░░ 20% resets in 5d')
    } else {
      expect(await ui.find({ type: 'Text', text: /^Context/ })).toBeTruthy()
      expect(await ui.find({ type: 'Text', text: /runs out in ~42m/ })).toBeTruthy()
    }
    await ui.unmount()
  }
})

test('the grouped layout shortens its text in a narrower band', { options: { layout: 'grouped' } }, async ($, on) => {
  seed(on)

  const ui = await $.ui.mount({
    ...BAND,
    props: { ...BAND.props, bodyColumns: 70 },
    surface: 'terminal',
  })

  expect((await ui.find({ type: 'Text', text: /^5h/ }))?.text).toBe('5h ███┃█ 82% resets 1h 50m · out ~42m')
  expect((await ui.find({ type: 'Text', text: /^Week/ }))?.text).toBe('Week █┃░░░ 20% resets 5d')
  await ui.unmount()
})

/** Both kinds of full limit: at 100%, and a spend limit past it. */
const AT_LIMIT: Reading = {
  context: READING.context,
  limits: [
    { kind: 'five_hour', percentUsed: 100, resetsAt: at(1 * HOUR) },
    { kind: 'spend_limit', percentUsed: 104 },
  ],
}

for (const layout of ['compact', 'grouped', 'full', 'text']) {
  test(`limits at and past 100% are drawn in the ${layout} layout`, { options: { layout } }, async ($, on) => {
    seed(on, AT_LIMIT)

    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, surface })
      const shown = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')

      expect(shown.toLowerCase()).toContain('limit reached')
      if ((layout === 'full' || layout === 'compact') && surface !== 'terminal') {
        // The dials draw the percent inside the picture.
        const alts = (await ui.findAll({ type: 'Svg' })).map(d => d.props.alt).join('\n')
        expect(alts).toContain('100%')
        expect(alts).toContain('104%')
      } else {
        expect(shown).toContain('100%')
        expect(shown).toContain('104%')
      }
      await ui.unmount()
    }
  })
}

test('a measurement keeps what it does not carry', () => {
  const empty: Reading = { context: { window: 1_000_000 }, limits: [] }

  expect(mergeReading(READING, empty)).toEqual(READING)
  expect(mergeReading(null, empty)).toEqual(empty)

  const partial = mergeReading(READING, {
    ...empty,
    limits: [{ kind: 'five_hour', percentUsed: 100 }],
  })
  expect(partial.context).toEqual(READING.context)
  expect(partial.limits).toEqual([{ kind: 'five_hour', percentUsed: 100 }, READING.limits[1]!])

  const next: Reading = {
    context: { window: 200_000, tokens: 20_000, percent: 10 },
    limits: [
      { kind: 'five_hour', percentUsed: 1 },
      { kind: 'seven_day', percentUsed: 21 },
    ],
  }
  expect(mergeReading(READING, next)).toEqual(next)
})

test('a /clear drops the context figure and keeps the limits', async ($, on) => {
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('session.end', ($, e) => ({ sessionId: e.sessionId }))
  on('clock.now', () => ({ value: NOW }))
  on('ui.toast', () => ({ value: undefined }))

  await $.session.measure({
    context: { window: 200_000, tokens: 26_000, percent: 13 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 40 }],
    changed: ['context', 'rateLimits'],
  })

  const shown = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    const text = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
    await ui.unmount()

    return text
  }
  const end = (reason: 'clear' | 'other') =>
    $.session.end({ reason, sessionId: 'example', resume: { id: 'example' } })

  await end('other')
  expect(await shown()).toContain('13%')

  await end('clear')
  const after = await shown()
  expect(after).not.toContain('13%')
  expect(after).toContain('40%')
})

test('an empty measurement after a full one does not blank the band', async ($, on) => {
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('clock.now', () => ({ value: NOW }))
  on('ui.toast', () => ({ value: undefined }))

  const changed: ['context', 'rateLimits'] = ['context', 'rateLimits']

  await $.session.measure({
    context: { window: 200_000, tokens: 26_000, percent: 13 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 100 }],
    changed,
  })
  await $.session.measure({ context: { window: 200_000 }, rateLimits: [], changed })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    const alts = (await ui.findAll({ type: 'Svg' })).map(d => d.props.alt)
    const shown = [...texts, ...alts].join('\n')

    expect(shown).toContain('13%')
    expect(shown).toContain('100%')
    expect(shown.toLowerCase()).toContain('limit reached')
    await ui.unmount()
  }
})
