// The dials that graphical surfaces draw, as SVG text. Pure functions.
import type { Band, Dial } from './meter'

/** Colours for graphical surfaces, readable on light and dark backgrounds. */
export const HEX: Record<Band, string> = { green: '#2E9E6A', amber: '#D99A2B', red: '#E0544B' }

const FONT = `font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" font-weight="700"`

/** Where the small dial's sweep starts, and how far it turns, clockwise in degrees. */
const START = 135
const SWEEP = 270

/**
 * A small dial for one row: an arc open at the bottom, the percent inside
 * without its sign, and the pace as a tick.
 */
export function smallGauge(dial: Dial): string {
  const c = 20
  const r = 15.5
  const xy = (deg: number, radius = r) => {
    const a = (deg * Math.PI) / 180

    return `${(c + radius * Math.cos(a)).toFixed(2)} ${(c + radius * Math.sin(a)).toFixed(2)}`
  }
  const arc = (degrees: number) =>
    `M ${xy(START)} A ${r} ${r} 0 ${degrees > 180 ? 1 : 0} 1 ${xy(START + degrees)}`
  const turned = (percent: number) => (Math.min(100, Math.max(0, percent)) / 100) * SWEEP
  const colour = HEX[dial.band]
  const used = turned(dial.percent)

  const tick =
    dial.pace === undefined
      ? ''
      : `<path d="M ${xy(START + turned(dial.pace), r - 3.6)} L ${xy(START + turned(dial.pace), r + 3.6)}" stroke="#6B7280" stroke-width="2"/>`

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40">`,
    `<g fill="none" stroke-width="5" stroke-linecap="round">`,
    `<path d="${arc(SWEEP)}" stroke="#8A8A8A" stroke-opacity="0.28"/>`,
    used > 0 ? `<path d="${arc(used)}" stroke="${colour}"/>` : '',
    tick,
    `</g>`,
    `<text x="${c}" y="24.6" text-anchor="middle" fill="${colour}" ${FONT} font-size="${dial.percent > 99 ? 11 : 13}">${dial.percent}</text>`,
    `</svg>`,
  ].join('')
}

/** A ten-segment arc gauge with a glow, the percent inside, the pace as a tick. */
export function gauge(dial: Dial): string {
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
    `<text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="${colour}" ${FONT} font-size="30">${dial.percent}<tspan font-size="15" dx="2">%</tspan></text>`,
    `</svg>`,
  ].join('')
}
