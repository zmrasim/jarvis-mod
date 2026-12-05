import type { EngineInterface } from 'claude-code'

import { homeDir, loadCredentials } from './env'
import { jlog } from './log'
import { killGroupArgv } from './proc'
import { getPhase, getSpeakAll, getVoiceTurn, setComms, setPhase, setVoiceTurn } from './state'

export const TTS_MODEL = 'eleven_flash_v2_5'
export const PCM_RATE = 24000
export const MAX_SENTENCES = 2

/** Strips markdown down to the words a person would say. */
export function stripMarkdown(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a: string, b?: string) => b ?? a)
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, '$1$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Up to `max` sentences, kept word for word. */
export function firstSentences(text: string, max = MAX_SENTENCES): string {
  const parts = text.match(/[^.!?]+(?:[.!?]+["')\]]*|$)\s*/g) ?? [text]
  return parts.slice(0, max).join('').trim()
}

const isProse = (para: string) => {
  const t = para.trim()
  return t !== '' && !/^(```|\||\s*[-*+]\s|\s*\d+[.)]\s|#{1,6}\s|<)/.test(t)
}

/**
 * The line JARVIS says: the reply's opening paragraph (the persona makes it
 * plain spoken sentences), markdown stripped, at most two sentences.
 */
export function spokenLine(reply: string): string {
  const paras = reply.replace(/\r\n/g, '\n').split(/\n\s*\n/)
  const first = paras.find(isProse) ?? ''
  return firstSentences(stripMarkdown(first))
}

export function ttsUrl(voiceId: string): string {
  return `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=pcm_${PCM_RATE}`
}

export function ttsBody(text: string): string {
  return JSON.stringify({ text, model_id: TTS_MODEL })
}

/**
 * curl streams raw PCM straight into the player, so sound starts with the
 * first bytes. The key comes in on stdin (`-H @-`), the body through an env
 * variable. `setsid` gives the pipeline its own process group, whose id lands
 * in the pid file so Hush can end curl and the player together.
 */
export function speakArgv(pidFile: string, voiceId: string): string[] {
  const play = `pw-play --rate ${PCM_RATE} --channels 1 --format s16 - 2>/dev/null || aplay -q -t raw -f S16_LE -r ${PCM_RATE} -c 1`
  const script = [
    'echo $$ > "$0"',
    `curl -sS --fail-with-body -N -X POST "$1" -H @- -H 'Content-Type: application/json' -H 'Accept: audio/pcm' --data-binary "$JARVIS_TTS_BODY" | { ${play}; }`,
  ].join('; ')
  return ['setsid', 'sh', '-c', script, pidFile, ttsUrl(voiceId)]
}

export type Priority = 'reply' | 'alert'

let voiceOverride = ''
let current: { id: number; priority: Priority; done: Promise<void>; line: string } | undefined
let counter = 0

export function configureMouth(options: { voiceId?: unknown }): void {
  voiceOverride = typeof options.voiceId === 'string' ? options.voiceId : ''
}

async function pidFile($: EngineInterface): Promise<string> {
  return `${await homeDir($)}/.jarvis/speech.pid`
}

/** What JARVIS is saying right now, if anything. */
export function currentLine(): string {
  return current?.line ?? ''
}

/** Cuts speech off: Talk, Hush, a new prompt, or an alert. */
export async function hush($: EngineInterface): Promise<void> {
  const file = await pidFile($)
  current = undefined
  await $.process.run(killGroupArgv(file)).catch(() => undefined)
  if ((await getPhase($)) === 'speaking') await setPhase($, 'idle')
}

/**
 * Speaks `text` and resolves once playback ends. An alert cuts a reply off;
 * a reply waits for an alert to finish instead of interrupting it.
 */
export async function speak($: EngineInterface, text: string, priority: Priority = 'reply'): Promise<void> {
  const started = await startSpeech($, text, priority)
  if (started) await started.done
}

/** Sets speech going and resolves once the player has started. */
export async function startSpeech(
  $: EngineInterface,
  text: string,
  priority: Priority,
): Promise<{ done: Promise<void> } | undefined> {
  const line = text.trim()
  if (!line) return undefined
  if (current) {
    if (current.priority === 'alert' && priority === 'reply') await current.done
    else await hush($)
  }
  const creds = await loadCredentials($, voiceOverride)
  if (typeof creds === 'string') {
    await jlog($, `speech: no credentials`)
    return void (await $.ui.toast(creds))
  }
  if (!creds.voiceId) return void (await $.ui.toast('No ElevenLabs voice set: add ELEVENLABS_VOICE_ID or the voiceId setting.'))

  const file = await pidFile($)
  await $.process.run(['mkdir', '-p', file.slice(0, file.lastIndexOf('/'))]).catch(() => undefined)
  const id = ++counter
  await setPhase($, 'speaking')
  const stream = $.process.spawn({
    argv: speakArgv(file, creds.voiceId),
    input: `xi-api-key: ${creds.apiKey}\n`,
    env: { JARVIS_TTS_BODY: ttsBody(line) },
  })
  await jlog($, `speech ${id}: started (${priority}, ${line.length} chars)`)
  const first = stream.next()
  const done: Promise<void> = (async () => {
    let err = ''
    try {
      for (let step = await first; !step.done; step = await stream.next()) {
        if (step.value.stream === 'stderr') err += step.value.text
      }
    } catch {
      // ended from outside
    }
    const ended = await stream.result.catch(() => undefined)
    await jlog($, `speech ${id}: ended code=${ended?.code ?? '?'} signal=${ended?.signal ?? '-'}${err.trim() ? ` stderr=${err.trim().slice(0, 200)}` : ''}`)
    if (current?.id !== id) return
    current = undefined
    if ((await getPhase($)) === 'speaking') await setPhase($, 'idle')
    if (err.trim()) await $.ui.toast(`Speech failed: ${err.trim().slice(0, 160)}`)
  })().catch(() => undefined) // background work outlives a reload; it must never reject
  current = { id, priority, done, line }
  return { done }
}

/**
 * Starts a reply-priority line without holding the caller: the player starts
 * before this returns and plays on after it. Waiting behind an alert happens
 * in the background.
 */
export async function say($: EngineInterface, line: string): Promise<void> {
  if (current?.priority === 'alert') void speak($, line, 'reply')
  else await startSpeech($, line, 'reply')
}

/** At the end of a main turn: speak voice turns, or every reply when asked. */
/** Returns whether the reply is being spoken. */
export async function onReply($: EngineInterface, reply: string): Promise<boolean> {
  const line = spokenLine(reply)
  if (line) await setComms($, { said: line })
  const voice = await getVoiceTurn($)
  const all = await getSpeakAll($)
  await setVoiceTurn($, false)
  await jlog($, `reply: voiceTurn=${voice} speakAll=${all} line=${line.length} chars`)
  if (!line || !(voice || all)) return false
  await say($, line)
  return true
}
