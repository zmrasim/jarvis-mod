import type { EngineInterface } from 'claude-code'

import type { Phase, SystemRow } from '../types'
import { editSystems, getPhase, setPhase } from './state'

const KEEP = 40

/** A short, single-line hint of what a tool call is about. */
export function callDetail(tool: string, input: Record<string, unknown>): string {
  const pick = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '')
  const raw =
    tool === 'Bash'
      ? pick('description') || pick('command')
      : tool === 'Agent' || tool === 'Task'
        ? pick('description')
        : pick('file_path') || pick('path') || pick('pattern') || pick('url') || pick('query') || pick('skill')
  const line = raw.replace(/\s+/g, ' ').trim()
  return line.length > 48 ? `${line.slice(0, 47)}…` : line
}

export async function addRow($: EngineInterface, row: SystemRow): Promise<void> {
  await editSystems($, list => [...list.filter(r => r.id !== row.id), row].slice(-KEEP))
}

export async function settleRow($: EngineInterface, id: string, state: SystemRow['state']): Promise<void> {
  await editSystems($, list => list.map(r => (r.id === id ? { ...r, state } : r)))
}

export async function startSystems($: EngineInterface): Promise<void> {
  // Anything still marked running belonged to the session before the reload.
  await editSystems($, list =>
    list.map(r => (r.state === 'running' && r.kind === 'tool' ? { ...r, state: 'done' as const } : r)),
  )
}

/** Main-loop tool calls only: a subagent's own calls stay out of the list. */
export async function onToolCall<R extends { isError?: boolean; deny?: string }>(
  $: EngineInterface,
  e: { tool: string; tool_use_id?: string; agentId?: string } & Record<string, unknown>,
  next: () => Promise<R>,
): Promise<R> {
  if (e.agentId !== undefined || !e.tool_use_id) return next()
  const id = e.tool_use_id
  const tool = String(e.tool)
  await addRow($, { id, kind: 'tool', name: tool, detail: callDetail(tool, e), state: 'running' })
  try {
    const ran = await next()
    await settleRow($, id, ran.isError || ran.deny ? 'failed' : 'done')
    return ran
  } catch (err) {
    await settleRow($, id, 'failed')
    throw err
  }
}

export async function onAgentStart($: EngineInterface, agentId: string, name: string): Promise<void> {
  await addRow($, { id: `agent:${agentId}`, kind: 'agent', name, detail: '', state: 'running' })
}

export async function onAgentEnd($: EngineInterface, agentId: string, reason: string): Promise<void> {
  const failed = reason === 'error' || reason === 'refusal' || reason === 'aborted'
  await settleRow($, `agent:${agentId}`, failed ? 'failed' : 'done')
}

/** The main turn shows as thinking unless something louder holds the HUD. */
export async function onMainTurnStart($: EngineInterface): Promise<void> {
  const p = await getPhase($)
  if (p === 'idle' || p === 'error' || p === 'transcribing') await setPhase($, 'thinking')
}

export async function onMainTurnEnd($: EngineInterface): Promise<void> {
  const p: Phase = await getPhase($)
  if (p === 'thinking') await setPhase($, 'idle')
}
