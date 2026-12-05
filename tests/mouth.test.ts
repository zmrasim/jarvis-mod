import { describe, expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { firstSentences, speakArgv, spokenLine, stripMarkdown, ttsBody, ttsUrl } from '../hooks/mouth'

const ran = (stdout = '', exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

describe('spoken-line extraction', () => {
  test('the opening paragraph, word for word', async () => {
    const reply = "It's an iPhone 15 Pro, sir. Natural titanium, by the look of it.\n\n## Details\n- Triple camera\n- `USB-C`"
    expect(spokenLine(reply)).toBe("It's an iPhone 15 Pro, sir. Natural titanium, by the look of it.")
  })

  test('at most two sentences', async () => {
    expect(spokenLine('One. Two! Three? Four.')).toBe('One. Two!')
    expect(firstSentences('No ending punctuation here')).toBe('No ending punctuation here')
  })

  test('markdown is stripped', async () => {
    expect(stripMarkdown('**Done**, sir: see [the PR](https://x.y/1) and `src/a.ts`.')).toBe(
      'Done, sir: see the PR and src/a.ts.',
    )
    expect(stripMarkdown('_quietly_ capable with [[Note|a note]]')).toBe('quietly capable with a note')
    expect(stripMarkdown('```ts\nconst a = 1\n```')).toBe('')
  })

  test('a reply that opens with a heading or code skips to the first prose', async () => {
    expect(spokenLine('```\nls\n```\n\nAll files listed, sir.')).toBe('All files listed, sir.')
    expect(spokenLine('# Title\n\nThe build passed.')).toBe('The build passed.')
    expect(spokenLine('')).toBe('')
  })
})

describe('streaming speech command', () => {
  test('streams PCM from the stream endpoint into the player, key on stdin', async () => {
    const argv = speakArgv('/h/.jarvis/speech.pid', 'voice123')
    expect(argv[0]).toBe('setsid')
    expect(argv[5]).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice123/stream?output_format=pcm_24000')
    const script = argv[3] ?? ''
    expect(script.includes('-H @-')).toBe(true)
    expect(script.includes('| { pw-play --rate 24000 --channels 1 --format s16 -')).toBe(true)
    expect(script.includes('JARVIS_TTS_BODY')).toBe(true)
    expect(JSON.parse(ttsBody('Hello'))).toEqual({ text: 'Hello', model_id: 'eleven_flash_v2_5' })
    expect(ttsUrl('a/b')).toBe('https://api.elevenlabs.io/v1/text-to-speech/a%2Fb/stream?output_format=pcm_24000')
  })
})

function engineMocks(on: Parameters<TestBody>[1]) {
  const spawned: { argv: string[]; input?: string; env?: Record<string, string> }[] = []
  const killed: string[] = []
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', () => ({ value: false }))
  on('process.run', (_, e) => {
    if (e.argv[0] === 'secret-tool') return ran(e.argv.includes('api_key') ? 'sk_test\n' : 'voice1\n')
    if (e.argv[0] === 'sh' && e.argv[2]?.includes('kill -TERM -"$p"')) killed.push(e.argv[3] ?? '')
    return ran()
  })
  on('process.spawn', async function* (_, e) {
    spawned.push({ argv: [...e.argv], input: e.input, env: e.env })
    return { value: { code: 0, signal: null } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  return { spawned, killed }
}

const REPLY = 'All systems nominal, sir. Nothing needs you.\n\n- detail one\n- detail two'

test('a typed turn is not spoken; COMMS still shows the line', async ($, on) => {
  const { spawned } = engineMocks(on)
  await $.prompt.submit({ text: 'status?', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: REPLY, reason: 'answer', turnId: 't1', durationMs: 900, isAborted: false })
  expect(spawned.length).toBe(0)
  const ui = await $.ui.mount({
    plugin: 'jarvis',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'jarvis',
    props: { title: 'JARVIS', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  })
  expect(await ui.find({ type: 'Text', text: /All systems nominal, sir\. Nothing needs you\./ })).toBeDefined()
  await ui.unmount()
})

test('"Speak every reply" speaks the opening line, key on stdin and never in argv', async ($, on) => {
  const { spawned } = engineMocks(on)
  const ui = await $.ui.mount({
    plugin: 'jarvis',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'jarvis',
    props: { title: 'JARVIS', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  })
  await ui.press({ key: 'speak' })
  await $.turn.complete({ answer: REPLY, reason: 'answer', turnId: 't2', durationMs: 900, isAborted: false })
  expect(spawned.length).toBe(1)
  const call = spawned[0]
  expect(call?.input).toBe('xi-api-key: sk_test\n')
  expect(call?.argv.join(' ').includes('sk_test')).toBe(false)
  expect(JSON.parse(call?.env?.JARVIS_TTS_BODY ?? '{}').text).toBe('All systems nominal, sir. Nothing needs you.')
  expect(call?.argv.some(a => a.includes('/voice1/stream'))).toBe(true)
  await ui.unmount()
})

test('a new prompt cuts speech off', async ($, on) => {
  const { killed } = engineMocks(on)
  await $.prompt.submit({ text: 'next thing', wait: false, origin: { kind: 'composer' } })
  expect(killed).toEqual(['/home/u/.jarvis/speech.pid'])
})
