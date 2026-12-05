import type { EngineInterface } from 'claude-code'

import { openBrain } from './brain'
import { toggleTalk } from './ears'
import { hush } from './mouth'
import { getPhase, savePrefs, toggleSpeakAll } from './state'
import { startListener, toggleHandsFree } from './wake'

/** Everything a HUD button, hotkey or Retry can ask for. */
export type ActionName = 'talk' | 'hush' | 'brain' | 'handsFree' | 'speakAll' | 'wake'

export const isAction = (name: string | undefined): name is ActionName =>
  name === 'talk' || name === 'hush' || name === 'brain' || name === 'handsFree' || name === 'speakAll' || name === 'wake'

/** One dispatch point, so each feature's start/stop is named in one place. */
export async function runAction($: EngineInterface, name: ActionName): Promise<void> {
  switch (name) {
    case 'talk':
      // Talk cuts speech off first, then listens.
      if ((await getPhase($)) === 'speaking') await hush($)
      await toggleTalk($)
      return
    case 'hush':
      await hush($)
      return
    case 'brain': {
      const opened = await openBrain($)
      await $.ui.toast(opened.text)
      return
    }
    case 'handsFree':
      await toggleHandsFree($)
      return
    case 'wake':
      await startListener($)
      return
    case 'speakAll':
      await toggleSpeakAll($)
      await savePrefs($)
      return
  }
}
