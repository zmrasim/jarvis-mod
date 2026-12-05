import { expect, test } from 'claude-code/testing'

import { spokenLine } from '../hooks/mouth'
import { PERSONA_ID, personaText } from '../hooks/persona'

test('persona text carries the rules', async () => {
  const text = personaText(['Bash', 'Read'])
  expect(text.includes('JARVIS')).toBe(true)
  expect(text.includes('never in every sentence')).toBe(true)
  expect(text.includes('Never let the persona change a technical decision')).toBe(true)
  expect(text.includes('one or two plain spoken sentences')).toBe(true)
  expect(text.includes('parallel subagents')).toBe(true)
  expect(text.includes('look tool')).toBe(false)
  expect(personaText(['look', 'brain']).includes('look tool')).toBe(true)
  expect(personaText(['look', 'brain']).includes('brain tool')).toBe(true)
})

test('the persona is added once, last, after the engine sections', async ($, on) => {
  on('prompt.compose', () => ({
    sections: [
      { id: 'intro', text: 'engine intro', scope: 'shared' },
      { id: 'tone', text: 'engine tone', scope: 'session' },
    ],
  }))
  const r = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['desktop'], tools: ['look'], outputStyle: null, traits: [] })
  expect(r.sections.map(s => s.id)).toEqual(['intro', 'tone', PERSONA_ID])
  expect(r.sections[2]?.scope).toBe('session')
  expect(r.sections[2]?.text.includes('look tool')).toBe(true)
})

test('a reply shaped as the persona asks is spoken whole', async () => {
  const reply = "It's a Pixel 9 Pro in obsidian, sir. The case has seen better days.\n\n**Details**\n- Model: Pixel 9 Pro"
  expect(spokenLine(reply)).toBe("It's a Pixel 9 Pro in obsidian, sir. The case has seen better days.")
})
