import type { EngineInterface, RenderInput } from 'claude-code'

import type { Phase, SystemRow } from '../types'
import { phaseStyle, reactorSvg, spaced } from './reactor'
import { isAction, runAction } from './actions'
import { jlog } from './log'
import { clearError, getPhase, readHud, setPhase } from './state'

export const PANE = 'jarvis'
export const TITLE = 'JARVIS'
export const BG = '#05080c'
const CYAN = '#19e3ff'
const DIM = '#3a6e78'

/** What the main button says in each phase. */
export function talkLabel(p: Phase): 'Talk' | 'Stop' | 'Hush' {
  if (p === 'listening') return 'Stop'
  if (p === 'speaking') return 'Hush'
  return 'Talk'
}

export const toggleLabel = (name: string, on: boolean) => `${name}: ${on ? 'ON' : 'OFF'}`

const STATE_GLYPH: Record<SystemRow['state'], [string, string]> = {
  running: ['●', '#ffc54a'],
  done: ['✓', CYAN],
  failed: ['✕', '#ff4d5e'],
}

export async function openHud($: EngineInterface): Promise<boolean> {
  const r = await $.ui.open({ id: PANE, title: TITLE, backgroundColor: BG })
  return r.isPlaced
}

/** Opens the HUD, logging why it waits when it does. Never throws. */
async function tryOpen($: EngineInterface, why: string): Promise<boolean> {
  try {
    // Unasked, the desktop app docks a pane out of sight; a widget floats
    // over the chat where it is seen, and expands into the full HUD.
    const r = await $.ui.open({ id: PANE, title: TITLE, backgroundColor: BG, placement: 'widget' })
    await jlog($, `hud: open as widget (${why}) ${r.isPlaced ? 'placed' : `waiting: ${r.reason}`}`)
    return r.isPlaced
  } catch (err) {
    await jlog($, `hud: open (${why}) refused: ${err instanceof Error ? err.message : String(err)}`)
    return false
  }
}

export const OPEN_TRIES = 40
export const OPEN_EVERY_MS = 500

export async function startHud($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'jarvis', description: 'Open the JARVIS HUD' })
  // Something drawn mid-action before a reload is stale now.
  const p = await getPhase($)
  if (p === 'listening' || p === 'transcribing' || p === 'speaking') await setPhase($, 'idle')
  // A terminal is there already; the desktop app attaches its window a little
  // after the session starts. Keep trying for a while, then leave it to
  // session.attach and /jarvis.
  void (async () => {
    for (let i = 0; i < OPEN_TRIES; i++) {
      const surfaces = await $.session.surfaces().catch(() => [] as const)
      if (surfaces.length > 0 && (await tryOpen($, `start, try ${i + 1}, on ${surfaces.join('+')}`))) return
      await $.clock.sleep(OPEN_EVERY_MS)
    }
    await jlog($, 'hud: gave up opening at start; /jarvis opens it')
  })().catch(() => undefined) // background work outlives a reload; it must never reject
}

/** A window (desktop, VS Code, phone) joined the session: show the HUD there. */
export async function onSurfaceAttach($: EngineInterface, surface: string): Promise<void> {
  await tryOpen($, `attach ${surface}`)
}

export async function onJarvisCommand($: EngineInterface) {
  await openHud($)
  return { text: 'JARVIS HUD opened.' }
}

async function press($: EngineInterface, p: Phase): Promise<void> {
  await runAction($, p === 'speaking' ? 'hush' : 'talk')
}

async function retry($: EngineInterface, name: string | undefined): Promise<void> {
  await clearError($)
  if (isAction(name)) await runAction($, name)
}

export async function renderHud($: EngineInterface, e: RenderInput) {
  const table = $.ui.resolve(e)
  const { Box, Text, Button } = table
  const v = await readHud($)
  const { phase: p, status: detail, error: err, handsFree: wake, speakAll: speak, comms: c, systems: rows } = v
  const style = phaseStyle(p)

  // The widget: a glance at the reactor and the one button that matters.
  if ((e.props as { placement?: string }).placement === 'widget') {
    return (
      <Box flexDirection="column" alignItems="center" gap={1} padding={1} backgroundColor={BG}>
        {'Svg' in table ? (
          <table.Svg source={reactorSvg(p)} alt={`Arc reactor: ${style.label}`} width={96} height={96} isInteractive />
        ) : (
          <Text color={style.color} bold>
            ◉
          </Text>
        )}
        <Text color={style.color} bold mono>
          {spaced(err ? 'fault' : style.label)}
        </Text>
        <Button key="talk" label={talkLabel(p)} hotkey="t" variant="primary" onPress={() => press($, p)} />
      </Box>
    )
  }

  const reactor =
    'Svg' in table ? (
      <Box justifyContent="center" key="reactor">
        <table.Svg source={reactorSvg(p)} alt={`Arc reactor: ${style.label}`} width={180} height={180} isInteractive />
      </Box>
    ) : (
      <Box justifyContent="center" key="reactor">
        <Text color={style.color} bold>
          ◉ ◉ ◉
        </Text>
      </Box>
    )

  return (
    <Box flexDirection="column" gap={1} padding={1} backgroundColor={BG}>
      {reactor}
      <Box justifyContent="center">
        <Text color={style.color} bold mono>
          {spaced(style.label)}
        </Text>
      </Box>
      {detail !== '' && (
        <Box justifyContent="center">
          <Text color={DIM}>{detail}</Text>
        </Box>
      )}
      {err && (
        <Box flexDirection="column" borderStyle="round" borderColor="#ff4d5e" paddingX={1}>
          <Text color="#ff4d5e">{err.message}</Text>
          <Button
            key="retry"
            label="Retry"
            hotkey="r"
            onPress={() => retry($, err.retry)}
          />
        </Box>
      )}
      <Box flexDirection="row" flexWrap="wrap" gap={1}>
        <Button key="talk" label={talkLabel(p)} hotkey="t" variant="primary" onPress={() => press($, p)} />
        <Button key="wake" label={toggleLabel('Hey Jarvis', wake)} hotkey="h" onPress={() => runAction($, 'handsFree')} />
        <Button
          key="speak"
          label={toggleLabel('Speak every reply', speak)}
          hotkey="s"
          onPress={() => runAction($, 'speakAll')}
        />
        <Button key="brain" label="Second Brain" hotkey="b" onPress={() => runAction($, 'brain')} />
      </Box>
      <Box flexDirection="column" borderStyle="round" borderColor={DIM} paddingX={1}>
        <Text color={CYAN} bold mono>
          {spaced('comms')}
        </Text>
        <Text color={DIM}>YOU</Text>
        <Text color="#d8f6ff" maxLines={4}>
          {c.heard || '—'}
        </Text>
        <Text color={DIM}>JARVIS</Text>
        <Text color="#d8f6ff" maxLines={6}>
          {c.said || '—'}
        </Text>
      </Box>
      <Box flexDirection="column" borderStyle="round" borderColor={DIM} paddingX={1}>
        <Text color={CYAN} bold mono>
          {spaced('systems')}
        </Text>
        {rows.length === 0 && <Text color={DIM}>All quiet.</Text>}
        {rows.slice(-8).map(row => {
          const [glyph, color] = STATE_GLYPH[row.state]
          return (
            <Text color="#d8f6ff" wrap="truncate-end">
              <Text color={color}>{glyph}</Text> {row.kind === 'agent' ? 'agent ' : ''}
              {row.name}
              {row.detail ? <Text color={DIM}> {row.detail}</Text> : ''}
            </Text>
          )
        })}
      </Box>
    </Box>
  )
}
