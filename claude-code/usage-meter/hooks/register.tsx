// usage-meter: a band above the prompt with Context, 5-hour and Weekly dials,
// and toasts when a limit or the context needs attention.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionContextUsage, SessionRateLimit } from 'claude-code'

import type { Reading } from '../types'
import {
  DIAL_GAP,
  HEAVY_CONTEXT,
  SHORT_BAR,
  TURN_TOAST,
  dialsOf,
  filledCells,
  fiveHour,
  groupedOf,
  isHeavy,
  layoutOf,
  mergeReading,
  modelName,
  partsOf,
  readingAlerts,
  staleKeys,
} from './meter'
import type { Band, Dial, Part } from './meter'

// Change a tag when that value's shape changes: an older version's value,
// which outlives a reload, is then read as the initial one.
const reading = atom({ plugin: 'usage-meter', key: 'reading' } as const, null, {
  shape: 'reading-1',
})
const alerted = atom({ plugin: 'usage-meter', key: 'alerted' } as const, [], {
  shape: 'alerted-1',
})
const clock = atom({ plugin: 'usage-meter', key: 'now' } as const, 0)

const MINUTE = 60_000

/** Colours for graphical surfaces, readable on light and dark backgrounds. */
const HEX: Record<Band, string> = { green: '#2E9E6A', amber: '#D99A2B', red: '#E0544B' }
/** Theme colours for the terminal. */
const THEME: Record<Band, 'success' | 'warning' | 'error'> = {
  green: 'success',
  amber: 'warning',
  red: 'error',
}

function toReading(context: SessionContextUsage, limits: SessionRateLimit[]): Reading {
  return {
    context: {
      window: context.window,
      ...(context.tokens !== undefined && { tokens: context.tokens }),
      ...(context.percent !== undefined && { percent: context.percent }),
    },
    limits: limits.map(l => ({
      kind: l.kind,
      percentUsed: l.percentUsed,
      ...(l.resetsAt !== undefined && { resetsAt: l.resetsAt }),
    })),
  }
}

/** Shows each alert not shown yet, and forgets the ones that no longer hold. */
async function raise($: EngineInterface, alerts: { key: string; text: string }[], now: number) {
  const current = await read($, reading)
  const shown = await read($, alerted)
  const stale = current === null ? [] : staleKeys(shown, current, now)
  const fresh = alerts.filter(a => !shown.includes(a.key))

  for (const alert of fresh) $.ui.toast(alert.text)

  if (fresh.length > 0 || stale.length > 0) {
    await update($, alerted, keys =>
      [...keys.filter(k => !stale.includes(k)), ...fresh.map(a => a.key)].slice(-100),
    )
  }
}

// The 5-hour figure when the current main-loop turn started, to measure
// what one turn costs. A reload forgets it; the next turn sets it again.
let turnStart: { turnId: string; fiveHour: number } | undefined
let turnToasted: string | undefined

/** Toasts once for a main-loop turn that used a large share of the 5-hour limit. */
async function checkTurn($: EngineInterface) {
  if (turnStart === undefined || turnToasted === turnStart.turnId) return
  const now = fiveHour(await read($, reading), await $.clock.now())
  if (now === undefined) return

  const spent = now - turnStart.fiveHour
  if (spent >= TURN_TOAST) {
    turnToasted = turnStart.turnId
    $.ui.toast(`That turn used ${Math.round(spent)}% of the 5-hour limit.`)
  }
}

export const register: Register = (on, options) => {
  // A change in /config reloads the module, so reading this once is enough.
  const layout = layoutOf(options.layout)

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const now = await $.clock.now()
    const usage = await $.session.usage()

    await update($, clock, () => now)
    if (usage.context.percent !== undefined || usage.rateLimits.length > 0) {
      const measured = toReading(usage.context, usage.rateLimits)
      await update($, reading, previous => mergeReading(previous, measured))
    }
    // Countdowns and pace move with the clock, not only with usage.
    $.clock.every(MINUTE, () => {
      void $.clock.now().then(t => update($, clock, () => t))
    })

    return result
  })

  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    const now = await $.clock.now()
    const latest = toReading(e.context, e.rateLimits)

    // A measurement without figures must not blank the band.
    await update($, reading, previous => mergeReading(previous, latest))
    await update($, clock, () => now)
    const merged = (await read($, reading)) ?? latest
    await raise($, readingAlerts(merged, now), now)
    await checkTurn($)

    return result
  })

  // A /clear empties the context, and no measurement says so until the next
  // response: drop the stored context figure so the band does not keep it.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      await update($, reading, current =>
        current === null ? null : { ...current, context: { window: current.context.window } },
      )
    }

    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const percent = fiveHour(await read($, reading), await $.clock.now())
      turnStart = percent === undefined ? undefined : { turnId: e.turnId, fiveHour: percent }
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined) return result

    await checkTurn($)

    const model = e.usage?.model
    const percent = (await read($, reading))?.context.percent
    if (isHeavy(model) && percent !== undefined && percent >= HEAVY_CONTEXT && model) {
      await raise(
        $,
        [
          {
            key: 'context:heavy',
            text: `${modelName(model)} re-reads ${percent}% of the context every turn. /compact or /clear makes turns cheaper.`,
          },
        ],
        await $.clock.now(),
      )
    }

    return result
  })

  on('agent.spawn', async ($, e, next) => {
    const result = await next(e)
    if (result.deny === undefined && isHeavy(result.model)) {
      $.ui.toast(
        `Subagent "${e.description}" runs on ${modelName(result.model)}, which uses limits fastest.`,
      )
    }

    return result
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const current = await read($, reading)
    if (e.props.hasSurvey || current === null) return next(e)

    const now = (await read($, clock)) || (await $.clock.now())
    const dials = dialsOf(current, now)
    if (dials.length === 0) return next(e)

    if (e.surface === 'terminal') {
      const { Box, Text } = $.ui.resolve(e)
      const cellsOf = (dial: Dial, cells: number) =>
        bar(dial, cells).map(cell => (
          <Text color={cell.color} dimColor={cell.isDim}>
            {cell.glyph}
          </Text>
        ))
      /** One dial of a one-row layout: label, bar, percent and text. */
      const small = (dial: Dial, cells: number, parts: Part[]) => (
        <Box key={dial.id}>
          <Text>
            <Text bold>{dial.short}</Text> {cellsOf(dial, cells)} <Text color={THEME[dial.band]} bold>
              {`${dial.percent}%`}
            </Text>
            {parts.map((part, i) => (
              <Text
                color={part.isWarning ? THEME[dial.band] : undefined}
                dimColor={!part.isWarning}
              >
                {`${i === 0 ? ' ' : ' · '}${part.text}`}
              </Text>
            ))}
          </Text>
        </Box>
      )

      if (layout === 'compact') {
        return (
          <Box flexDirection="row" flexWrap="wrap" columnGap={DIAL_GAP}>
            {dials.map(dial => small(dial, SHORT_BAR, partsOf(dial, layout)))}
          </Box>
        )
      }

      if (layout === 'grouped') {
        const group = groupedOf(dials, e.props.bodyColumns)

        return (
          <Box flexDirection="column">
            {group.context && small(group.context, group.cells, [])}
            {group.limits.length > 0 && (
              <Box flexDirection="row" flexWrap="wrap" columnGap={DIAL_GAP}>
                {group.limits.map(({ dial, parts }) => small(dial, SHORT_BAR, parts))}
              </Box>
            )}
          </Box>
        )
      }

      if (layout === 'text') {
        return (
          <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
            {dials.map((dial, n) => (
              <Box key={dial.id}>
                <Text>
                  {dial.short}{' '}
                  <Text color={THEME[dial.band]}>{`${dial.percent}%`}</Text>
                  {partsOf(dial, layout).map(part => (
                    <Text
                      color={part.isWarning ? THEME[dial.band] : undefined}
                      dimColor={!part.isWarning}
                    >
                      {`, ${part.text}`}
                    </Text>
                  ))}
                  {n < dials.length - 1 && <Text dimColor> ·</Text>}
                </Text>
              </Box>
            ))}
          </Box>
        )
      }

      return (
        <Box flexDirection="row" flexWrap="wrap" columnGap={3}>
          {dials.map(dial => (
            <Box key={dial.id} flexDirection="column">
              <Text>
                <Text bold>{dial.label.padEnd(7)}</Text> {cellsOf(dial, 10)} <Text color={THEME[dial.band]} bold>
                  {`${dial.percent}%`.padStart(4)}
                </Text>
              </Text>
              <Text color={dial.isWarning ? THEME[dial.band] : undefined} dimColor={!dial.isWarning}>
                {dial.caption || ' '}
              </Text>
            </Box>
          ))}
        </Box>
      )
    }

    if (layout === 'compact' || layout === 'grouped') {
      const { Box, Text } = $.ui.resolve(e)
      const track = (dial: Dial, size: { width: number } | { flexGrow: number }) => (
        <Box {...size} height={0.3} backgroundColor="promptBorder">
          <Box
            width={`${Math.min(100, dial.percent)}%`}
            height={0.3}
            backgroundColor={HEX[dial.band]}
          />
        </Box>
      )
      const percent = (dial: Dial) => (
        <Text color={HEX[dial.band]} weight="semibold">
          {`${dial.percent}%`}
        </Text>
      )
      const small = (dial: Dial) => (
        <Box key={dial.id} flexDirection="row" gap="sm" alignItems="center">
          <Text weight="semibold">{dial.label}</Text>
          {track(dial, { width: 8 })}
          {percent(dial)}
          <Text>
            {partsOf(dial, layout).map((part, i) => (
              <Text
                color={part.isWarning ? HEX[dial.band] : undefined}
                dimColor={!part.isWarning}
              >
                {`${i === 0 ? '' : ' · '}${part.text}`}
              </Text>
            ))}
          </Text>
        </Box>
      )
      const row = (shown: Dial[]) => (
        <Box flexDirection="row" flexWrap="wrap" gap="xl" alignItems="center">
          {shown.map(small)}
        </Box>
      )
      const context = dials.find(d => d.id === 'context')
      const limits = dials.filter(d => d.id !== 'context')

      // With no context or no limits there is nothing to group.
      if (layout === 'compact' || !context || limits.length === 0) return row(dials)

      // As wide as the limits row, which the context bar then fills.
      return (
        <Box flexDirection="column" alignSelf="flex-start">
          <Box key={context.id} flexDirection="row" gap="sm" alignItems="center">
            <Text weight="semibold">{context.label}</Text>
            {track(context, { flexGrow: 1 })}
            {percent(context)}
          </Box>
          {row(limits)}
        </Box>
      )
    }

    if (layout === 'text') {
      const { Box, Text } = $.ui.resolve(e)

      return (
        <Box flexDirection="row" flexWrap="wrap" gap="sm">
          {dials.map((dial, n) => (
            <Box key={dial.id}>
              <Text>
                {dial.short}{' '}
                <Text color={HEX[dial.band]}>{`${dial.percent}%`}</Text>
                {partsOf(dial, layout).map(part => (
                  <Text
                    color={part.isWarning ? HEX[dial.band] : undefined}
                    dimColor={!part.isWarning}
                  >
                    {`, ${part.text}`}
                  </Text>
                ))}
                {n < dials.length - 1 && <Text dimColor> ·</Text>}
              </Text>
            </Box>
          ))}
        </Box>
      )
    }

    const { Box, Text, Svg } = $.ui.resolve(e)

    return (
      <Box flexDirection="row" flexWrap="wrap" gap="xl" alignItems="center">
        {dials.map(dial => (
          <Box key={dial.id} flexDirection="row" gap="sm" alignItems="center">
            <Svg source={gauge(dial)} alt={`${dial.label} ${dial.percent}%`} width={112} height={68} />
            <Box flexDirection="column">
              <Text weight="semibold" size="heading">
                {dial.label}
              </Text>
              <Text color={dial.isWarning ? HEX[dial.band] : undefined} dimColor={!dial.isWarning}>
                {dial.caption}
              </Text>
            </Box>
          </Box>
        ))}
      </Box>
    )
  })
}

type Cell = { glyph: string; color?: 'success' | 'warning' | 'error' | 'text'; isDim?: boolean }

/** A text bar of `cells` cells, with the pace tick in the cell the clock has reached. */
function bar(dial: Dial, cells: number): Cell[] {
  const step = 100 / cells
  const filled = filledCells(dial.percent, cells)
  const tick = dial.pace === undefined ? -1 : Math.min(cells - 1, Math.floor(dial.pace / step))

  return Array.from({ length: cells }, (_, i): Cell => {
    if (i === tick) return { glyph: '┃', color: 'text' }

    return i < filled ? { glyph: '█', color: THEME[dial.band] } : { glyph: '░', isDim: true }
  })
}

/** A ten-segment arc gauge with a glow, the percent inside, the pace as a tick. */
function gauge(dial: Dial): string {
  const cx = 70
  const cy = 72
  const r = 52
  const xy = (deg: number, radius = r): [string, string] => {
    const a = (deg * Math.PI) / 180

    return [(cx + radius * Math.cos(a)).toFixed(2), (cy - radius * Math.sin(a)).toFixed(2)]
  }
  const point = (deg: number) => xy(deg).join(' ')
  const filled = Math.min(10, Math.ceil(dial.percent / 10))
  const colour = HEX[dial.band]
  const segments = Array.from({ length: 10 }, (_, i) => {
    const from = 180 - i * 18 - 2.2
    const to = 180 - (i + 1) * 18 + 2.2

    return { d: `M ${point(from)} A ${r} ${r} 0 0 1 ${point(to)}`, isOn: i < filled }
  })
  const path = (d: string) => `<path d="${d}"/>`
  let tick = ''
  if (dial.pace !== undefined) {
    const deg = 180 - dial.pace * 1.8
    const [x1, y1] = xy(deg, r - 13)
    const [x2, y2] = xy(deg, r + 12)
    tick = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#6B7280" stroke-width="4" stroke-linecap="round"/>`
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 84" width="140" height="84">`,
    `<defs><filter id="glow" filterUnits="userSpaceOnUse" x="0" y="0" width="140" height="84">`,
    `<feGaussianBlur stdDeviation="2.5" result="b"/>`,
    `<feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`,
    `<g fill="none" stroke-width="14" stroke="#8A8A8A" stroke-opacity="0.32">`,
    segments.filter(s => !s.isOn).map(s => path(s.d)).join(''),
    `</g>`,
    `<g fill="none" stroke-width="14" stroke="${colour}" filter="url(#glow)">`,
    segments.filter(s => s.isOn).map(s => path(s.d)).join(''),
    `</g>`,
    tick,
    `<text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="${colour}" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" font-weight="700" font-size="30">${dial.percent}<tspan font-size="15" dx="2">%</tspan></text>`,
    `</svg>`,
  ].join('')
}
