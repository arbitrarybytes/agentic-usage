// The dial and the bar that graphical surfaces draw, as SVG text. Pure functions.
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

  return `path d="M${at(from, outer)}A${outer} ${outer} 0 0 1 ${at(to, outer)}L${at(to, inner)}A${inner} ${inner} 0 0 0 ${at(from, inner)}Z"`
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
    const track = `<${shape(i)} fill="#8A8A8A" fill-opacity=".22" stroke="none"/>`
    if (i >= lit) return track

    const colour = FILL[toneOf((i * 100) / count)]
    const last = isHigh && i === lit - 1 ? ' class="on last"' : ' class="on"'

    return `${track}<${shape(i)}${last} style="--d:${startMs + i * stepMs}ms" fill="${colour}" stroke="${colour}"/>`
  }).join('')
}

/** The bar's height in CSS pixels. */
export const BAR_HEIGHT = 14

/** One segment of the bar. Across, it is in percent, so the bar has any width. */
const block = (i: number) =>
  `rect x="${(1.8 + i * 9.68).toFixed(2)}%" y="3" width="9.28%" height="${BAR_HEIGHT - 6}" rx="1"`

/**
 * The dial made flat: its ten segments in a row, in an outlined rectangle. It
 * takes the width of what holds it, and keeps its height.
 */
export function barSvg(percent: number): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="${BAR_HEIGHT}">`,
    MOTION,
    `<rect x=".3%" y=".5" width="99.4%" height="${BAR_HEIGHT - 1}" rx="3" fill="none" stroke="#8A8A8A" stroke-opacity=".55"/>`,
    `<g stroke-width="0">${parts(percent, SEGMENTS, block, 0, 55)}</g>`,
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
