import { describe, expect, it, vi } from 'vitest'
import { checkedCommand, compareInterruption, lastReply, voiceBrief, voiceCommand } from './voiceRun'
import { makeSampler, SILENT } from './voiceSignal'
import { deliveryFor, spokenPhrases, spokenText } from './voiceText'
import { liveDictation } from './liveDictation'

describe('voice canvas', () => {
  it('keeps exact local shortcuts out of the run with or without a spoken address', () => {
    expect(voiceCommand('Run status.')).toBe('status')
    expect(voiceCommand('Repeat, reply.')).toBe('repeat')
    expect(voiceCommand('Stop listening!')).toBe('stop')
    expect(voiceCommand('Jarvis, pause microphone')).toBe('pause')
    expect(voiceCommand('Mute replies.')).toBe('mute')
    expect(voiceCommand('Unmute replies')).toBe('unmute')
    expect(voiceCommand('Stop speaking!')).toBe('skip')
    expect(voiceCommand('Skip reply')).toBe('skip')
    expect(voiceCommand('Stop listening to changes in the folder')).toBeUndefined()
    expect(voiceCommand('Jarvis, status?')).toBe('status')
    expect(voiceCommand('Jarvis, run status.')).toBe('status')
    expect(voiceCommand('JARVIS, repeat that!')).toBe('repeat')
    expect(voiceCommand('Jarvis... stop listening.')).toBe('stop')
    expect(voiceCommand('Jarvis—stop listening.')).toBe('stop')
    expect(voiceCommand('“Jarvis, status.”')).toBe('status')
    expect(voiceCommand('Jarvis, status — and costs?')).toBeUndefined()
    for (const message of ['stop', 'Stop run', 'repeat that', 'How is Jarvis?', 'Jarvis, approve this.', 'Jarvis status and next steps']) {
      expect(voiceCommand(message)).toBeUndefined()
    }
  })
  it('summarizes the actual plan and counts only working agents', () => {
    expect(voiceBrief('idle', [])).toBe('Ready for your next message.')
    expect(voiceBrief('running', [{ state: 'delegating', parentId: null }, { state: 'thinking', parentId: 'root' },
      { state: 'tool', parentId: 'build' }, { state: 'done', parentId: 'root' }])).toBe('I’m working with 2 subagents.')
    const steps = [
      { id: 'a', status: 'done' as const, title: 'First' },
      { id: 'b', status: 'in_progress' as const, title: '**Test** the changes' },
      { id: 'c', status: 'blocked' as const, title: 'Waiting', note: 'Never spoken' }
    ]
    expect(voiceBrief('running', [{ state: 'thinking' }, { state: 'tool' }, { state: 'idle' }], { steps }))
      .toBe('2 agents are working. 1 of 3 steps complete. 1 blocked. In progress, Test the changes')
  })
  it('restores only harmless matching lead-ins and holds changed instructions for review', () => {
    expect(compareInterruption('A moment. Check the file.', 'Wait a moment, check the file!'))
      .toEqual({ text: 'Wait a moment. Check the file.', review: false })
    expect(compareInterruption('Run it', 'Run it.')).toEqual({ text: 'Run it', review: false })
    expect(compareInterruption('listening', 'Stop listening.')).toEqual({ text: 'Stop listening.', review: false, localOnly: true })
    expect(compareInterruption('Change that file', 'Don’t change that file.'))
      .toEqual({ text: 'Don’t change that file.', review: true })
    expect(compareInterruption('Check the second file', 'Check the third file').review).toBe(true)
    expect(compareInterruption('Stop listening', 'Please stop listening').review).toBe(true)
    expect(compareInterruption('A request', '').review).toBe(true)
  })
  it('holds uncertain starts across recognition blocks until the whole turn can be checked', () => {
    expect(checkedCommand('Stop listening.', 'local')).toBe('stop')
    expect(() => checkedCommand('Stop listening for changes. Then retry.', 'local')).toThrow(/draft/)
    expect(() => checkedCommand('Publish the release. Include the new documentation.', 'echo')).toThrow(/echo/)
    expect(() => checkedCommand('Continue with the second part.', 'clipped')).toThrow(/draft/)
    expect(checkedCommand('Continue with the second part.', undefined)).toBeUndefined()
  })
  it('replays only the latest visible root text and removes markup and code for speech', () => {
    const entry = { agentId: 'lead', at: 1, id: 'a', block: { kind: 'text' as const, text: '## Ready\n[One result](https://example.com)\n~~~ts\nalert()\n~~~' } }
    expect(lastReply([entry, { ...entry, id: 'b', source: 'harness' }, { ...entry, id: 'c', agentId: 'report' },
      { ...entry, id: 'd', block: { kind: 'thinking', text: 'private' } }], 'lead'))
      .toBe('Ready\nOne result\nCode is in the transcript.')
    expect(lastReply([entry], 'other')).toBe('')
    expect(spokenText('Details at https://example.com/private?q=1')).toBe('Details at link in the transcript')
  })
  it('keeps the expressive delivery bounded, preserves words and rests on punctuation', () => {
    const question = 'Are the builds ready?'
    const text = question + ' Yes!\n' + 'Check these files, then run the tests. '.repeat(15)
    const parts = [...spokenPhrases(text, 'expressive')]
    expect(parts[0]).toBe(question)
    expect(parts.every(part => part.length <= 160)).toBe(true)
    expect(parts.join(' ')).toBe(text.trim().replace(/\s+/g, ' '))
    expect(deliveryFor(question, 1, 'expressive')).toEqual({ rate: 0.96, restMs: 180 })
    expect(deliveryFor(question, 0.7, 'expressive').rate).toBe(0.7)
    expect(deliveryFor('It works!', 1.4, 'expressive').rate).toBe(1.4)
    expect(deliveryFor('12 checks.', 1, 'expressive').rate).toBeLessThan(1)
    expect(deliveryFor(question, 1, 'steady')).toEqual({ rate: 1, restMs: 0 })
  })
  it('measures signal energy and frequency instead of animating an assumed speaking level', () => {
    const sample = makeSampler()
    const fake = {
      fftSize: 512, context: { state: 'running', sampleRate: 16000 },
      getFloatTimeDomainData: (buf: Float32Array) => buf.fill(0.08),
      getByteFrequencyData: (buf: Uint8Array) => { buf[4] = 220; buf[97] = 35 }
    }
    const node = fake as unknown as AnalyserNode
    const loud = sample(node)
    expect(loud.level).toBeGreaterThan(0.6)
    expect(loud.low).toBeGreaterThan(loud.high)
    fake.getFloatTimeDomainData = buf => buf.fill(0)
    expect(sample(node)).toEqual(SILENT)
    fake.context.state = 'suspended'
    expect(sample(node)).toBe(SILENT)
    expect(sample()).toBe(SILENT)
  })
  it('shows the real pause fraction and resets on new speech and submission', () => {
    const end = vi.fn()
    const onPause = vi.fn()
    const live = liveDictation(new AbortController().signal, async () => '', vi.fn(), vi.fn(), vi.fn(), vi.fn(),
      { pauseMs: 800, end, onPause })
    const sound = new Float32Array(1600).fill(0.15)
    const quiet = new Float32Array(1600)
    live.push(sound)
    live.push(sound)
    for (let i = 0; i < 4; i++) live.push(quiet)
    expect(onPause).toHaveBeenLastCalledWith(0.5)
    live.push(sound)
    expect(onPause).toHaveBeenLastCalledWith(0)
    for (let i = 0; i < 10; i++) live.push(quiet)
    expect(onPause).toHaveBeenLastCalledWith(0)
    expect(end).toHaveBeenCalledOnce()
  })
})
