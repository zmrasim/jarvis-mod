import { describe, expect, test } from 'claude-code/testing'

import { talkLabel, toggleLabel } from '../hooks/hud'
import { PHASES, reactorSvg, spaced } from '../hooks/reactor'
import { callDetail } from '../hooks/systems'
import type { Phase } from '../types'

const PANE = {
  plugin: 'jarvis',
  component: 'Pane',
  requestId: 'jarvis',
  props: {
    title: 'JARVIS',
    isFocused: true,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop'] as const

describe('pure parts', () => {
  test('the main button follows the phase', async () => {
    expect(talkLabel('idle')).toBe('Talk')
    expect(talkLabel('listening')).toBe('Stop')
    expect(talkLabel('speaking')).toBe('Hush')
    expect(talkLabel('thinking')).toBe('Talk')
    expect(toggleLabel('Hey Jarvis', true)).toBe('Hey Jarvis: ON')
  })

  test('status lines are spaced out', async () => {
    expect(spaced('listening')).toBe('L I S T E N I N G')
    expect(spaced('standing by')).toBe('S T A N D I N G   B Y')
  })

  test('every phase has its own colour and speed in the reactor', async () => {
    const phases: Phase[] = ['idle', 'listening', 'transcribing', 'thinking', 'speaking', 'error']
    const colours = new Set(phases.map(p => PHASES[p].color))
    expect(colours.size).toBe(phases.length)
    for (const p of phases) {
      const svg = reactorSvg(p)
      expect(svg.startsWith('<svg')).toBe(true)
      expect(svg.includes(PHASES[p].color)).toBe(true)
      expect(svg.includes(`dur="${PHASES[p].spin}s"`)).toBe(true)
    }
  })

  test('tool call details are short and single-line', async () => {
    expect(callDetail('Bash', { command: 'ls\n -la', description: 'List files' })).toBe('List files')
    expect(callDetail('Read', { file_path: '/a/b.ts' })).toBe('/a/b.ts')
    expect(callDetail('Bash', { command: 'x'.repeat(80) }).length).toBe(48)
  })
})

test('the HUD draws its panels and buttons on every surface', async ($, on) => {
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ key: 'talk' }))?.props.label).toBe('Talk')
    expect((await ui.find({ key: 'wake' }))?.props.label).toBe('Hey Jarvis: OFF')
    expect((await ui.find({ key: 'speak' }))?.props.label).toBe('Speak every reply: OFF')
    expect((await ui.find({ key: 'brain' }))?.props.label).toBe('Second Brain')
    expect(await ui.find({ type: 'Text', text: /S T A N D I N G/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /C O M M S/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /All quiet/ })).toBeDefined()
    await ui.unmount()
  }
})

test('toggles flip', async ($, on) => {
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', () => ({ value: true }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('process.spawn', async function* () {
    yield { stream: 'stdout' as const, text: 'READY\n' }
    await new Promise<void>(() => undefined) // the listener keeps running
    return { value: { code: 0, signal: null } }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'wake' })
  expect((await ui.find({ key: 'wake' }))?.props.label).toBe('Hey Jarvis: ON')
  await ui.press({ key: 'speak' })
  expect((await ui.find({ key: 'speak' }))?.props.label).toBe('Speak every reply: ON')
  await ui.unmount()
})

test('a speaking phase turns Talk into Hush, and an error shows Retry', async ($, on) => {
  // What an earlier turn stored, as the host keeps a shaped value.
  const stored: Record<string, unknown> = { phase: { shape: 'phase-1', value: 'speaking' } }
  on('state.get', (_, e) => {
    const value = stored[e.key]
    return { value: { value, version: value === undefined ? 0 : 1 } }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ key: 'talk' }))?.props.label).toBe('Hush')
  await ui.unmount()

  stored.phase = { shape: 'phase-1', value: 'error' }
  stored.error = { shape: 'error-1', value: { message: 'Microphone not found.' } }
  const ui2 = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui2.find({ type: 'Text', text: /Microphone not found/ })).toBeDefined()
  expect((await ui2.find({ key: 'retry' }))?.props.label).toBe('Retry')
  expect(await ui2.find({ type: 'Text', text: /F A U L T/ })).toBeDefined()
  await ui2.unmount()
})

test('tool calls in the main loop show in SYSTEMS', async ($, on) => {
  on('tool.call', () => ({ result: {} }))
  await $.tool.call({ tool: 'Bash', command: 'ls', description: 'List files' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Bash/ })).toBeDefined()
  await ui.unmount()
})

test('as a widget the HUD is a glance: reactor, status and Talk', async ($, on) => {
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, placement: 'widget', anchoredEdges: ['bottom', 'right'] } })
    expect((await ui.find({ key: 'talk' }))?.props.label).toBe('Talk')
    expect(await ui.find({ type: 'Text', text: /S T A N D I N G/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /C O M M S/ })).toBeUndefined()
    await ui.unmount()
  }
})
