import type { EngineInterface } from 'claude-code'

import { playChime } from './chimes'
import { finishRecording, micName } from './ears'
import { homeDir } from './env'
import { jlog } from './log'
import { currentLine, hush } from './mouth'
import { killGroupArgv } from './proc'
import { fail, getHandsFree, getPhase, savePrefs, setHandsFree, setPhase } from './state'

export type WakeEvent =
  | { kind: 'ready' }
  | { kind: 'wake' }
  | { kind: 'utter'; path: string }
  | { kind: 'nospeech' }
  | { kind: 'log'; text: string }

/** One line of wake.py's output. */
export function parseWakeLine(line: string): WakeEvent | undefined {
  const t = line.trim()
  if (t === 'READY') return { kind: 'ready' }
  if (t === 'WAKE') return { kind: 'wake' }
  if (t === 'NOSPEECH') return { kind: 'nospeech' }
  if (t === 'UTTER') return undefined
  if (t.startsWith('UTTER ')) {
    const path = t.slice(6).trim()
    return path ? { kind: 'utter', path } : undefined
  }
  if (t.startsWith('LOG ')) return { kind: 'log', text: t.slice(4) }
  return t ? { kind: 'log', text: t } : undefined
}

/** Splits streamed text into whole lines, keeping the unfinished tail. */
export function splitLines(pending: string, chunk: string): { lines: string[]; rest: string } {
  const all = (pending + chunk).split('\n')
  const rest = all.pop() ?? ''
  return { lines: all, rest }
}

export const venvPython = (home: string) => `${home}/.jarvis/venv/bin/python`
export const INSTALL_COMMAND =
  'uv venv ~/.jarvis/venv --python 3.12 && uv pip install --python ~/.jarvis/venv/bin/python openwakeword'

/**
 * One mic stream (pw-record, else ffmpeg on PulseAudio) of raw 16 kHz s16le
 * piped into wake.py. setsid puts the pipeline in its own process group, whose
 * id is written to the pid file so it can be stopped as one.
 */
export function wakeArgv(o: { pidFile: string; python: string; script: string; threshold: number; out: string; mic: string }): string[] {
  const target = o.mic && o.mic !== 'default' ? ` --target "$5"` : ''
  const script = [
    'echo $$ > "$0"',
    `if command -v pw-record >/dev/null 2>&1; then pw-record${target} --rate 16000 --channels 1 --format s16 - 2>/dev/null; ` +
      `else ffmpeg -hide_banner -loglevel error -f pulse -i "$5" -ac 1 -ar 16000 -f s16le -; fi | "$1" -u "$2" --threshold "$3" --out "$4"`,
  ].join('; ')
  return ['setsid', 'sh', '-c', script, o.pidFile, o.python, o.script, String(o.threshold), o.out, o.mic || 'default']
}

let threshold = 0.5
let generation = 0
let ignoreRequest = false

/** A wake heard while JARVIS itself is saying its name is its own echo. */
export function isSelfTrigger(phase: string, speaking: string): boolean {
  return phase === 'speaking' && /jarvis/i.test(speaking)
}

export function configureWake(options: { wakeThreshold?: unknown }): void {
  const t = Number(options.wakeThreshold)
  threshold = Number.isFinite(t) && t > 0 && t < 1 ? t : 0.5
}

async function pidFile($: EngineInterface): Promise<string> {
  return `${await homeDir($)}/.jarvis/wake.pid`
}

export async function startWake($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'handsfree', description: 'JARVIS: toggle hands-free "Hey Jarvis"' })
  // A reload loses the old stream: stop whatever it left running, then start
  // again if hands-free was on.
  await stopListener($)
  if (await getHandsFree($)) await startListener($)
}

/** The person's own toggle: what it ends up as is remembered for next time. */
export async function toggleHandsFree($: EngineInterface): Promise<void> {
  if (await getHandsFree($)) {
    await setHandsFree($, false)
    await stopListener($)
  } else {
    await startListener($)
  }
  await savePrefs($)
}

async function stopListener($: EngineInterface): Promise<void> {
  generation++
  const file = await pidFile($)
  await $.process.run(killGroupArgv(file)).catch(() => undefined)
}

export async function startListener($: EngineInterface): Promise<void> {
  const home = await homeDir($)
  const python = venvPython(home)
  if (!(await $.fs.exists(python))) {
    await setHandsFree($, false)
    return fail($, `Hands-free needs openWakeWord. Install it with: ${INSTALL_COMMAND}`, 'wake')
  }
  await stopListener($)
  const gen = generation
  const out = `${home}/.jarvis/rec`
  await $.process.run(['mkdir', '-p', out]).catch(() => undefined)
  await setHandsFree($, true)
  const argv = wakeArgv({
    pidFile: await pidFile($),
    python,
    script: `${$.plugin.root}/wake/wake.py`,
    threshold,
    out,
    mic: micName(),
  })
  const stream = $.process.spawn({ argv })
  await jlog($, 'wake: listener started')
  void (async () => {
    let pending = ''
    let errText = ''
    try {
      for await (const chunk of stream) {
        if (gen !== generation) continue
        if (chunk.stream === 'stderr') {
          errText = (errText + chunk.text).slice(-2000)
          continue
        }
        const split = splitLines(pending, chunk.text)
        pending = split.rest
        for (const line of split.lines) {
          const ev = parseWakeLine(line)
          if (ev) await onWakeEvent($, ev)
        }
      }
    } catch {
      // stopped from outside
    }
    if (gen !== generation) return
    // It died on its own while hands-free was on.
    await setHandsFree($, false)
    const reason = errText.split('\n').filter(l => l.trim() && !/warn/i.test(l)).slice(-1)[0] ?? 'it exited'
    await jlog($, `wake: listener stopped: ${reason}`)
    await fail($, `The wake word listener stopped: ${reason.slice(0, 200)}`, 'wake')
  })().catch(() => undefined) // background work outlives a reload; it must never reject
}

export async function onWakeEvent($: EngineInterface, ev: WakeEvent): Promise<void> {
  const phase = await getPhase($)
  switch (ev.kind) {
    case 'ready':
      await jlog($, 'wake: READY')
      return
    case 'log':
      await jlog($, `wake: ${ev.text}`)
      return
    case 'wake':
      if (phase === 'listening' || phase === 'transcribing') return // Talk is already recording
      if (isSelfTrigger(phase, currentLine())) {
        ignoreRequest = true
        await jlog($, 'wake: ignored, JARVIS was saying its own name')
        return
      }
      await playChime($, 'listen')
      await hush($)
      await setPhase($, 'listening', 'hands-free · go ahead, sir')
      return
    case 'nospeech':
      ignoreRequest = false
      if (phase === 'listening') await setPhase($, 'idle')
      return
    case 'utter':
      if (ignoreRequest) {
        ignoreRequest = false
        await $.process.run(['rm', '-f', ev.path]).catch(() => undefined)
        return
      }
      await finishRecording($, ev.path)
      return
  }
}
