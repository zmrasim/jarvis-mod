import { expect, test } from 'claude-code/testing'

test('the HUD opens when the desktop window attaches after the session started', async ($, on) => {
  const opened: string[] = []
  let attached = false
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

  await $.session.start({ cwd: '/home/u', surface: null, isInteractive: true })
  expect(opened).toEqual([])
  attached = true
  await $.session.attach({ surface: 'desktop', clientId: 'c1' })
  expect(opened).toEqual(['jarvis'])
})
