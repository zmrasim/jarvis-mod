import type { EngineInterface } from 'claude-code'

/** Parses dotenv text: comments, `export`, single/double quotes, inline comments. */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1] as string
    let value = (m[2] ?? '').trim()
    const q = value[0]
    if ((q === '"' || q === "'") && value.indexOf(q, 1) > 0) {
      value = value.slice(1, value.indexOf(q, 1))
      if (q === '"') value = value.replace(/\\n/g, '\n').replace(/\\"/g, '"')
    } else {
      value = value.replace(/\s+#.*$/, '').trim()
    }
    out[key] = value
  }
  return out
}

export type Credentials = { apiKey: string; voiceId: string }

/** Where .env.local is looked for, in order. */
export function envCandidates(cwd: string, home: string, extra = ''): string[] {
  const list = [`${cwd}/.env.local`, `${home}/.jarvis/.env.local`]
  const more = extra.trim().replace(/^~(?=\/|$)/, home)
  if (more) list.push(more)
  return [...new Set(list)]
}

export const SECRET_STORE_HINT =
  "secret-tool store --label='ElevenLabs API key' service elevenlabs account api_key"

let sessionCwd = ''
let extraEnvFile = ''
let cached: Credentials | undefined

export function configureEnv(options: { envFile?: unknown }): void {
  extraEnvFile = typeof options.envFile === 'string' ? options.envFile : ''
  cached = undefined
}

export function rememberCwd(cwd: string): void {
  sessionCwd = cwd
  cached = undefined
}

export async function homeDir($: EngineInterface): Promise<string> {
  return (await $.env.get('HOME')) ?? '/tmp'
}

async function secretLookup($: EngineInterface, account: string): Promise<string> {
  try {
    const r = await $.process.run(['secret-tool', 'lookup', 'service', 'elevenlabs', 'account', account], {
      timeoutMs: 5000,
    })
    return r.exitCode === 0 ? r.stdout.trim() : ''
  } catch {
    return ''
  }
}

/**
 * The ElevenLabs key and voice: .env.local first, then the GNOME keyring
 * (the Linux stand-in for the macOS keychain). The key never leaves this
 * module except as a header written to curl's stdin.
 */
export async function loadCredentials($: EngineInterface, voiceOverride: string): Promise<Credentials | string> {
  if (cached) return { ...cached, voiceId: voiceOverride || cached.voiceId }
  const home = await homeDir($)
  let apiKey = ''
  let voiceId = ''
  for (const path of envCandidates(sessionCwd || home, home, extraEnvFile)) {
    try {
      if (!(await $.fs.exists(path))) continue
      const env = parseEnv(await $.fs.read(path))
      apiKey ||= env.ELEVENLABS_API_KEY ?? ''
      voiceId ||= env.ELEVENLABS_VOICE_ID ?? ''
    } catch {
      // unreadable: try the next place
    }
  }
  apiKey ||= await secretLookup($, 'api_key')
  voiceId ||= await secretLookup($, 'voice_id')
  if (!apiKey) {
    return `No ElevenLabs key found. Put ELEVENLABS_API_KEY in ~/.jarvis/.env.local, or run: ${SECRET_STORE_HINT}`
  }
  cached = { apiKey, voiceId }
  return { apiKey, voiceId: voiceOverride || voiceId }
}
