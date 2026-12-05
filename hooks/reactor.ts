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
  idle: { color: '#19e3ff', glow: '#0a6f80', spin: 14, pulse: 4, label: 'STANDING BY' },
  listening: { color: '#3dffb5', glow: '#0d7a55', spin: 3, pulse: 0.9, label: 'LISTENING' },
  transcribing: { color: '#a98bff', glow: '#4a3a8c', spin: 2, pulse: 1.4, label: 'TRANSCRIBING' },
  thinking: { color: '#ffc54a', glow: '#7a5a10', spin: 1.6, pulse: 1.2, label: 'THINKING' },
  speaking: { color: '#7ff4ff', glow: '#19a6c0', spin: 4, pulse: 0.5, label: 'SPEAKING' },
  error: { color: '#ff4d5e', glow: '#7a1620', spin: 24, pulse: 2.5, label: 'FAULT' },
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

/** The arc reactor for one phase: an SVG document animated with SMIL. */
export function reactorSvg(p: Phase): string {
  const s = phaseStyle(p)
  const segments = Array.from({ length: 10 }, (_, i) => {
    const a = (i * 36 * Math.PI) / 180
    const x1 = 100 + Math.cos(a) * 46
    const y1 = 100 + Math.sin(a) * 46
    const x2 = 100 + Math.cos(a) * 62
    const y2 = 100 + Math.sin(a) * 62
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${s.color}" stroke-width="7" stroke-linecap="round" opacity="0.85"/>`
  }).join('')
  const spin = (dur: number, reverse = false) =>
    `<animateTransform attributeName="transform" type="rotate" from="${reverse ? 360 : 0} 100 100" to="${reverse ? 0 : 360} 100 100" dur="${dur}s" repeatCount="indefinite"/>`

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
<defs>
<radialGradient id="core" cx="50%" cy="50%" r="50%">
<stop offset="0%" stop-color="#ffffff"/>
<stop offset="45%" stop-color="${s.color}"/>
<stop offset="100%" stop-color="${s.glow}" stop-opacity="0"/>
</radialGradient>
<filter id="blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4"/></filter>
</defs>
<circle cx="100" cy="100" r="92" fill="none" stroke="${s.glow}" stroke-width="2"/>
<g>
<circle cx="100" cy="100" r="84" fill="none" stroke="${s.color}" stroke-width="3" stroke-dasharray="18 10" opacity="0.9"/>
${spin(s.spin)}
</g>
<g>
<circle cx="100" cy="100" r="72" fill="none" stroke="${s.color}" stroke-width="1.5" stroke-dasharray="4 6" opacity="0.6"/>
${spin(s.spin * 1.5, true)}
</g>
<g>${segments}${spin(s.spin * 2.5)}</g>
<circle cx="100" cy="100" r="38" fill="none" stroke="${s.color}" stroke-width="2.5"/>
<circle cx="100" cy="100" r="30" fill="url(#core)" filter="url(#blur)">
<animate attributeName="r" values="24;34;24" dur="${s.pulse}s" repeatCount="indefinite"/>
<animate attributeName="opacity" values="0.7;1;0.7" dur="${s.pulse}s" repeatCount="indefinite"/>
</circle>
<circle cx="100" cy="100" r="12" fill="#ffffff" opacity="0.9"/>
</svg>`
}
