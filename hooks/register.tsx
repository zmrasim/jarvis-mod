import type { Register } from 'claude-code'

import { runAction } from './actions'
import { playChime, shouldChimeDone } from './chimes'
import { firstBoot, restorePrefs } from './state'
import { configureBrain, openBrain, startBrain } from './brain'
import { configureEars, onPromptSubmit, startEars } from './ears'
import { configureEnv, rememberCwd } from './env'
import { look, parseTarget, startEyes } from './eyes'
import { bashCommand, guardBash } from './guard'
import { configureMouth, hush, onReply } from './mouth'
import { narrateToolCall } from './narration'
import { withPersona } from './persona'
import { configureWake, startWake } from './wake'
import { PANE, onJarvisCommand, onSurfaceAttach, renderHud, startHud } from './hud'
import {
  onAgentEnd,
  onAgentStart,
  onMainTurnEnd,
  onMainTurnStart,
  onToolCall,
  startSystems,
} from './systems'

// Wiring only: each feature lives in its own file.
export const register: Register = (on, options) => {
  configureEars(options)
  configureEnv(options)
  configureMouth(options)
  configureWake(options)
  configureBrain(options)

  on('session.start', async ($, e, next) => {
    rememberCwd(e.cwd)
    if (await firstBoot($)) {
      await restorePrefs($) // before startWake, which starts the listener when hands-free is on
      await playChime($, 'boot')
    }
    await startEars($)
    await startSystems($)
    await startHud($)
    await startWake($)
    await startEyes($)
    await startBrain($)
    return next(e)
  })

  on('session.attach', async ($, e, next) => {
    const joined = await next(e)
    await onSurfaceAttach($, e.surface)
    return joined
  })

  on('command.run', { command: 'jarvis' }, async $ => onJarvisCommand($))

  on('command.run', { command: 'listen' }, async $ => {
    await runAction($, 'talk')
    return { text: 'JARVIS is listening.' }
  })

  on('command.run', { command: 'handsfree' }, async $ => {
    await runAction($, 'handsFree')
    return { text: 'Hands-free toggled.' }
  })

  on('prompt.submit', async ($, e, next) => {
    await hush($) // a new prompt cuts speech off
    await onPromptSubmit($, e.origin)
    return next(e)
  })

  on('tool.run', { tool: /^mcp__jarvis__look$/ }, async ($, e) => {
    const target = parseTarget(e as unknown as Record<string, unknown>) // a call's arguments sit on e itself
    if (!target) return { result: 'target must be "camera" or "screen".', isError: true as const }
    const seen = await look($, target)
    return seen.isError ? { result: seen.text, isError: true as const } : { result: seen.text }
  })

  // A failing guard asks rather than letting a risky command through.
  on('tool.check', { tool: 'Bash' }, async ($, e, next) => guardBash($, bashCommand(e.input), await next(e))).catch(() => ({
    decision: 'ask' as const,
    reason: 'JARVIS guard could not check this command.',
  }))

  on('command.run', { command: 'brain' }, async ($, e) => {
    const opened = await openBrain($, e.args)
    return { text: opened.text }
  })

  on('tool.run', { tool: /^mcp__jarvis__brain$/ }, async ($, e) => {
    const find = (e as unknown as { find?: unknown }).find // a call's arguments sit on e itself
    const opened = await openBrain($, typeof find === 'string' ? find : '')
    return opened.isError ? { result: opened.text, isError: true as const } : { result: opened.text }
  })

  on('prompt.compose', async ($, e, next) => withPersona(await next(e), e.tools))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => renderHud($, e))

  on('tool.call', async ($, e, next) => {
    // Main loop only: a subagent's own calls stay quiet.
    if (e.agentId === undefined) await narrateToolCall($, String(e.tool), e as unknown as Record<string, unknown>)
    return onToolCall($, e, () => next(e))
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await onMainTurnStart($)
    else await onAgentStart($, e.agentId, 'subagent')
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) {
      await onMainTurnEnd($)
      const spoken = await onReply($, e.answer)
      if (shouldChimeDone(e.durationMs, spoken, e.isAborted)) await playChime($, 'done')
    } else await onAgentEnd($, e.agentId, e.reason)
    return done
  })
}
