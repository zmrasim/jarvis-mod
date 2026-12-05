import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { BRAIN_SPEC, bestMatch, openArgv, orbUrl, parseServerUrl, serveArgv } from '../hooks/brain'
import type { GraphNode } from '../hooks/brain'

const ran = (stdout = '', exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

const NODES: GraphNode[] = [
  { id: 0, name: 'Home', kind: 'note', path: 'Home.md', links: 3 },
  { id: 1, name: 'Projects', kind: 'folder', path: 'Projects', links: 3 },
  { id: 2, name: 'Arc Reactor', kind: 'note', path: 'Projects/Jarvis/Arc Reactor.md', links: 3 },
  { id: 3, name: 'voice_pipeline', kind: 'note', path: 'Projects/Jarvis/voice_pipeline.md', links: 2 },
  { id: 4, name: 'Spring Planting', kind: 'note', path: 'Garden/Spring Planting.md', links: 1 },
]

describe('server URL parsing and opening', () => {
  test('the ready line', async () => {
    expect(parseServerUrl('URL http://127.0.0.1:38471/')).toBe('http://127.0.0.1:38471/')
    expect(parseServerUrl('URL http://127.0.0.1:38471/\r')).toBe('http://127.0.0.1:38471/')
    expect(parseServerUrl('URL http://0.0.0.0:80/')).toBeUndefined()
    expect(parseServerUrl('ERR vault not found: /x')).toBeUndefined()
  })
  test('find goes in the address hash; Chrome app window, xdg-open fallback', async () => {
    expect(orbUrl('http://127.0.0.1:1/', 'arc reactor')).toBe('http://127.0.0.1:1/#find=arc%20reactor')
    expect(orbUrl('http://127.0.0.1:1/', '  ')).toBe('http://127.0.0.1:1/')
    const argv = openArgv('http://127.0.0.1:1/')
    expect(argv[2]?.includes('google-chrome --app="$0" --window-size=1500,950')).toBe(true)
    expect(argv[2]?.includes('xdg-open "$0"')).toBe(true)
    expect(serveArgv('/m', '/v', '/p').slice(4)).toEqual(['/p', '/m/brain/serve.py', '/v'])
    expect(BRAIN_SPEC.isDeferred).toBe(false)
  })
  test('search treats hyphens, underscores and spaces alike', async () => {
    expect(bestMatch(NODES, 'arc-reactor')?.id).toBe(2)
    expect(bestMatch(NODES, 'voice pipeline')?.id).toBe(3)
    expect(bestMatch(NODES, 'jarvis voice')?.id).toBe(3)
    expect(bestMatch(NODES, 'projects')?.id).toBe(1)
    expect(bestMatch(NODES, 'quantum')).toBeUndefined()
  })
})

function mocks(on: Parameters<TestBody>[1]) {
  const opened: string[] = []
  const served: string[][] = []
  mock.clock(on) // the 10 s start-up timeout waits on the mocked clock
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', () => ({ value: true }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__jarvis__${e.name}` } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('state.get', () => ({ value: { value: undefined, version: 0 } }))
  on('process.run', (_, e) => {
    if (e.argv[0] === 'sh' && e.argv[2]?.includes('google-chrome')) opened.push(e.argv[3] ?? '')
    return ran()
  })
  on('process.spawn', async function* (_, e) {
    if (e.argv[4] === '/home/u/.jarvis/brain.pid') {
      served.push([...e.argv])
      yield { stream: 'stdout' as const, text: 'URL http://127.0.0.1:40001/\n' }
      await new Promise<void>(() => undefined) // the server keeps running
    }
    return { value: { code: 0, signal: null } }
  })
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ nodes: NODES }) } }))
  return { opened, served }
}

test('the brain tool starts the server and flies to the best match', { options: { vaultPath: '~/Vault' } }, async ($, on) => {
  const { opened, served } = mocks(on)
  await $.session.start({ cwd: '/home/u', surface: 'desktop', isInteractive: true })
  const r = await $.tool.run({ tool: 'mcp__jarvis__brain', tool_use_id: 't1', find: 'arc-reactor' } as never)
  expect(String((r as { result?: unknown }).result)).toBe('Opened the Second Brain on the note "Arc Reactor" (Projects/Jarvis/Arc Reactor.md).')
  expect(served[0]?.[5]?.endsWith('/brain/serve.py')).toBe(true)
  expect(served[0]?.[6]).toBe('/home/u/Vault')
  expect(opened).toEqual(['http://127.0.0.1:40001/#find=arc-reactor'])
})

test('with no vault set the tool says how to set one', async ($, on) => {
  mocks(on)
  await $.session.start({ cwd: '/home/u', surface: 'desktop', isInteractive: true })
  const r = await $.tool.run({ tool: 'mcp__jarvis__brain', tool_use_id: 't2' } as never)
  expect(String((r as { result?: unknown }).result).includes('vaultPath')).toBe(true)
})
