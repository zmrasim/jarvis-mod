import type { EngineInterface } from 'claude-code'

import { homeDir } from './env'

/** Appends one line to ~/.jarvis/jarvis.log (no secrets ever go here). */
export async function jlog($: EngineInterface, line: string): Promise<void> {
  const file = `${await homeDir($)}/.jarvis/jarvis.log`
  const stamp = new Date().toISOString().slice(11, 19)
  await $.process
    .run(['sh', '-c', 'mkdir -p "${0%/*}" && printf "%s\\n" "$1" >> "$0"', file, `${stamp} ${line}`])
    .catch(() => undefined)
}
