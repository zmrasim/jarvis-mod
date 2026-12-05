import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { agentsLine, skillLine } from '../hooks/narration'

const ran = (stdout = '', exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

describe('narration lines', () => {
  test('agents', async () => {
    expect(agentsLine(1)).toBe('Dispatching an agent, sir.')
    expect(agentsLine(3)).toBe('Dispatching three agents in parallel, sir.')
    expect(agentsLine(20)).toBe('Dispatching 20 agents in parallel, sir.')
  })
  test('skills: last segment of the id, hyphens as spaces', async () => {
    expect(skillLine('anthropic-skills:deep-research')).toBe('Engaging deep research.')
    expect(skillLine('vercel:ai-sdk')).toBe('Engaging ai sdk.')
    expect(skillLine('apps/web:deploy')).toBe('Engaging deploy.')
    expect(skillLine('simplify')).toBe('Engaging simplify.')
  })
})

function mocks(on: Parameters<TestBody>[1]) {
  const spoken: string[] = []
  let release: () => void = () => undefined
  const stopped = new Promise<void>(r => (release = r))
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', () => ({ value: false }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 32044, mtimeMs: 0, isLink: false } }))
  on('process.run', (_, e) => {
    if (e.argv[0] === 'secret-tool') return ran(e.argv.includes('api_key') ? 'sk_test\n' : 'voice1\n')
    if (e.argv[0] === 'curl') return ran('{"text":"Research three phones for me"}\n200')
    if (e.argv[0] === 'sh' && e.argv[2]?.startsWith('kill -INT')) release()
    return ran()
  })
  on('process.spawn', async function* (_, e) {
    if (e.argv[0] === 'setsid') spoken.push(JSON.parse(e.env?.JARVIS_TTS_BODY ?? '{}').text)
    else await stopped // the recorder runs until Stop
    return { value: { code: 0, signal: null } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: 'launched' }))
  return { spoken }
}

const PANE = {
  plugin: 'jarvis',
  component: 'Pane',
  requestId: 'jarvis',
  surface: 'desktop',
  props: { title: 'JARVIS', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

/** Starts a voice turn the way the HUD does: Talk, Stop, transcript sent. */
async function voiceTurn($: Parameters<TestBody>[0]) {
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'talk' })
  await ui.press({ key: 'talk' })
  await ui.unmount()
}

test('parallel agent launches in a voice turn become one line; a skill is announced', async ($, on) => {
  const { spoken } = mocks(on)
  const clock = mock.clock(on)
  await voiceTurn($)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'a1', description: 'one', prompt: 'x', subagent_type: 'general-purpose' } as never)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'a2', description: 'two', prompt: 'x', subagent_type: 'general-purpose' } as never)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'a3', description: 'three', prompt: 'x', subagent_type: 'general-purpose' } as never)
  await clock.advance(600)
  expect(spoken).toEqual(['Dispatching three agents in parallel, sir.'])
  await $.tool.call({ tool: 'Skill', tool_use_id: 's1', skill: 'anthropic-skills:deep-research' } as never)
  expect(spoken[1]).toBe('Engaging deep research.')
})

test('a typed turn and subagent calls stay quiet', async ($, on) => {
  const { spoken } = mocks(on)
  const clock = mock.clock(on)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'a1', description: 'x', prompt: 'x', subagent_type: 'general-purpose' } as never)
  await $.tool.call({ tool: 'Skill', tool_use_id: 's1', skill: 'simplify' } as never)
  await clock.advance(1000)
  expect(spoken).toEqual([])
})
