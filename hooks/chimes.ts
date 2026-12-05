import type { EngineInterface } from 'claude-code'

export type Chime = 'boot' | 'listen' | 'error' | 'done'

/** The player command for one chime; pw-play, with aplay as the fallback. */
export function chimeArgv(root: string, chime: Chime): string[] {
  const file = `${root}/assets/${chime}.wav`
  return ['sh', '-c', 'pw-play "$0" 2>/dev/null || aplay -q "$0"', file]
}

/** Plays a short tone without waiting for it. */
export async function playChime($: EngineInterface, chime: Chime): Promise<void> {
  void $.process.run(chimeArgv($.plugin.root, chime), { timeoutMs: 5000 }).catch(() => undefined)
}

/** Turns at least this long that were not spoken end with the done chime. */
export const LONG_TURN_MS = 20_000

export function shouldChimeDone(durationMs: number, spoken: boolean, aborted: boolean): boolean {
  return !spoken && !aborted && durationMs >= LONG_TURN_MS
}
