import { describe, expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { chimeArgv } from '../hooks/chimes'
import { killGroupArgv } from '../hooks/proc'
import { INSTALL_COMMAND, isSelfTrigger, parseWakeLine, splitLines, wakeArgv } from '../hooks/wake'

const ran = (stdout = '', exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

const PANE = {
  plugin: 'jarvis',
  component: 'Pane',
  requestId: 'jarvis',
  surface: 'desktop',
  props: { title: 'JARVIS', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

describe('wake-script line parsing', () => {
  test('each line kind', async () => {
    expect(parseWakeLine('READY')).toEqual({ kind: 'ready' })
    expect(parseWakeLine('WAKE\r')).toEqual({ kind: 'wake' })
    expect(parseWakeLine('UTTER /h/.jarvis/rec/wake-1.wav')).toEqual({ kind: 'utter', path: '/h/.jarvis/rec/wake-1.wav' })
    expect(parseWakeLine('NOSPEECH')).toEqual({ kind: 'nospeech' })
    expect(parseWakeLine('LOG score=0.98')).toEqual({ kind: 'log', text: 'score=0.98' })
    expect(parseWakeLine('UTTER ')).toBeUndefined()
    expect(parseWakeLine('   ')).toBeUndefined()
  })
  test('streamed pieces become whole lines', async () => {
    const a = splitLines('', 'REA')
    expect(a).toEqual({ lines: [], rest: 'REA' })
    const b = splitLines(a.rest, 'DY\nWAKE\nUTT')
    expect(b).toEqual({ lines: ['READY', 'WAKE'], rest: 'UTT' })
  })
})

describe('capture commands', () => {
  test('one mic stream of raw 16 kHz s16le into wake.py, in its own process group', async () => {
    const argv = wakeArgv({ pidFile: '/h/w.pid', python: '/h/py', script: '/m/wake/wake.py', threshold: 0.5, out: '/h/rec', mic: 'default' })
    expect(argv.slice(0, 2)).toEqual(['setsid', 'sh'])
    expect(argv.slice(4)).toEqual(['/h/w.pid', '/h/py', '/m/wake/wake.py', '0.5', '/h/rec', 'default'])
    expect(argv[3]?.includes('pw-record --rate 16000 --channels 1 --format s16 -')).toBe(true)
    expect(argv[3]?.includes('-f s16le -')).toBe(true)
    expect(argv[3]?.includes('--threshold "$3"')).toBe(true)
    const named = wakeArgv({ pidFile: 'p', python: 'py', script: 's', threshold: 0.6, out: 'o', mic: 'usb' })
    expect(named[3]?.includes('pw-record --target "$5"')).toBe(true)
  })
  test('chimes play from the mod folder', async () => {
    expect(chimeArgv('/m', 'listen')).toEqual(['sh', '-c', 'pw-play "$0" 2>/dev/null || aplay -q "$0"', '/m/assets/listen.wav'])
  })
})

test('hands-free without the venv shows the exact install command', async ($, on) => {
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', () => ({ value: false }))
  on('process.run', () => ran())
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'wake' })
  expect(await ui.find({ type: 'Text', text: new RegExp(INSTALL_COMMAND.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')) })).toBeDefined()
  expect((await ui.find({ key: 'wake' }))?.props.label).toBe('Hey Jarvis: OFF')
  await ui.unmount()
})

function mocks(on: Parameters<TestBody>[1], lines: string[]) {
  const runs: string[][] = []
  const sent: string[] = []
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', (_, e) => ({ value: e.path.endsWith('/bin/python') }))
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    if (e.argv[0] === 'secret-tool') return ran(e.argv.includes('api_key') ? 'sk_test\n' : 'voice1\n')
    if (e.argv[0] === 'curl') return ran('{"text":"What phone am I holding?"}\n200')
    return ran()
  })
  on('process.spawn', async function* (_, e) {
    if (e.argv[3]?.includes('wake.py') || e.argv[3]?.includes('"$2"')) {
      for (const l of lines) yield { stream: 'stdout' as const, text: l }
      await new Promise<void>(() => undefined) // keeps listening
    }
    return { value: { code: 0, signal: null } }
  })
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  return { runs, sent }
}

test('"Hey Jarvis, …" chimes, and the request goes through transcription as a voice prompt', async ($, on) => {
  const { runs, sent } = mocks(on, ['READY\nWA', 'KE\n', 'UTTER /home/u/.jarvis/rec/wake-1.wav\n'])
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'wake' })
  expect((await ui.find({ key: 'wake' }))?.props.label).toBe('Hey Jarvis: ON')
  expect(runs.some(a => a[3]?.endsWith('/assets/listen.wav'))).toBe(true)
  expect(runs.some(a => a[0] === 'curl' && a.some(x => x.includes('wake-1.wav')))).toBe(true)
  expect(sent).toEqual(['What phone am I holding?'])
  await ui.unmount()
})

describe('self-trigger and process control', () => {
  test("a wake during JARVIS's own name is ignored; any other wake barges in", async () => {
    expect(isSelfTrigger('speaking', 'I heard Hey Jarvis twice, sir.')).toBe(true)
    expect(isSelfTrigger('speaking', 'It is three o’clock, sir.')).toBe(false)
    expect(isSelfTrigger('idle', 'Hey Jarvis')).toBe(false)
  })
  test('the group kill is dash-safe (no "--")', async () => {
    const argv = killGroupArgv('/h/x.pid')
    expect(argv[2]?.includes('kill -TERM -"$p"')).toBe(true)
    expect(argv[2]?.includes(' -- ')).toBe(false)
  })
})
