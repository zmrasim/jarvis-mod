import type { EngineInterface } from 'claude-code'

import { playChime } from './chimes'
import { homeDir } from './env'
import { fail, getPhase, setComms, setPhase, setVoiceTurn } from './state'
import { takeVoiceAgent } from './narration'
import { transcribe } from './stt'

export const MAX_SECONDS = 120

export type Recorder = 'pw-record' | 'ffmpeg'

/**
 * The capture command for one 16 kHz mono WAV, at most MAX_SECONDS long.
 * Linux port: PipeWire's pw-record when present, else ffmpeg on PulseAudio.
 */
export function recordArgv(recorder: Recorder, mic: string, wav: string): string[] {
  if (recorder === 'pw-record') {
    const target = mic && mic !== 'default' ? ['--target', mic] : []
    return ['timeout', '-s', 'INT', String(MAX_SECONDS), 'pw-record', ...target, '--rate', '16000', '--channels', '1', '--format', 's16', wav]
  }
  return ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'pulse', '-i', mic || 'default', '-t', String(MAX_SECONDS), '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]
}

/**
 * Wraps a command so its PID lands in a file first: the mod cannot signal a
 * child itself, so Stop sends SIGINT to that PID with `kill`.
 */
export function withPidFile(pidFile: string, argv: readonly string[]): string[] {
  return ['sh', '-c', 'echo $$ > "$0"; exec "$@"', pidFile, ...argv]
}

export const INSTALL_HINT = 'sudo apt install pipewire-bin   (or: sudo apt install ffmpeg)'

let mic = 'default'
let autoSend = true
let voiceOverride = ''
let recorder: Recorder | undefined

export function configureEars(options: { mic?: unknown; autoSend?: unknown; voiceId?: unknown }): void {
  mic = typeof options.mic === 'string' && options.mic && options.mic !== ':0' ? options.mic : 'default'
  autoSend = options.autoSend !== false
  voiceOverride = typeof options.voiceId === 'string' ? options.voiceId : ''
}

export function micName(): string {
  return mic
}

export function voiceIdOverride(): string {
  return voiceOverride
}

async function findRecorder($: EngineInterface): Promise<Recorder | undefined> {
  if (recorder) return recorder
  for (const r of ['pw-record', 'ffmpeg'] as const) {
    const found = await $.process.run(['sh', '-c', `command -v ${r}`], { timeoutMs: 3000 })
    if (found.exitCode === 0) return (recorder = r)
  }
  return undefined
}

export async function recDir($: EngineInterface): Promise<string> {
  return `${await homeDir($)}/.jarvis/rec`
}

async function pidPath($: EngineInterface): Promise<string> {
  return `${await recDir($)}/recording.pid`
}

export async function startEars($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'listen', description: 'JARVIS: start or stop recording a voice prompt' })
}

/** Talk / Stop / `t` / /listen. */
export async function toggleTalk($: EngineInterface): Promise<void> {
  const p = await getPhase($)
  if (p === 'listening') return stopListening($)
  if (p === 'transcribing') return
  return startListening($)
}

export async function startListening($: EngineInterface): Promise<void> {
  const rec = await findRecorder($)
  if (!rec) return fail($, `No recorder found. Install one: ${INSTALL_HINT}`, 'talk')
  const dir = await recDir($)
  await $.process.run(['mkdir', '-p', dir])
  const wav = `${dir}/${Date.now()}.wav`
  const pidFile = await pidPath($)
  await setPhase($, 'listening', `up to ${MAX_SECONDS} s · press Stop when done`)
  await playChime($, 'listen')

  const stream = $.process.spawn({ argv: withPidFile(pidFile, recordArgv(rec, mic, wav)) })
  void (async () => {
    let errText = ''
    try {
      for await (const chunk of stream) if (chunk.stream === 'stderr') errText += chunk.text
    } catch (err) {
      errText ||= err instanceof Error ? err.message : String(err)
    }
    const ended = await stream.result.catch(() => ({ code: 1, signal: null }))
    await $.process.run(['rm', '-f', pidFile]).catch(() => undefined)
    if ((await getPhase($)) !== 'listening') return // cancelled elsewhere
    // pw-record and timeout both end with a non-zero code after SIGINT; the WAV is what counts.
    const size = await $.fs.stat(wav).then(st => st.size).catch(() => 0)
    if (size <= 44) {
      return fail($, `Recording failed${errText.trim() ? `: ${errText.trim().slice(0, 160)}` : ` (exit ${ended.code ?? ended.signal})`}`, 'talk')
    }
    await finishRecording($, wav)
  })().catch(() => undefined) // background work outlives a reload; it must never reject
}

export async function stopListening($: EngineInterface): Promise<void> {
  const pidFile = await pidPath($)
  const r = await $.process.run(['sh', '-c', 'kill -INT "$(cat "$0")"', pidFile]).catch(() => undefined)
  if (!r || r.exitCode !== 0) await setPhase($, 'idle')
}

/** Transcribes a finished WAV and hands the words on (shared with the wake word). */
export async function finishRecording($: EngineInterface, wav: string): Promise<void> {
  await setPhase($, 'transcribing')
  const result = await transcribe($, wav, voiceOverride)
  await $.process.run(['rm', '-f', wav]).catch(() => undefined)
  if ('error' in result) return fail($, result.error, 'talk')
  if (!result.text) return fail($, "I didn't catch anything, sir.", 'talk')
  await setComms($, { heard: result.text })
  if (autoSend) {
    // Marked here: the mod's own prompt.submit hook may not hear a prompt it submits.
    await setVoiceTurn($, true)
    await setPhase($, 'thinking')
    await $.prompt.submit({ text: result.text })
  } else {
    await setPhase($, 'idle')
    await $.prompt.fill({ text: result.text, mode: 'append' })
  }
}

/**
 * Any prompt the person types or another source sends is not a voice turn;
 * the transcript JARVIS submits keeps the mark finishRecording set.
 */
export async function onPromptSubmit($: EngineInterface, origin: { kind: string; name?: string }): Promise<void> {
  if (origin.kind === 'plugin' && origin.name === 'jarvis') return
  // Agents a voice turn launched report back by voice.
  await setVoiceTurn($, origin.kind === 'task-notification' && takeVoiceAgent())
}
