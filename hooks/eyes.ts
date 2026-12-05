import type { EngineInterface } from 'claude-code'

import { homeDir } from './env'
import { jlog } from './log'

export type LookTarget = 'camera' | 'screen'
export const LOOK_TOOL = 'look'
export const DARK_BELOW = 20

export const LOOK_SPEC = {
  name: LOOK_TOOL,
  description:
    "JARVIS's eyes. Takes one still from the user's camera (target \"camera\": to see the user or what they are holding) " +
    'or a screenshot (target "screen": to see what is on their display), and returns the path of a JPEG. ' +
    'Read that path with the Read tool to see the image before answering.',
  inputSchema: {
    type: 'object',
    properties: {
      target: { type: 'string', enum: ['camera', 'screen'], description: 'camera or screen' },
    },
    required: ['target'],
    additionalProperties: false,
  },
  isDeferred: false,
} as const

export function parseTarget(input: Record<string, unknown>): LookTarget | undefined {
  return input.target === 'camera' || input.target === 'screen' ? input.target : undefined
}

/**
 * The capture command. Linux port: the camera has no per-app permission to
 * ask for, so instead of the macOS helper app this is GStreamer on V4L2
 * (about a second of frames skipped while exposure settles) and the desktop's
 * screenshot portal for the screen, both inside eyes/look.py.
 */
export function lookArgv(root: string, target: LookTarget, out: string, device = '/dev/video0'): string[] {
  const argv = ['/usr/bin/python3', '-I', `${root}/eyes/look.py`, target, out]
  return target === 'camera' ? [...argv, device] : argv
}

export type LookOutcome = { path: string; brightness: number } | { error: string }

/** Reads look.py's one line of output. */
export function parseLookOutput(stdout: string, stderr = ''): LookOutcome {
  const line = stdout.trim().split('\n').pop() ?? ''
  const ok = /^OK (.+?) brightness=(\d+)$/.exec(line)
  if (ok) return { path: ok[1] as string, brightness: Number(ok[2]) }
  if (line.startsWith('ERR ')) return { error: line.slice(4) }
  const why = stderr.trim().split('\n').pop() || line || 'no output'
  return { error: `Capture failed: ${why}` }
}

/** What the model reads back. */
export function lookResultText(target: LookTarget, outcome: LookOutcome): string {
  if ('error' in outcome) return outcome.error
  const lines = [`Saved a ${target === 'camera' ? 'camera still' : 'screenshot'} to ${outcome.path}. Read that file to see it.`]
  if (target === 'camera' && outcome.brightness < DARK_BELOW) {
    lines.push(
      `The frame is almost black (brightness ${outcome.brightness}/255): the camera may be covered or the room dark. Say so rather than guessing.`,
    )
  }
  return lines.join('\n')
}

export async function startEyes($: EngineInterface): Promise<void> {
  await $.tool.register(LOOK_SPEC)
}

export async function look($: EngineInterface, target: LookTarget): Promise<{ text: string; isError: boolean }> {
  const dir = `${await homeDir($)}/.jarvis/eyes`
  // Keep the last hour of captures; older ones go.
  await $.process
    .run(['sh', '-c', 'mkdir -p "$0" && find "$0" -name "*.jpg*" -mmin +60 -delete', dir])
    .catch(() => undefined)
  const out = `${dir}/${target}-${Date.now()}.jpg`
  try {
    const r = await $.process.run(lookArgv($.plugin.root, target, out), { timeoutMs: 45_000 })
    const outcome = parseLookOutput(r.stdout, r.stderr)
    await jlog($, `look ${target}: ${'error' in outcome ? outcome.error : `ok brightness=${outcome.brightness}`}`)
    return { text: lookResultText(target, outcome), isError: 'error' in outcome }
  } catch (err) {
    return { text: `Capture failed: ${err instanceof Error ? err.message : String(err)}`, isError: true }
  }
}
