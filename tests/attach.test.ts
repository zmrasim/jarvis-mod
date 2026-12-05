import { expect, mock, test } from 'claude-code/testing'

test('the HUD opens when the desktop window attaches after the session started', async ($, on) => {
  const opened: string[] = []
  let attached = false
  const clock = mock.clock(on)
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', () => ({ value: false }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__jarvis__${e.name}` } }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  // No surface yet at start: the open is refused, as in a desktop session.
  on('ui.open', (_, e) => {
    if (!attached) return { deny: 'no-surface: no surface is attached' }
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('session.attach', (_, e) => ({ clientId: e.clientId }))
  on('session.surfaces', () => ({ value: attached ? ['desktop'] : [] }))

  await $.session.start({ cwd: '/home/u', surface: null, isInteractive: true })
  expect(opened).toEqual([])
  attached = true
  await $.session.attach({ surface: 'desktop', clientId: 'c1' })
  expect(opened).toEqual(['jarvis'])
})

test('the HUD opens at start once the window appears, without an attach event', async ($, on) => {
  const opened: string[] = []
  let surfaces: 'desktop'[] = []
  const clock = mock.clock(on)
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', () => ({ value: false }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__jarvis__${e.name}` } }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: surfaces }))
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  await $.session.start({ cwd: '/home/u', surface: null, isInteractive: true })
  expect(opened).toEqual([])
  surfaces = ['desktop']
  await clock.advance(1000)
  expect(opened).toEqual(['jarvis'])
})
