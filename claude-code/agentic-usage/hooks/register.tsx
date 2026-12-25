// agentic-usage: a band above the prompt with Context, 5-hour and Weekly dials,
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
import { FILL, INK, barSvg, dialSvg, toneOf } from './gauge'

// Change a tag when that value's shape changes: an older version's value,
// which outlives a reload, is then read as the initial one.
const reading = atom({ plugin: 'agentic-usage', key: 'reading' } as const, null, {
  shape: 'reading-1',
})
const alerted = atom({ plugin: 'agentic-usage', key: 'alerted' } as const, [], {
  shape: 'alerted-1',
})
const clock = atom({ plugin: 'agentic-usage', key: 'now' } as const, 0)

const MINUTE = 60_000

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

      // No pictures in the terminal: `mini` is `grouped` with the context last.
      if (layout === 'grouped' || layout === 'mini') {
        const group = groupedOf(dials, e.props.bodyColumns)

        return (
          <Box flexDirection={layout === 'mini' ? 'column-reverse' : 'column'}>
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

    if (layout === 'grouped') {
      const { Box, Text } = $.ui.resolve(e)
      const track = (dial: Dial, size: { width: number } | { flexGrow: number }) => (
        <Box {...size} height={0.3} backgroundColor="promptBorder">
          <Box
            width={`${Math.min(100, dial.percent)}%`}
            height={0.3}
            backgroundColor={FILL[toneOf(dial.percent)]}
          />
        </Box>
      )
      const percent = (dial: Dial) => (
        <Text color={INK[toneOf(dial.percent)]} weight="semibold">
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
                color={part.isWarning ? INK[dial.isFull ? 'red' : 'yellow'] : undefined}
                dimColor={!part.isWarning}
              >
                {`${i === 0 ? '' : ' · '}${part.text}`}
              </Text>
            ))}
          </Text>
        </Box>
      )
      const row = (shown: Dial[]) => (
        <Box flexDirection="row" flexWrap="wrap" columnGap="xl" rowGap="sm" alignItems="center">
          {shown.map(small)}
        </Box>
      )
      const context = dials.find(d => d.id === 'context')
      const limits = dials.filter(d => d.id !== 'context')

      // With no context or no limits there is nothing to group.
      if (!context || limits.length === 0) return row(dials)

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
                <Text color={INK[toneOf(dial.percent)]}>{`${dial.percent}%`}</Text>
                {partsOf(dial, layout).map(part => (
                  <Text
                    color={part.isWarning ? INK[dial.isFull ? 'red' : 'yellow'] : undefined}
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

    // `compact`, `mini` and `full`: dials with the name under them and the
    // figures beside.
    const { Box, Text, Svg } = $.ui.resolve(e)
    const width = layout === 'full' ? 92 : 68
    const nameOf = (dial: Dial) => (
      <Text size="footnote" weight="semibold">
        {dial.label}
      </Text>
    )
    const linesOf = (dial: Dial) =>
      dial.lines.map(line => (
        <Text key={line.rest ?? line.strong}>
          <Text
            weight="semibold"
            color={line.isWarning ? INK[dial.isFull ? 'red' : 'yellow'] : undefined}
          >
            {line.strong}
          </Text>
          {line.rest !== undefined && <Text dimColor>{` ${line.rest}`}</Text>}
        </Text>
      ))
    const row = (shown: Dial[]) => (
      <Box flexDirection="row" flexWrap="wrap" columnGap="xl" rowGap={0.4} alignItems="flex-start">
        {shown.map((dial, order) => (
          <Box key={dial.id} flexDirection="row" flexWrap="nowrap" gap="sm" alignItems="center">
            <Box flexDirection="column" alignItems="center">
              <Svg
                source={dialSvg(dial, order)}
                alt={`${dial.label} ${dial.percent}%`}
                width={width}
                height={Math.round(width * 0.54)}
              />
              {nameOf(dial)}
            </Box>
            <Box flexDirection="column">{linesOf(dial)}</Box>
          </Box>
        ))}
      </Box>
    )

    const context = dials.find(d => d.id === 'context')
    const limits = dials.filter(d => d.id !== 'context')
    if (layout !== 'mini' || !context || limits.length === 0) return row(dials)

    // The context line is as wide as the limit dials: its bar has no width of its
    // own (`width={0}`), and grows into what the dials leave.
    return (
      <Box flexDirection="column" alignSelf="flex-start" rowGap={0.3}>
        {row(limits)}
        <Box key={context.id} flexDirection="row" flexWrap="nowrap" gap="sm" alignItems="center">
          <Text>
            {nameOf(context)}
            <Text size="footnote" weight="semibold" color={INK[toneOf(context.percent)]}>
              {` ${context.percent}%`}
            </Text>
          </Text>
          <Box width={0} flexGrow={1}>
            <Svg source={barSvg(context.percent)} alt={`${context.label} ${context.percent}%`} />
          </Box>
          <Box>{linesOf(context)}</Box>
        </Box>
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
