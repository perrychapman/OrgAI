import { describe, expect, it, vi } from 'vitest'
import { compareInterruption, lastReply, voiceBrief, voiceCommand, voiceTurn } from './voiceRun'
import { makeSampler, SILENT } from './voiceSignal'
import { deliveryFor, spokenPhrases, spokenText, studioPhrases } from './voiceText'
import { liveDictation, naturalPause } from './liveDictation'

describe('voice canvas', () => {
  it('keeps related speech together across questions and separates long paragraphs without changing words', () => {
    const paragraph = 'Any news? Dr. J. R. Li finished the review. The update is ready on Windows, and your settings are safe. It still needs approval before we share it with everyone else. Would you like to check it?'
    expect([...studioPhrases(paragraph, 'expressive')]).toEqual([paragraph])
    const reply = paragraph + '\n\n' + paragraph + ' ' + paragraph
    for (const delivery of ['expressive', 'conversational', 'steady'] as const) {
      const phrases = [...studioPhrases(reply, delivery)]
      expect(phrases[0]).toBe(paragraph)
      expect(phrases.join(' ')).toBe(reply.replaceAll('\n\n', ' '))
      expect(phrases.every(p => p.length <= 330 && !p.endsWith('Dr.'))).toBe(true)
    }
  })

  it('requires a fresh leading address on every turn in shared spaces, including after clarification', () => {
    const hear = (words: string, clarifying = false) => voiceTurn(words, undefined, clarifying, false, true)
    for (const line of ['Send that.', 'yes', 'I told Assistant to send that', 'Assistantian, send that', 'Assistant’s request', 'skip reply']) {
      expect(hear(line)).toEqual({ kind: 'ignore' })
      expect(hear(line, true)).toEqual({ kind: 'ignore' })
    }
    expect(hear('Hey, Assistant! Don’t merge the A.P.I. work.')).toEqual({ kind: 'message', text: 'Don’t merge the A.P.I. work.' })
    expect(hear('ASSISTANT, status?')).toEqual({ kind: 'command', action: 'status' })
    expect(hear('Assistant, can you repeat that?')).toEqual({ kind: 'command', action: 'repeat' })
    expect(hear('Assistant, yes.', true).kind).toBe('clarify')
    expect(hear('Assistant.').kind).toBe('clarify')
    expect(hear('Stop listening.')).toEqual({ kind: 'command', action: 'stop' })
    expect(voiceTurn('Assistant, ship that', 'clipped', false, true, true).kind).toBe('clarify')
    expect(voiceTurn('Assistant, ship that', 'echo', true, true, true).kind).toBe('ignore')
  })

  it('keeps exact local shortcuts out of the run with or without a spoken address', () => {
    expect(voiceCommand('Run status.')).toBe('status')
    expect(voiceCommand('Repeat, reply.')).toBe('repeat')
    expect(voiceCommand('Stop listening!')).toBe('stop')
    expect(voiceCommand('Assistant, pause microphone')).toBe('pause')
    expect(voiceCommand('Mute replies.')).toBe('mute')
    expect(voiceCommand('Unmute replies')).toBe('unmute')
    expect(voiceCommand('Stop speaking!')).toBe('skip')
    expect(voiceCommand('Skip reply')).toBe('skip')
    expect(voiceCommand('Stop listening to changes in the folder')).toBeUndefined()
    expect(voiceCommand('Assistant, status?')).toBe('status')
    expect(voiceCommand('Assistant, run status.')).toBe('status')
    expect(voiceCommand('ASSISTANT, repeat that!')).toBe('repeat')
    expect(voiceCommand('Assistant... stop listening.')).toBe('stop')
    expect(voiceCommand('Assistant—stop listening.')).toBe('stop')
    expect(voiceCommand('“Assistant, status.”')).toBe('status')
    expect(voiceCommand('Assistant, status — and costs?')).toBeUndefined()
    for (const message of ['stop', 'Stop run', 'repeat that', 'How is Assistant?', 'Assistant, approve this.', 'Assistant status and next steps']) {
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
  it('asks for fresh speech when the opening is uncertain, even across recognition blocks', () => {
    expect(voiceTurn('Stop listening.', 'local', false, true)).toEqual({ kind: 'command', action: 'stop' })
    expect(voiceTurn('Stop listening for changes. Then retry.', 'local', false, true).kind).toBe('clarify')
    expect(voiceTurn('Publish the release. Include new documentation.', 'echo', false, true).kind).toBe('clarify')
    const result = voiceTurn('Do not change the release notes.', 'clipped', false, true)
    expect(result.kind).toBe('clarify')
    expect(JSON.stringify(result)).not.toContain('release notes')
    expect(voiceTurn('Check the next file.', undefined, true, false)).toEqual({ kind: 'message', text: 'Check the next file.' })
    expect(voiceTurn('Check the next file.', undefined, false, true)).toEqual({ kind: 'message', text: 'Check the next file.' })
    expect(voiceTurn('Hey Assistant.', undefined, false, false).kind).toBe('clarify')
    expect(voiceTurn('Wait.', undefined, false, true).kind).toBe('clarify')
    expect(voiceTurn('Stop.', undefined, false, true)).toEqual({ kind: 'command', action: 'skip' })
  })
  it('offers verbal cancellation and never treats agreement as approval of a discarded guess', () => {
    for (const answer of ['Yes.', 'No', 'OK', 'Go ahead.', 'Sure!', 'Do it.', 'That’s right.', 'Yes, do it.',
      'Go ahead with that', 'Yes, that’s right, go ahead.', 'Please approve it.', 'Okay, yes please.']) {
      expect(voiceTurn(answer, undefined, true, false).kind).toBe('clarify')
      expect(voiceTurn(answer, undefined, false, false).kind).toBe('message')
    }
    for (const cancel of ['Never mind.', 'Assistant, cancel that.', 'Forget it!', 'No, never mind.', 'Scratch that.', 'Never mind, please.']) {
      expect(voiceTurn(cancel, undefined, true, false).kind).toBe('dismiss')
    }
    expect(voiceTurn('Never mind the logs, check the package.', undefined, true, false).kind).toBe('message')
    expect(voiceTurn('Yes, check the test logs.', undefined, true, false).kind).toBe('message')
    expect(voiceTurn('Pause microphone.', 'clipped', true, true)).toEqual({ kind: 'command', action: 'pause' })
    expect(voiceTurn('Stop listening.', undefined, true, false)).toEqual({ kind: 'command', action: 'stop' })
  })
  it('does not talk to itself when its own question echoes or a silent interval follows', () => {
    expect(voiceTurn('Could you say that again?', 'echo', true, true).kind).toBe('ignore')
    expect(voiceTurn('', undefined, true, false).kind).toBe('ignore')
    expect(voiceTurn('', 'clipped', true, true).kind).toBe('ignore')
    expect(voiceTurn('', 'clipped', false, true).kind).toBe('clarify')
    expect(voiceTurn('[inaudible]', undefined, false, true).kind).toBe('clarify')
    expect(voiceTurn('Check changes.', 'clipped', true, true).kind).toBe('clarify')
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
  it('adjusts the pause without dispatching the timing preview or cutting off a continuation', async () => {
    for (const unfinished of ['I want to', 'Try this and...', 'One moment,', 'Actually.', "Don't.", 'Before']) {
      expect(naturalPause(unfinished)).toBe(1800)
    }
    expect(naturalPause('Can you check it?')).toBe(720)
    expect(naturalPause('Check the report')).toBe(1050)
    const end = vi.fn()
    const preview = vi.fn()
    const commit = vi.fn()
    let partial = 'Please check the build and'
    const recognize = vi.fn(async (_pcm: Float32Array, final: boolean) => final ? 'Please check the build and the tests.' : partial)
    const live = liveDictation(new AbortController().signal, recognize, preview, commit, vi.fn(), vi.fn(),
      { pauseMs: 1200, adaptive: true, end })
    const sound = new Float32Array(1600).fill(.06)
    const quiet = new Float32Array(1600)
    const frames = (data: Float32Array, count: number) => { for (let i = 0; i < count; i++) live.push(data) }
    frames(sound, 4)
    frames(quiet, 4)
    await vi.waitFor(() => expect(preview).toHaveBeenCalledWith('Please check the build and'))
    frames(quiet, 10)
    expect(end).not.toHaveBeenCalled()
    frames(sound, 5)
    // The pre-pause preview is still running when speech resumes. Let that
    // preview drain before the worklet delivers the next silence frames.
    await vi.waitFor(() => expect(preview).toHaveBeenCalledTimes(2))
    partial = 'Check the tests.'
    frames(quiet, 4)
    await vi.waitFor(() => expect(preview).toHaveBeenCalledWith('Check the tests.'))
    frames(quiet, 4)
    expect(end).toHaveBeenCalledOnce()
    expect(commit).not.toHaveBeenCalled()
    expect(await live.stop()).toBe('Please check the build and the tests.')
    expect(recognize.mock.calls.at(-1)?.[1]).toBe(true)
  })
})
