import { describe, expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { LONG_TURN_MS, shouldChimeDone } from '../hooks/chimes'

const ran = (stdout = '', exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

describe('done chime rule', () => {
  test('only long turns that were not spoken or stopped', async () => {
    expect(shouldChimeDone(LONG_TURN_MS, false, false)).toBe(true)
    expect(shouldChimeDone(LONG_TURN_MS - 1, false, false)).toBe(false)
    expect(shouldChimeDone(60_000, true, false)).toBe(false)
    expect(shouldChimeDone(60_000, false, true)).toBe(false)
  })
})

function mocks(on: Parameters<TestBody>[1], recorderExists = true) {
  const chimes: string[] = []
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', () => ({ value: false }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__jarvis__${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('process.run', (_, e) => {
    const wav = e.argv.find(a => a.endsWith('.wav') && a.includes('/assets/'))
    if (wav) chimes.push(wav.slice(wav.lastIndexOf('/') + 1, -4))
    if (e.argv[0] === 'sh' && e.argv[2] === 'command -v pw-record') return ran('', recorderExists ? 0 : 1)
    if (e.argv[0] === 'sh' && e.argv[2] === 'command -v ffmpeg') return ran('', 1)
    return ran()
  })
  on('process.spawn', async function* () {
    await new Promise<void>(() => undefined) // the recorder keeps running
    return { value: { code: 0, signal: null } }
  })
  return { chimes }
}

const start = { cwd: '/home/u', surface: 'desktop', isInteractive: true } as const
const turn = (durationMs: number) => ({ answer: 'Done, sir.', reason: 'answer' as const, turnId: 't', durationMs, isAborted: false })

test('boot chimes once per session, not again on a reload', async ($, on) => {
  const { chimes } = mocks(on)
  await $.session.start(start)
  await $.session.start(start) // what a reload runs
  expect(chimes.filter(c => c === 'boot').length).toBe(1)
})

test('a long typed turn ends with done; a short one is silent', async ($, on) => {
  const { chimes } = mocks(on)
  await $.turn.complete(turn(3_000))
  expect(chimes.includes('done')).toBe(false)
  await $.turn.complete(turn(45_000))
  expect(chimes.includes('done')).toBe(true)
})

test('Talk chimes listen', async ($, on) => {
  const ok = mocks(on)
  const PANE = {
    plugin: 'jarvis',
    component: 'Pane',
    requestId: 'jarvis',
    surface: 'desktop',
    props: { title: 'JARVIS', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  } as const
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'talk' })
  expect(ok.chimes.includes('listen')).toBe(true)
  await ui.unmount()
})

test('an error chimes error', async ($, on) => {
  const { chimes } = mocks(on, false)
  const PANE = {
    plugin: 'jarvis',
    component: 'Pane',
    requestId: 'jarvis',
    surface: 'desktop',
    props: { title: 'JARVIS', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  } as const
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'talk' }) // no recorder installed
  expect(chimes).toEqual(['error'])
  await ui.unmount()
})
