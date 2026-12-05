/**
 * Stops the process group whose id is in `pidFile`, then removes the file.
 * Written for dash (/bin/sh on Ubuntu), whose kill rejects `--`.
 */
export function killGroupArgv(pidFile: string): string[] {
  return ['sh', '-c', 'p=$(cat "$0" 2>/dev/null); [ -n "$p" ] && kill -TERM -"$p" 2>/dev/null; rm -f "$0"', pidFile]
}
