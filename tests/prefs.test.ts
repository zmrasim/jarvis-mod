import { describe, expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { parsePrefs } from '../hooks/state'

const ran = () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

const PANE = {
  plugin: 'jarvis',
  component: 'Pane',
  requestId: 'jarvis',
  surface: 'desktop',
  props: { title: 'JARVIS', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

describe('stored switches', () => {
  test('anything odd reads as off', async () => {
    expect(parsePrefs({ handsFree: true, speakAll: false })).toEqual({ handsFree: true, speakAll: false })
    expect(parsePrefs(undefined)).toEqual({ handsFree: false, speakAll: false })
    expect(parsePrefs({ handsFree: 'yes' })).toEqual({ handsFree: false, speakAll: false })
  })
})

function mocks(on: Parameters<TestBody>[1], stored: Record<string, unknown>) {
  const spawned: string[][] = []
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', () => ({ value: true }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__jarvis__${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ran())
  on('process.spawn', async function* (_, e) {
    spawned.push([...e.argv])
    await new Promise<void>(() => undefined) // the listener keeps running
    return { value: { code: 0, signal: null } }
  })
  on('store.get', (_, e) => ({ value: stored[e.key] }))
  on('store.set', (_, e) => {
    stored[e.key] = e.value
    return { value: undefined }
  })
  return { spawned }
}

test('toggling saves the switches; a new session starts with them', async ($, on) => {
  const stored: Record<string, unknown> = {}
  const { spawned } = mocks(on, stored)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'wake' })
  await ui.press({ key: 'speak' })
  await ui.unmount()
  expect(stored.prefs).toEqual({ handsFree: true, speakAll: true })
  expect(spawned.some(a => a[3]?.includes('"$2"'))).toBe(true)
})

test('a session restores hands-free and starts the listener at boot', async ($, on) => {
  const stored: Record<string, unknown> = { prefs: { handsFree: true, speakAll: true } }
  const { spawned } = mocks(on, stored)
  await $.session.start({ cwd: '/home/u', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ key: 'wake' }))?.props.label).toBe('Hey Jarvis: ON')
  expect((await ui.find({ key: 'speak' }))?.props.label).toBe('Speak every reply: ON')
  expect(spawned.some(a => a[3]?.includes('wake.py') || a[3]?.includes('"$2"'))).toBe(true)
  await ui.unmount()
})
