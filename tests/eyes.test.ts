import { describe, expect, test } from 'claude-code/testing'

import { LOOK_SPEC, lookArgv, lookResultText, parseLookOutput, parseTarget } from '../hooks/eyes'
import { personaText } from '../hooks/persona'

const ran = (stdout = '', exitCode = 0, stderr = '') => ({
  value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false },
})

describe('capture commands', () => {
  test('camera and screen go through eyes/look.py with system python', async () => {
    expect(lookArgv('/m', 'camera', '/h/e/c.jpg')).toEqual(['/usr/bin/python3', '-I', '/m/eyes/look.py', 'camera', '/h/e/c.jpg', '/dev/video0'])
    expect(lookArgv('/m', 'screen', '/h/e/s.jpg')).toEqual(['/usr/bin/python3', '-I', '/m/eyes/look.py', 'screen', '/h/e/s.jpg'])
  })
  test('the tool is not deferred and takes camera or screen', async () => {
    expect(LOOK_SPEC.isDeferred).toBe(false)
    expect(LOOK_SPEC.inputSchema.properties.target.enum).toEqual(['camera', 'screen'])
    expect(parseTarget({ target: 'screen' })).toBe('screen')
    expect(parseTarget({ target: 'mic' })).toBeUndefined()
  })
})

describe('capture output', () => {
  test('OK, ERR and garbage', async () => {
    expect(parseLookOutput('OK /h/e/c.jpg brightness=111\n')).toEqual({ path: '/h/e/c.jpg', brightness: 111 })
    expect(parseLookOutput('ERR No camera at /dev/video9.')).toEqual({ error: 'No camera at /dev/video9.' })
    expect(parseLookOutput('', 'Traceback\nModuleNotFoundError: gi')).toEqual({ error: 'Capture failed: ModuleNotFoundError: gi' })
  })
  test('the model is told to Read the file, and warned about a black frame', async () => {
    expect(lookResultText('screen', { path: '/x.jpg', brightness: 5 })).toBe('Saved a screenshot to /x.jpg. Read that file to see it.')
    const dark = lookResultText('camera', { path: '/c.jpg', brightness: 4 })
    expect(dark.includes('Read that file')).toBe(true)
    expect(dark.includes('almost black')).toBe(true)
  })
  test('the persona mentions the look tool once it is offered', async () => {
    expect(personaText(['mcp__jarvis__look']).includes('look tool')).toBe(true)
  })
})

test('the look tool is registered at start and answers a call', async ($, on) => {
  const registered: string[] = []
  const runs: string[][] = []
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', () => ({ value: false }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('tool.register', (_, e) => {
    registered.push(e.name)
    return { value: { tool: `mcp__jarvis__${e.name}` } }
  })
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    if (e.argv[2]?.endsWith('/eyes/look.py')) return ran(`OK ${e.argv[4]} brightness=120\n`)
    return ran()
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/home/u', surface: 'desktop', isInteractive: true })
  expect(registered.includes('look')).toBe(true)

  const r = await $.tool.run({ tool: 'mcp__jarvis__look', tool_use_id: 'tu1', target: 'camera' } as never)
  const text = String((r as { result?: unknown }).result ?? '')
  expect(/Saved a camera still to \/home\/u\/\.jarvis\/eyes\/camera-\d+\.jpg\. Read that file/.test(text)).toBe(true)
  expect(runs.some(a => a[3] === 'camera' && a[5] === '/dev/video0')).toBe(true)
})
