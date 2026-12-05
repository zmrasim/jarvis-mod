import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { playChime } from './chimes'
import type { BrainServer, Comms, HudError, Phase, SystemRow } from '../types'

// Every value the HUD draws from. Shape tags change when a value's fields do,
// so what an earlier version stored is read as the initial value.
export const phase = atom({ plugin: 'jarvis', key: 'phase' } as const, 'idle' as Phase, {
  shape: 'phase-1',
})
export const status = atom({ plugin: 'jarvis', key: 'status' } as const, '')
export const error = atom({ plugin: 'jarvis', key: 'error' } as const, null as HudError | null, {
  shape: 'error-1',
})
export const handsFree = atom({ plugin: 'jarvis', key: 'handsFree' } as const, false)
export const speakAll = atom({ plugin: 'jarvis', key: 'speakAll' } as const, false)
export const booted = atom({ plugin: 'jarvis', key: 'booted' } as const, false)
export const voiceTurn = atom({ plugin: 'jarvis', key: 'voiceTurn' } as const, false)
export const comms = atom(
  { plugin: 'jarvis', key: 'comms' } as const,
  { heard: '', said: '' } as Comms,
  { shape: 'comms-1' },
)
export const systems = atom({ plugin: 'jarvis', key: 'systems' } as const, [] as SystemRow[], {
  shape: 'systems-1',
})

export const brainServer = atom({ plugin: 'jarvis', key: 'brainServer' } as const, null as BrainServer | null, {
  shape: 'brain-1',
})

export async function setPhase($: EngineInterface, next: Phase, detail = ''): Promise<void> {
  await update($, phase, () => next)
  await update($, status, () => detail)
  if (next !== 'error') await update($, error, () => null)
}

export async function fail($: EngineInterface, message: string, retry?: string): Promise<void> {
  await update($, error, () => ({ message, ...(retry ? { retry } : {}) }))
  await update($, phase, () => 'error' as Phase)
  await playChime($, 'error')
}

export type HudView = {
  phase: Phase
  status: string
  error: HudError | null
  handsFree: boolean
  speakAll: boolean
  comms: Comms
  systems: SystemRow[]
}

/** Everything the HUD draws; read while drawing, so each write redraws it. */
export async function readHud($: EngineInterface): Promise<HudView> {
  return {
    phase: await read($, phase),
    status: await read($, status),
    error: await read($, error),
    handsFree: await read($, handsFree),
    speakAll: await read($, speakAll),
    comms: await read($, comms),
    systems: await read($, systems),
  }
}

export async function getPhase($: EngineInterface) {
  return read($, phase)
}
export async function getHandsFree($: EngineInterface) {
  return read($, handsFree)
}
export async function getSpeakAll($: EngineInterface) {
  return read($, speakAll)
}

export async function toggleSpeakAll($: EngineInterface): Promise<boolean> {
  return update($, speakAll, on => !on)
}
export async function setComms($: EngineInterface, patch: Partial<Comms>): Promise<void> {
  await update($, comms, c => ({ ...c, ...patch }))
}
export async function editSystems($: EngineInterface, fn: (rows: SystemRow[]) => SystemRow[]): Promise<void> {
  await update($, systems, fn)
}
export async function clearError($: EngineInterface): Promise<void> {
  await update($, error, () => null)
  await update($, phase, () => 'idle' as Phase)
}

export async function setVoiceTurn($: EngineInterface, on: boolean): Promise<void> {
  await update($, voiceTurn, () => on)
}
export async function getVoiceTurn($: EngineInterface) {
  return read($, voiceTurn)
}
export async function setHandsFree($: EngineInterface, on: boolean): Promise<void> {
  await update($, handsFree, () => on)
}

export async function getBrainServer($: EngineInterface) {
  return read($, brainServer)
}
export async function setBrainServer($: EngineInterface, value: BrainServer | null): Promise<void> {
  await update($, brainServer, () => value)
}

/** True the first time in a session; a mod reload keeps the answer. */
export async function firstBoot($: EngineInterface): Promise<boolean> {
  if (await read($, booted)) return false
  await update($, booted, () => true)
  return true
}

/** The HUD switches that carry over between sessions. */
export type Prefs = { handsFree: boolean; speakAll: boolean }
export const PREFS_KEY = 'prefs'

export function parsePrefs(raw: unknown): Prefs {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return { handsFree: o.handsFree === true, speakAll: o.speakAll === true }
}

/** Saves the switches as the person left them (called only on their own toggles). */
export async function savePrefs($: EngineInterface): Promise<void> {
  const prefs: Prefs = { handsFree: await read($, handsFree), speakAll: await read($, speakAll) }
  // A failed save must never break the switch itself.
  await $.store.set(PREFS_KEY, prefs).catch(() => undefined)
}

/** At a session's first start: the switches come back as they were last left. */
export async function restorePrefs($: EngineInterface): Promise<void> {
  const prefs = parsePrefs(await $.store.get(PREFS_KEY).catch(() => undefined))
  await update($, handsFree, () => prefs.handsFree)
  await update($, speakAll, () => prefs.speakAll)
}
