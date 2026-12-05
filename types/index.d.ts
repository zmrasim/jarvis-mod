export type Phase =
  | 'idle'
  | 'listening'
  | 'transcribing'
  | 'thinking'
  | 'speaking'
  | 'error'

export type HudError = { message: string; retry?: string }

export type BrainServer = { url: string; vault: string }

export type Comms = { heard: string; said: string }

export type SystemRow = {
  id: string
  kind: 'tool' | 'agent'
  name: string
  detail: string
  state: 'running' | 'done' | 'failed'
}

declare module 'claude-code' {
  interface PluginState {
    jarvis: {
      phase: Shaped<Phase>
      status: string
      error: Shaped<HudError | null>
      handsFree: boolean
      speakAll: boolean
      voiceTurn: boolean
      booted: boolean
      comms: Shaped<Comms>
      systems: Shaped<SystemRow[]>
      brainServer: Shaped<BrainServer | null>
    }
  }
}
