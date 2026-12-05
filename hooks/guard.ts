import type { EngineInterface } from 'claude-code'

import { jlog } from './log'
import { startSpeech } from './mouth'

export type GuardHit = { rule: string; reason: string; say: string }

const unquote = (t: string) => t.replace(/^(['"])(.*)\1$/, '$2')

/** Splits a command line into simple commands at ; && || | and newlines. */
export function segments(cmd: string): string[][] {
  return cmd
    .split(/\|\||&&|[;|\n]/)
    .map(s => s.trim().split(/\s+/).filter(Boolean).map(unquote))
    .filter(s => s.length > 0)
}

/** Drops leading env assignments and wrappers so the real command is first. */
function program(tokens: string[]): string[] {
  let i = 0
  while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i] as string)) i++
  while (i < tokens.length && ['sudo', 'doas', 'command', 'exec', 'nohup', 'time'].includes(tokens[i] as string)) {
    i++
    while (i < tokens.length && (tokens[i] as string).startsWith('-')) i++
  }
  return tokens.slice(i)
}

const BROAD = /^(\/|\/\*|~|~\/|~\/\*|\$\{?HOME\}?\/?\*?|\.|\.\/|\.\/\*|\.\.|\.\.\/|\*|\/[A-Za-z0-9_.-]+\/?|\/[A-Za-z0-9_.-]+\/\*)$/

function shortFlags(tokens: string[]): string {
  return tokens.filter(t => /^-[A-Za-z]+$/.test(t)).map(t => t.slice(1)).join('')
}

function checkRm(t: string[]): GuardHit | undefined {
  if (t[0] !== 'rm') return undefined
  const flags = shortFlags(t)
  const recursive = /[rR]/.test(flags) || t.includes('--recursive')
  const force = flags.includes('f') || t.includes('--force')
  if (!recursive || !force) return undefined
  const target = t.slice(1).find(a => !a.startsWith('-') && BROAD.test(a))
  if (!target) return undefined
  const where =
    target === '/' || target === '/*'
      ? 'the entire file system'
      : /^(~|\$\{?HOME)/.test(target)
        ? 'your whole home folder'
        : /^\.\.?\/?\*?$/.test(target) || target === '*'
          ? 'everything in this folder'
          : `the whole ${target.replace(/\/\*?$/, '')} folder`
  return {
    rule: 'rm -rf on a broad path',
    reason: `rm -rf ${target} would delete ${where}`,
    say: `Careful, sir. That command would permanently delete ${where}.`,
  }
}

function checkGit(t: string[]): GuardHit | undefined {
  if (t[0] !== 'git') return undefined
  // Skip global options; -C and -c take a value.
  let i = 1
  while (i < t.length && (t[i] as string).startsWith('-')) i += ['-C', '-c', '--git-dir', '--work-tree'].includes(t[i] as string) ? 2 : 1
  const sub = t[i]
  const rest = t.slice(i + 1)
  const flags = shortFlags(rest)
  if (sub === 'push' && (rest.includes('--force') || /f/.test(flags))) {
    return {
      rule: 'git push --force',
      reason: 'force-pushing overwrites the remote branch history (use --force-with-lease to be safer)',
      say: 'Careful, sir. That would force-push and overwrite the history on the remote branch.',
    }
  }
  if (sub === 'reset' && rest.includes('--hard')) {
    return {
      rule: 'git reset --hard',
      reason: 'git reset --hard throws away all uncommitted changes',
      say: 'Careful, sir. That would throw away every uncommitted change in this repository.',
    }
  }
  if (sub === 'clean' && (rest.includes('--force') || /f/.test(flags))) {
    return {
      rule: 'git clean -f',
      reason: 'git clean -f permanently deletes untracked files',
      say: 'Careful, sir. That would permanently delete the untracked files in this repository.',
    }
  }
  if (sub === 'branch' && (/D/.test(flags) || (rest.includes('--delete') && rest.includes('--force')))) {
    return {
      rule: 'git branch -D',
      reason: 'git branch -D deletes a branch even if its work was never merged',
      say: 'Careful, sir. That would delete a branch even if its work was never merged.',
    }
  }
  return undefined
}

function checkSegment(t: string[]): GuardHit | undefined {
  const p = program(t)
  const name = p[0] ?? ''
  const hit = checkRm(p) ?? checkGit(p)
  if (hit) return hit
  if (name === 'chmod' && (shortFlags(p).includes('R') || p.includes('--recursive')) && p.some(a => /^0?777$/.test(a) || a === 'a+rwx')) {
    return {
      rule: 'chmod -R 777',
      reason: 'chmod -R 777 makes every file writable and executable by anyone',
      say: 'Careful, sir. That would make every file in there writable and executable by anyone.',
    }
  }
  if (/^mkfs(\.|$)/.test(name)) {
    return {
      rule: 'mkfs',
      reason: 'mkfs formats a disk, erasing everything on it',
      say: 'Careful, sir. That would format a disk and erase everything on it.',
    }
  }
  if (name === 'dd' && p.some(a => /^of=\/dev\/(sd|hd|vd|xvd|nvme|mmcblk|disk|rdisk|mapper|loop)/.test(a))) {
    return {
      rule: 'dd onto a disk',
      reason: 'dd onto a disk device overwrites it, erasing what is there',
      say: 'Careful, sir. That would write straight over a disk and erase what is on it.',
    }
  }
  return undefined
}

/** The guard's rules for one Bash command line; undefined when it is fine. */
export function checkCommand(cmd: string): GuardHit | undefined {
  const text = cmd.trim()
  if (!text) return undefined
  if (/\b(curl|wget)\b[^|;&]*\|\s*(sudo\s+(-\S+\s+)*)?(env\s+)?(ba|z|da|k|fi|c|tc)?sh\b/.test(text) ||
      /\b(ba|z|da|k)?sh\s+(-c\s+)?["']?\$\((curl|wget)\b/.test(text) ||
      /\b(ba|z|da|k)?sh\s+<\(\s*(curl|wget)\b/.test(text)) {
    return {
      rule: 'curl | sh',
      reason: 'it downloads a script and runs it in a shell without you seeing it first',
      say: 'Careful, sir. That would download a script from the internet and run it unseen.',
    }
  }
  if (/\bDROP\s+(TABLE|DATABASE|SCHEMA)\b|\bTRUNCATE\s+(TABLE\s+)?[A-Za-z_"`]/i.test(text)) {
    return {
      rule: 'DROP / TRUNCATE',
      reason: 'it permanently deletes database tables or their data',
      say: 'Careful, sir. That would permanently delete database tables or everything in them.',
    }
  }
  for (const seg of segments(text)) {
    const hit = checkSegment(seg)
    if (hit) return hit
  }
  if (segments(text).some(s => s[0] === 'sudo' || s[0] === 'doas')) {
    return {
      rule: 'sudo',
      reason: 'it runs with administrator rights',
      say: 'A word of caution, sir. That command wants administrator rights.',
    }
  }
  return undefined
}

/** Reads the command out of a Bash tool.check input. */
export function bashCommand(input: unknown): string {
  const c = (input as { command?: unknown } | null)?.command
  return typeof c === 'string' ? c : ''
}

export type Verdict = { decision: 'allow' | 'ask' | 'deny'; reason?: string }

/**
 * Turns a risky command into an ask. A deny from settings (or anything else
 * beneath) still wins. Says out loud, with alert priority, what it would do.
 */
export async function guardBash<V extends Verdict>($: EngineInterface, command: string, verdict: V): Promise<V | Verdict> {
  if (verdict.decision === 'deny') return verdict
  const hit = checkCommand(command)
  if (!hit) return verdict
  await jlog($, `guard: ${hit.rule}`)
  await startSpeech($, hit.say, 'alert') // starts now and plays on; cuts off a reply
  return { decision: 'ask', reason: `JARVIS guard (${hit.rule}): ${hit.reason}.` }
}
