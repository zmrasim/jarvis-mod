import type { EngineInterface } from 'claude-code'

import { loadCredentials } from './env'

export const STT_URL = 'https://api.elevenlabs.io/v1/speech-to-text'
export const STT_MODEL = 'scribe_v2'

export type SttResult = { text: string } | { error: string }

/** Reads ElevenLabs' speech-to-text answer, or its error, into one shape. */
export function parseStt(body: string, status?: number): SttResult {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch {
    const snippet = body.trim().slice(0, 120)
    return { error: `Speech-to-text answered${status ? ` ${status}` : ''} with something unreadable${snippet ? `: ${snippet}` : ''}` }
  }
  const o = (json ?? {}) as Record<string, unknown>
  const detail = o.detail
  if (detail !== undefined) {
    if (typeof detail === 'string') return { error: detail }
    const d = detail as Record<string, unknown>
    if (Array.isArray(detail)) {
      const first = detail[0] as Record<string, unknown> | undefined
      return { error: String(first?.msg ?? 'Speech-to-text rejected the request.') }
    }
    return { error: String(d.message ?? d.status ?? 'Speech-to-text rejected the request.') }
  }
  if (typeof o.text === 'string') return { text: o.text.replace(/\s+/g, ' ').trim() }
  // Multichannel answers carry one transcript per channel.
  if (Array.isArray(o.transcripts)) {
    const text = (o.transcripts as Record<string, unknown>[])
      .map(t => (typeof t.text === 'string' ? t.text : ''))
      .join(' ')
    return { text: text.replace(/\s+/g, ' ').trim() }
  }
  return { error: 'Speech-to-text answered without a transcript.' }
}

/** curl's argv for the upload; the key goes in as a header read from stdin. */
export function sttArgv(wav: string): string[] {
  return [
    'curl', '-sS', '--max-time', '90', '-X', 'POST', STT_URL,
    '-H', '@-',
    '-F', `model_id=${STT_MODEL}`,
    '-F', `file=@${wav};type=audio/wav`,
    '-w', '\n%{http_code}',
  ]
}

/** Splits curl's `-w '\n%{http_code}'` trailer off the body. */
export function splitStatus(stdout: string): { body: string; status: number } {
  const at = stdout.lastIndexOf('\n')
  const status = Number(stdout.slice(at + 1).trim())
  return { body: at >= 0 ? stdout.slice(0, at) : stdout, status: Number.isFinite(status) ? status : 0 }
}

export async function transcribe($: EngineInterface, wav: string, voiceOverride: string): Promise<SttResult> {
  const creds = await loadCredentials($, voiceOverride)
  if (typeof creds === 'string') return { error: creds }
  try {
    const r = await $.process.run(sttArgv(wav), { stdin: `xi-api-key: ${creds.apiKey}\n`, timeoutMs: 100_000 })
    if (r.exitCode !== 0 && !r.stdout) return { error: `Upload failed: ${r.stderr.trim() || `curl exited ${r.exitCode}`}` }
    const { body, status } = splitStatus(r.stdout)
    return parseStt(body, status)
  } catch (err) {
    return { error: `Upload failed: ${err instanceof Error ? err.message : String(err)}` }
  }
}
