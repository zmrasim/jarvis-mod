import type { EngineInterface, RenderInput } from 'claude-code'

import type { Phase, SystemRow } from '../types'
import { phaseStyle, reactorSvg, spaced } from './reactor'
import { isAction, runAction } from './actions'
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

export async function openHud($: EngineInterface): Promise<void> {
  await $.ui.open({ id: PANE, title: TITLE, backgroundColor: BG })
}

export async function startHud($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'jarvis', description: 'Open the JARVIS HUD' })
  // Something drawn mid-action before a reload is stale now.
  const p = await getPhase($)
  if (p === 'listening' || p === 'transcribing' || p === 'speaking') await setPhase($, 'idle')
  // In a terminal the surface is already there. The desktop app attaches its
  // window after the session starts, so onSurfaceAttach opens it then.
  void openHud($).catch(() => undefined)
}

/** A window (desktop, VS Code, phone) joined the session: show the HUD there. */
export async function onSurfaceAttach($: EngineInterface): Promise<void> {
  await openHud($).catch(() => undefined)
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
