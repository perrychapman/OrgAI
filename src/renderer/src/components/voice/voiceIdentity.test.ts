import { describe, expect, it } from 'vitest'
import { NEURAL_SPEAKERS, STUDIO_SPEAKERS } from '@shared/studioVoices'
import { voiceAddress, voiceIdentity, voiceName } from './voiceIdentity'
import { compareInterruption, voiceTurn } from './voiceRun'

const names = [...new Set([...STUDIO_SPEAKERS, ...NEURAL_SPEAKERS].map(s => s.name))]
describe('Voice Assistant identity', () => {
  it('keeps each shape distinct and stable across engines', () => {
    expect(new Set(names.map(n => voiceIdentity(n).shape)).size).toBe(names.length)
    expect(new Set(names.map(n => voiceIdentity(n).hue)).size).toBe(names.length)
    for (const name of names) {
      expect(voiceIdentity(name + ' · British')).toBe(voiceIdentity(name))
      expect(voiceName('Pocket · ' + name)).toBe(name)
    }
  })

  it.each(names)('uses only %s for addressed requests and corrections', name => {
    const hear = (text: string, clarify = false) => voiceTurn(text, undefined, clarify, false, true, name)
    expect(hear('Hey, ' + name + '! Check the A.P.I. now.')).toEqual({ kind: 'message', text: 'Check the A.P.I. now.' })
    expect(hear(name + ' status?')).toEqual({ kind: 'command', action: 'status' })
    expect(hear(name + ', never mind.', true)).toEqual({ kind: 'dismiss' })
    expect(hear(name + ', yes.', true).kind).toBe('clarify')
    expect(hear(name + '’s suggestion.').kind).toBe('ignore')
    expect(hear(name + 'son, try it').kind).toBe('ignore')
    expect(hear('Ask ' + name + ' to review').kind).toBe('ignore')
    expect(hear('Jarvis, send the report').kind).toBe('ignore')
    expect(hear('Stop listening')).toEqual({ kind: 'command', action: 'stop' })
    expect(hear('Pause microphone')).toEqual({ kind: 'command', action: 'pause' })
    for (const other of names) if (other !== name) expect(hear(other + ', send it').kind).toBe('ignore')
  })

  it('allows a fixed phrase in place of the selected name without accepting both', () => {
    const address = voiceAddress('Sohee', { requireAddress: true, fixedAddress: true })
    expect(address).toBe('Voice Assistant')
    const hear = (s: string) => voiceTurn(s, undefined, false, false, true, address)
    expect(hear('Voice Assistant, check the build.')).toEqual({ kind: 'message', text: 'check the build.' })
    expect(hear('Hey, Voice Assistant! Status?')).toEqual({ kind: 'command', action: 'status' })
    expect(hear('Sohee, check the build.').kind).toBe('ignore')
    expect(hear('Assistant, check it.').kind).toBe('ignore')
    expect(hear('Voice assistants are handy.').kind).toBe('ignore')
    expect(hear('Hey, so he went home.').kind).toBe('ignore')
    expect(voiceAddress('Daniel · British', { fixedAddress: true })).toBe('Daniel')
  })

  it.each(['Eva', 'Voice Assistant'])('classifies repeated %s addresses locally without changing requests', name => {
    const hear = (text: string, clarify = false) => voiceTurn(text, undefined, clarify, false, true, name)
    expect(hear(name + ', never mind, ' + name, true).kind).toBe('dismiss')
    expect(hear(name + ', yes, ' + name, true).kind).toBe('clarify')
    expect(hear(name + ', ' + name + ', stop listening')).toEqual({ kind: 'command', action: 'stop' })
    expect(hear(name + ', hey ' + name + ', pause microphone, ' + name)).toEqual({ kind: 'command', action: 'pause' })
    expect(hear(name + ', ' + name).kind).toBe('clarify')
    expect(voiceTurn('“' + name + ', stop listening.”', undefined, false, false, false, name)).toEqual({ kind: 'command', action: 'stop' })
    const request = name + ', add a task for ' + name + '.'
    expect(hear(name + ', ' + request)).toEqual({ kind: 'message', text: request })
  })

  it('keeps a disputed address from turning into a new instruction', () => {
    expect(compareInterruption('send it', 'Eva, send it', 'Eva').review).toBe(true)
    expect(voiceTurn('Hey Eva, send it', 'clipped', false, true, true, 'Eva').kind).toBe('clarify')
    expect(voiceTurn('Aidan, wait.', undefined, false, true, true, 'Aiden').kind).toBe('clarify')
    expect(voiceTurn('So Hee, repeat that.', undefined, false, true, true, 'Sohee').kind).toBe('command')
  })
})
