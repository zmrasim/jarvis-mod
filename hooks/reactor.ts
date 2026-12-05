import type { Phase } from '../types'

export type PhaseStyle = {
  color: string
  glow: string
  /** Seconds per turn of the outer ring. */
  spin: number
  /** Seconds per pulse of the core. */
  pulse: number
  label: string
}

export const PHASES: Record<Phase, PhaseStyle> = {
  idle: { color: '#3fd8ff', glow: '#0b4f63', spin: 28, pulse: 4.5, label: 'STANDING BY' },
  listening: { color: '#4cf2c0', glow: '#0c5c47', spin: 7, pulse: 1.1, label: 'LISTENING' },
  transcribing: { color: '#9d8cff', glow: '#352b73', spin: 5, pulse: 1.4, label: 'TRANSCRIBING' },
  thinking: { color: '#ffc861', glow: '#6b4a0c', spin: 3.5, pulse: 1.6, label: 'THINKING' },
  speaking: { color: '#8ef1ff', glow: '#16697a', spin: 10, pulse: 0.6, label: 'SPEAKING' },
  error: { color: '#ff5a67', glow: '#6b1a22', spin: 40, pulse: 2.4, label: 'FAULT' },
}

export const phaseStyle = (p: Phase): PhaseStyle => PHASES[p] ?? PHASES.idle

/** "LISTENING" -> "L I S T E N I N G"; words keep a wider gap. */
export const spaced = (text: string): string =>
  text
    .toUpperCase()
    .trim()
    .split(/\s+/)
    .map(word => [...word].join(' '))
    .join('   ')

const f = (n: number) => n.toFixed(2)

/** Point on a circle around (100, 100); 0 degrees is twelve o'clock. */
function polar(r: number, deg: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180
  return [100 + r * Math.cos(a), 100 + r * Math.sin(a)]
}

/** An SVG arc path from `a0` to `a1` degrees, clockwise. */
export function arcPath(r: number, a0: number, a1: number): string {
  const [x0, y0] = polar(r, a0)
  const [x1, y1] = polar(r, a1)
  const large = (a1 - a0) % 360 > 180 ? 1 : 0
  return `M${f(x0)} ${f(y0)}A${r} ${r} 0 ${large} 1 ${f(x1)} ${f(y1)}`
}

const rotate = (dur: number, reverse = false) =>
  `<animateTransform attributeName="transform" type="rotate" from="${reverse ? 360 : 0} 100 100" to="${reverse ? 0 : 360} 100 100" dur="${dur}s" repeatCount="indefinite"/>`

/**
 * The arc reactor for one phase: a precision-instrument face drawn in thin
 * strokes. Each phase sets the colour, the main ring's speed and the core's
 * pulse; the rest of the motion keys off those two numbers.
 */
export function reactorSvg(p: Phase): string {
  const s = phaseStyle(p)
  const c = s.color
  // Ids carry the phase, so two reactors on one page never borrow each other's gradients.
  const id = (name: string) => `jr-${p}-${name}`

  // Bezel: 120 fine ticks, every tenth a longer major tick.
  const ticks = Array.from({ length: 120 }, (_, i) => {
    const major = i % 10 === 0
    const [x0, y0] = polar(major ? 85 : 87.5, i * 3)
    const [x1, y1] = polar(91, i * 3)
    return `<line x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}" stroke-width="${major ? 1.1 : 0.5}" opacity="${major ? 0.9 : 0.45}"/>`
  }).join('')

  // Main gauge: three long arcs with even gaps.
  const gauge = [0, 120, 240].map(a => `<path d="${arcPath(78, a + 8, a + 104)}"/>`).join('')

  // Inner counter-ring: twelve short segments.
  const segments = Array.from({ length: 12 }, (_, i) => `<path d="${arcPath(64, i * 30 + 3, i * 30 + 24)}"/>`).join('')

  // Reactor coils: ten tapered blocks around the core.
  const coils = Array.from({ length: 10 }, (_, i) => {
    const a = i * 36
    const [ax, ay] = polar(34, a - 9)
    const [bx, by] = polar(34, a + 9)
    const [cx, cy] = polar(48, a + 7)
    const [dx, dy] = polar(48, a - 7)
    return `<path d="M${f(ax)} ${f(ay)}L${f(bx)} ${f(by)}L${f(cx)} ${f(cy)}L${f(dx)} ${f(dy)}Z"/>`
  }).join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
<defs>
<radialGradient id="${id('core')}" cx="50%" cy="50%" r="50%">
<stop offset="0%" stop-color="#ffffff"/>
<stop offset="35%" stop-color="${c}" stop-opacity="0.95"/>
<stop offset="100%" stop-color="${c}" stop-opacity="0"/>
</radialGradient>
<radialGradient id="${id('halo')}" cx="50%" cy="50%" r="50%">
<stop offset="55%" stop-color="${s.glow}" stop-opacity="0"/>
<stop offset="80%" stop-color="${s.glow}" stop-opacity="0.35"/>
<stop offset="100%" stop-color="${s.glow}" stop-opacity="0"/>
</radialGradient>
<linearGradient id="${id('sweep')}" x1="0" y1="0" x2="1" y2="1">
<stop offset="0%" stop-color="${c}" stop-opacity="0"/>
<stop offset="100%" stop-color="${c}" stop-opacity="0.9"/>
</linearGradient>
<filter id="${id('glow')}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>
<circle cx="100" cy="100" r="98" fill="url(#${id('halo')})"/>
<g stroke="${c}" fill="none" filter="url(#${id('glow')})">
<circle cx="100" cy="100" r="94.5" stroke-width="0.6" opacity="0.5"/>
<g>${ticks}${rotate(s.spin * 4)}</g>
<g stroke-width="2.4" stroke-linecap="round" opacity="0.95">${gauge}${rotate(s.spin)}</g>
<circle cx="100" cy="100" r="71" stroke-width="0.5" opacity="0.35"/>
<g stroke-width="1.6" stroke-linecap="butt" opacity="0.7">${segments}${rotate(s.spin * 1.6, true)}</g>
<g><path d="${arcPath(56, 0, 250)}" stroke="url(#${id('sweep')})" stroke-width="1.2" stroke-linecap="round"/>${rotate(s.spin * 0.7)}</g>
<circle cx="100" cy="100" r="50.5" stroke-width="0.8" opacity="0.6"/>
<g fill="${c}" fill-opacity="0.14" stroke-width="0.8" stroke-linejoin="round" opacity="0.9">${coils}</g>
<circle cx="100" cy="100" r="31" stroke-width="1.2"/>
</g>
<circle cx="100" cy="100" r="22" fill="url(#${id('core')})">
<animate attributeName="r" values="18;24;18" dur="${s.pulse}s" repeatCount="indefinite" calcMode="spline" keySplines="0.45 0 0.55 1;0.45 0 0.55 1"/>
<animate attributeName="opacity" values="0.75;1;0.75" dur="${s.pulse}s" repeatCount="indefinite" calcMode="spline" keySplines="0.45 0 0.55 1;0.45 0 0.55 1"/>
</circle>
<circle cx="100" cy="100" r="6.5" fill="#ffffff" opacity="0.95"/>
</svg>`
}
