// The dial and the pill bar that graphical surfaces draw, as SVG text. Pure functions.
import type { Dial } from './meter'

export type Tone = 'green' | 'yellow' | 'red'

/** The colour a percent has: yellow from 50, red from 80. */
export const toneOf = (percent: number): Tone =>
  percent >= 80 ? 'red' : percent >= 50 ? 'yellow' : 'green'

/** Pastel fills for segments and bars. */
export const FILL: Record<Tone, string> = { green: '#8FD6AE', yellow: '#F6D776', red: '#F59C97' }
/** The same hues, deep enough for text on light and dark backgrounds. */
export const INK: Record<Tone, string> = { green: '#3B9566', yellow: '#B07F12', red: '#D65A54' }

const SEGMENTS = 10
const STEP = 180 / SEGMENTS
/** The space between two segments, in degrees. */
const SPACE = 3.6
/** The pace moves the tick in steps of this many percent, so the drawing seldom changes. */
const PACE_STEP = 5

const CX = 50
const CY = 50
const R = 41

const at = (degrees: number, radius: number) => {
  const a = ((180 + degrees) * Math.PI) / 180

  return `${(CX + radius * Math.cos(a)).toFixed(2)} ${(CY + radius * Math.sin(a)).toFixed(2)}`
}

/** One ring segment: outer arc, side, inner arc, side. */
const segment = (i: number) => {
  const from = i * STEP + SPACE / 2
  const to = (i + 1) * STEP - SPACE / 2
  const outer = R + 6
  const inner = R - 6

  return `M${at(from, outer)}A${outer} ${outer} 0 0 1 ${at(to, outer)}L${at(to, inner)}A${inner} ${inner} 0 0 0 ${at(from, inner)}Z`
}

/**
 * The motion of the used parts, which carry `class="on"` and a delay in `--d`.
 * The end state is the plain drawing, for a surface that plays no motion, and
 * the first frame already shows the used parts, for one that stops there.
 */
const MOTION = [
  `<style>@media (prefers-reduced-motion:no-preference){`,
  `.on{animation:on .32s var(--d) ease-out backwards}`,
  `.last{animation:on .32s var(--d) ease-out backwards,beat 1.1s calc(var(--d) + .5s) ease-in-out 3}}`,
  `@keyframes on{from{opacity:.35}}@keyframes beat{50%{opacity:.35}}</style>`,
].join('')

/**
 * The parts of a scale, each in the colour of its own place on it. The used
 * parts light up one after the other; from 80% the last one pulses three times.
 */
function parts(percent: number, count: number, shape: (i: number) => string, startMs: number, stepMs: number) {
  const lit = Math.min(count, Math.ceil((percent * count) / 100))
  const isHigh = toneOf(percent) === 'red'

  return Array.from({ length: count }, (_, i) => {
    const track = `<path d="${shape(i)}" fill="#8A8A8A" fill-opacity=".22" stroke="none"/>`
    if (i >= lit) return track

    const colour = FILL[toneOf((i * 100) / count)]
    const last = isHigh && i === lit - 1 ? ' class="on last"' : ' class="on"'

    return `${track}<path${last} style="--d:${startMs + i * stepMs}ms" d="${shape(i)}" fill="${colour}" stroke="${colour}"/>`
  }).join('')
}

const PILLS = 20
const PITCH = 20

/** One pill of the bar: a flat run with round ends. */
const pill = (i: number) => `M${i * PITCH + 5} 5.5H${(i + 1) * PITCH - 5}`

/**
 * A flat bar of twenty pills, 5% each. It has no size of its own, so it fills
 * the width of what holds it.
 */
export function pillBarSvg(percent: number): string {
  // A pill is a thick line with round ends, so its colour is its stroke.
  const drawn = parts(percent, PILLS, pill, 0, 28).replaceAll(
    'fill="#8A8A8A" fill-opacity=".22" stroke="none"',
    'stroke="#8A8A8A" stroke-opacity=".22"',
  )

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PILLS * PITCH} 11">`,
    MOTION,
    `<g stroke-width="8" stroke-linecap="round">${drawn}</g>`,
    `</svg>`,
  ].join('')
}

/**
 * A half dial of ten segments with the percent inside and the pace as a tick.
 * The dials of a row light up in turn: `order` is the dial's place in it.
 */
export function dialSvg(dial: Dial, order = 0): string {
  const segments = parts(dial.percent, SEGMENTS, segment, order * 180, 55)
  // At the very start of a window, or at the limit, the pace says nothing.
  const pace = dial.isFull ? 0 : Math.round((dial.pace ?? 0) / PACE_STEP) * PACE_STEP
  let tick = ''
  if (pace > 0) {
    const degrees = (pace * 180) / 100
    tick = `<path d="M${at(degrees, R - 9)}L${at(degrees, R + 8.5)}" stroke="#6B7280" stroke-width="2.6" stroke-linecap="round"/>`
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 54" width="100" height="54">`,
    MOTION,
    `<g stroke-width="1.4" stroke-linejoin="round">${segments}</g>`,
    tick,
    `<text x="${CX}" y="49.5" text-anchor="middle" fill="${INK[toneOf(dial.percent)]}" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" font-weight="700" font-size="${dial.percent > 99 ? 20 : 24}">${dial.percent}<tspan font-size="13" dx="1">%</tspan></text>`,
    `</svg>`,
  ].join('')
}
