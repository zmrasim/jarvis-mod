import type { EngineInterface } from 'claude-code'

import { say } from './mouth'
import { getVoiceTurn } from './state'

/** Launches closer together than this are announced as one batch. */
export const BATCH_MS = 600

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']

export function agentsLine(n: number): string {
  if (n <= 1) return 'Dispatching an agent, sir.'
  return `Dispatching ${WORDS[n] ?? String(n)} agents in parallel, sir.`
}

/** "plugin:deep-research" -> "Engaging deep research." */
export function skillLine(id: string): string {
  const last = id.split(/[:/]/).filter(Boolean).pop() ?? id
  const name = last.replace(/[-_]+/g, ' ').trim()
  return name ? `Engaging ${name}.` : ''
}

export const isAgentLaunch = (tool: string) => tool === 'Agent' || tool === 'Task'

let pending = 0
let voiceAgents = 0

/**
 * A completion notice for an agent a voice turn launched starts a turn whose
 * reply is the spoken report-back. Each such notice uses up one agent.
 */
export function takeVoiceAgent(): boolean {
  if (voiceAgents <= 0) return false
  voiceAgents--
  return true
}

/**
 * Called for each main-loop tool call. Subagents' own calls never reach here
 * (the caller filters on agentId), and finishing agents are not announced:
 * they run in the background, and the spoken reply is the report-back.
 */
export async function narrateToolCall($: EngineInterface, tool: string, input: Record<string, unknown>): Promise<void> {
  if (!isAgentLaunch(tool) && tool !== 'Skill') return
  if (!(await getVoiceTurn($))) return
  if (tool === 'Skill') {
    const line = typeof input.skill === 'string' ? skillLine(input.skill) : ''
    if (line) await say($, line)
    return
  }
  voiceAgents++
  pending++
  if (pending > 1) return // the batch's timer is already running
  void (async () => {
    await $.clock.sleep(BATCH_MS)
    const n = pending
    pending = 0
    await say($, agentsLine(n))
  })().catch(() => undefined) // background work outlives a reload; it must never reject
}
