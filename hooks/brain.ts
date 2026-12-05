import type { EngineInterface } from 'claude-code'

import { homeDir } from './env'
import { jlog } from './log'
import { killGroupArgv } from './proc'
import { getBrainServer, setBrainServer } from './state'

export const BRAIN_TOOL = 'brain'

export const BRAIN_SPEC = {
  name: BRAIN_TOOL,
  description:
    "Opens the user's Second Brain: a read-only 3D orb of their Obsidian vault in its own window. " +
    'Give `find` to fly straight to the best-matching note (for "pull up my notes on X"); leave it out to open the whole orb.',
  inputSchema: {
    type: 'object',
    properties: { find: { type: 'string', description: 'Topic or note name to fly to' } },
    additionalProperties: false,
  },
  isDeferred: false,
} as const

/** The server's ready line: `URL http://127.0.0.1:<port>/`. */
export function parseServerUrl(line: string): string | undefined {
  const m = /^URL (http:\/\/127\.0\.0\.1:\d{2,5}\/)\s*$/.exec(line.trim())
  return m ? m[1] : undefined
}

export function orbUrl(base: string, find = ''): string {
  const topic = find.trim()
  return topic ? `${base}#find=${encodeURIComponent(topic)}` : base
}

/** Chrome as an app window, falling back to the desktop's default browser. */
export function openArgv(url: string): string[] {
  return [
    'sh',
    '-c',
    'if command -v google-chrome >/dev/null 2>&1; then setsid google-chrome --app="$0" --window-size=1500,950 >/dev/null 2>&1 & ' +
      'else setsid xdg-open "$0" >/dev/null 2>&1 & fi',
    url,
  ]
}

export function serveArgv(root: string, vault: string, pidFile: string): string[] {
  return ['setsid', 'sh', '-c', 'echo $$ > "$0"; exec /usr/bin/python3 -I "$1" --vault "$2"', pidFile, `${root}/brain/serve.py`, vault]
}

export type GraphNode = { id: number; name: string; kind: 'note' | 'folder'; path: string; links?: number }

const norm = (s: string) => s.toLowerCase().replace(/[-_\s]+/g, ' ').trim()

/** The page's own scoring: hyphens, underscores and spaces count as the same. */
export function bestMatch(nodes: readonly GraphNode[], query: string): GraphNode | undefined {
  const q = norm(query)
  if (!q) return undefined
  let best: GraphNode | undefined
  let top = 0
  for (const n of nodes) {
    const name = norm(n.name)
    const path = norm(n.path || '')
    let s = 0
    if (name === q) s = 100
    else if (name.startsWith(q)) s = 80
    else if (name.includes(q)) s = 60
    else if (path.includes(q)) s = 40
    else if (q.split(' ').every(w => name.includes(w) || path.includes(w))) s = 30
    if (!s) continue
    s += (n.kind === 'note' ? 5 : 0) + Math.min(5, (n.links ?? 0) / 4)
    if (s > top) {
      top = s
      best = n
    }
  }
  return best
}

let vaultPath = "" // from the vaultPath setting (pluginConfigs.jarvis.options)

export function configureBrain(options: { vaultPath?: unknown }): void {
  vaultPath = typeof options.vaultPath === 'string' ? options.vaultPath.trim() : ''
}

export async function startBrain($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'brain', description: 'JARVIS: open the Second Brain orb', argumentHint: '[topic]' })
  await $.tool.register(BRAIN_SPEC)
}

async function pidFile($: EngineInterface): Promise<string> {
  return `${await homeDir($)}/.jarvis/brain.pid`
}

async function resolveVault($: EngineInterface): Promise<string> {
  if (!vaultPath) return ''
  return vaultPath.replace(/^~(?=\/|$)/, await homeDir($))
}

/** Starts the server once per session; a reload reuses the one still running. */
async function ensureServer($: EngineInterface, vault: string): Promise<string> {
  const pid = await pidFile($)
  const known = await getBrainServer($)
  if (known && known.vault === vault) {
    const alive = await $.process.run(['sh', '-c', 'kill -0 "$(cat "$0" 2>/dev/null)" 2>/dev/null', pid]).catch(() => undefined)
    if (alive?.exitCode === 0) return known.url
  }
  await $.process.run(killGroupArgv(pid)).catch(() => undefined)
  await $.process.run(['mkdir', '-p', pid.slice(0, pid.lastIndexOf('/'))]).catch(() => undefined)

  const stream = $.process.spawn({ argv: serveArgv($.plugin.root, vault, pid) })
  let resolveUrl: (u: string) => void = () => undefined
  const ready = new Promise<string>(r => (resolveUrl = r))
  let errText = ''
  void (async () => {
    let pending = ''
    for await (const chunk of stream) {
      if (chunk.stream === 'stderr') {
        errText = (errText + chunk.text).slice(-1000)
        continue
      }
      const lines = (pending + chunk.text).split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        const url = parseServerUrl(line)
        if (url) resolveUrl(url)
        else if (line.startsWith('ERR ')) errText = line.slice(4)
      }
    }
    resolveUrl('')
  })().catch(() => resolveUrl(''))
  const url = await Promise.race([ready, $.clock.sleep(10_000).then(() => '')])
  if (!url) throw new Error(errText.trim().split('\n').pop() || 'the Second Brain server did not start')
  await setBrainServer($, { url, vault })
  await jlog($, `brain: server at ${url}`)
  return url
}

async function graphNodes($: EngineInterface, base: string): Promise<GraphNode[]> {
  try {
    const r = await $.http.fetch(`${base}graph.json`)
    if (!r.ok) return []
    const g = JSON.parse(r.text) as { nodes?: GraphNode[] }
    return Array.isArray(g.nodes) ? g.nodes : []
  } catch {
    return []
  }
}

/** HUD button, /brain [topic] and the brain tool. Answers what was opened. */
export async function openBrain($: EngineInterface, find = ''): Promise<{ text: string; isError: boolean }> {
  const vault = await resolveVault($)
  if (!vault) return { text: "No vault set. Put your Obsidian vault's folder in the jarvis mod's vaultPath setting.", isError: true }
  if (!(await $.fs.exists(vault))) return { text: `The vault folder ${vault} does not exist.`, isError: true }
  let base: string
  try {
    base = await ensureServer($, vault)
  } catch (err) {
    return { text: `Could not start the Second Brain: ${err instanceof Error ? err.message : String(err)}`, isError: true }
  }
  const topic = find.trim()
  const match = topic ? bestMatch(await graphNodes($, base), topic) : undefined
  await $.process.run(openArgv(orbUrl(base, topic)), { timeoutMs: 10_000 }).catch(() => undefined)
  if (!topic) return { text: 'Opened the Second Brain orb.', isError: false }
  if (!match) return { text: `Opened the Second Brain; no note matched "${topic}", so the search box shows it.`, isError: false }
  return {
    text: `Opened the Second Brain on ${match.kind === 'folder' ? 'the folder' : 'the note'} "${match.name}" (${match.path || 'vault root'}).`,
    isError: false,
  }
}
