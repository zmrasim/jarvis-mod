import { describe, expect, test } from 'claude-code/testing'

import { recordArgv, withPidFile } from '../hooks/ears'
import { envCandidates, parseEnv } from '../hooks/env'
import { parseStt, splitStatus, sttArgv } from '../hooks/stt'

const ran = (stdout = '', exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

describe('.env parsing', () => {
  test('reads keys, quotes, export and comments', async () => {
    const env = parseEnv(
      [
        '# comment',
        'ELEVENLABS_API_KEY=sk_abc123',
        'export ELEVENLABS_VOICE_ID="voice 1" # trailing',
        "SINGLE='x # y'",
        'BARE=value # note',
        'not a line',
        'EMPTY=',
      ].join('\n'),
    )
    expect(env.ELEVENLABS_API_KEY).toBe('sk_abc123')
    expect(env.ELEVENLABS_VOICE_ID).toBe('voice 1')
    expect(env.SINGLE).toBe('x # y')
    expect(env.BARE).toBe('value')
    expect(env.EMPTY).toBe('')
    expect(Object.keys(env).length).toBe(5)
  })

  test('looks in the session folder, then ~/.jarvis', async () => {
    expect(envCandidates('/p', '/h')).toEqual(['/p/.env.local', '/h/.jarvis/.env.local'])
    expect(envCandidates('/h/.jarvis', '/h').length).toBe(1)
    expect(envCandidates('/p', '/h', '~/.config/app/app.env')[2]).toBe('/h/.config/app/app.env')
  })
})

describe('speech-to-text parsing', () => {
  test('a transcript', async () => {
    expect(parseStt('{"language_code":"en","text":"  what phone\\n am I holding? "}')).toEqual({
      text: 'what phone am I holding?',
    })
  })
  test('errors in each shape ElevenLabs uses', async () => {
    expect(parseStt('{"detail":{"status":"invalid_api_key","message":"Invalid API key"}}', 401)).toEqual({
      error: 'Invalid API key',
    })
    expect(parseStt('{"detail":"Not found"}')).toEqual({ error: 'Not found' })
    expect(parseStt('{"detail":[{"msg":"field required"}]}')).toEqual({ error: 'field required' })
    expect('error' in parseStt('<html>502</html>', 502)).toBe(true)
  })
  test('multichannel transcripts join', async () => {
    expect(parseStt('{"transcripts":[{"text":"a"},{"text":"b"}]}')).toEqual({ text: 'a b' })
  })
  test('curl status trailer', async () => {
    expect(splitStatus('{"text":"hi"}\n200')).toEqual({ body: '{"text":"hi"}', status: 200 })
  })
  test('the key never appears on the command line', async () => {
    const argv = sttArgv('/tmp/a.wav')
    expect(argv.includes('@-')).toBe(true)
    expect(argv.includes('model_id=scribe_v2')).toBe(true)
    expect(argv.some(a => /xi-api-key/i.test(a))).toBe(false)
  })
})

describe('capture commands', () => {
  test('pw-record: 16 kHz mono s16, capped at 120 s, SIGINT on timeout', async () => {
    expect(recordArgv('pw-record', 'default', '/r/a.wav')).toEqual([
      'timeout', '-s', 'INT', '120', 'pw-record', '--rate', '16000', '--channels', '1', '--format', 's16', '/r/a.wav',
    ])
    expect(recordArgv('pw-record', 'usb-mic', '/r/a.wav').slice(4, 7)).toEqual(['pw-record', '--target', 'usb-mic'])
  })
  test('ffmpeg fallback on PulseAudio', async () => {
    const argv = recordArgv('ffmpeg', 'default', '/r/a.wav')
    expect(argv.join(' ')).toBe('ffmpeg -hide_banner -loglevel error -y -f pulse -i default -t 120 -ac 1 -ar 16000 -c:a pcm_s16le /r/a.wav')
  })
  test('the PID is written before exec', async () => {
    expect(withPidFile('/r/p', ['pw-record', 'x'])).toEqual(['sh', '-c', 'echo $$ > "$0"; exec "$@"', '/r/p', 'pw-record', 'x'])
  })
})

const PANE = {
  plugin: 'jarvis',
  component: 'Pane',
  requestId: 'jarvis',
  surface: 'desktop',
  props: {
    title: 'JARVIS',
    isFocused: true,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

test('Talk with no recorder shows the install command and Retry', async ($, on) => {
  on('env.get', () => ({ value: '/home/u' }))
  on('process.run', () => ran('', 1))
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'talk' })
  expect(await ui.find({ type: 'Text', text: /apt install/ })).toBeDefined()
  expect((await ui.find({ key: 'retry' }))?.props.label).toBe('Retry')
  expect(await ui.find({ type: 'Text', text: /F A U L T/ })).toBeDefined()
  await ui.unmount()
})

test('Talk records, Stop sends SIGINT, and the transcript goes out as a voice prompt', async ($, on) => {
  const argvs: string[][] = []
  const stdins: string[] = []
  const sent: string[] = []
  let release: () => void = () => undefined
  const stopped = new Promise<void>(r => (release = r))
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.exists', () => ({ value: false }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 32044, mtimeMs: 0, isLink: false } }))
  on('process.run', (_, e) => {
    argvs.push([...e.argv])
    stdins.push(e.init?.stdin ?? '')
    if (e.argv[0] === 'secret-tool') return ran(e.argv.includes('api_key') ? 'sk_test\n' : 'v1\n')
    if (e.argv[0] === 'curl') return ran('{"text":"What phone am I holding?"}\n200')
    if (e.argv[0] === 'sh' && e.argv[2]?.startsWith('kill -INT')) release()
    return ran()
  })
  const spawned: string[][] = []
  on('process.spawn', async function* (_, e) {
    spawned.push([...e.argv])
    if (e.argv[0] === 'setsid') return { value: { code: 0, signal: null } }
    await stopped
    return { value: { code: 130, signal: null } }
  })
  on('prompt.submit', (_, e) => {
    sent.push(e.text)
    return { text: e.text }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'talk' })
  expect((await ui.find({ key: 'talk' }))?.props.label).toBe('Stop')
  expect(await ui.find({ type: 'Text', text: /L I S T E N I N G/ })).toBeDefined()
  await ui.press({ key: 'talk' })
  // A press settles only once the work it left running has: the recorder's end, the upload, the submit.

  const curl = argvs.findIndex(a => a[0] === 'curl')
  expect(curl >= 0).toBe(true)
  expect(argvs[curl]?.join(' ').includes('sk_test')).toBe(false)
  expect(stdins[curl]).toBe('xi-api-key: sk_test\n')
  expect(sent).toEqual(['What phone am I holding?'])
  expect(await ui.find({ type: 'Text', text: /What phone am I holding/ })).toBeDefined()

  // The reply to that voice turn is spoken.
  await $.turn.complete({ answer: 'It is a Pixel 9, sir.\n\nDetails follow.', reason: 'answer', turnId: 'v1', durationMs: 1, isAborted: false })
  expect(spawned.filter(a => a[0] === 'setsid').length).toBe(1)
  await ui.unmount()
})
