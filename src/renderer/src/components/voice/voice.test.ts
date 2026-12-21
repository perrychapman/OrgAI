import { afterEach, describe, expect, it, vi } from 'vitest'
import { captureVoice, monoSamples, waveBytes } from './voiceAudio'
import { speakTurn, speechGain, voicePreferences } from './voicePlayback'
import { cancelVoice, claimVoice, finishVoice, refreshVoice } from './voiceSession'
import { appendDictation, echoOfReply, restoreDraft, speechChunks, spokenPhrases, turnReply, turnReplies } from './voiceText'

afterEach(() => vi.unstubAllGlobals())

describe('voice payloads', () => {
  it('reports a missing output device without silently switching to another speaker', async () => {
    const setSinkId = vi.fn(async () => { throw new Error('gone') })
    const close = vi.fn(async () => {})
    vi.stubGlobal('AudioContext', class {
      setSinkId = setSinkId
      close = close
      createGain() { return { gain: { value: 1 }, connect() {} } }
    })
    await expect(speakTurn('Hello', { speaker: 324, volume: 100, speed: 1, output: 'headset' },
      new AbortController().signal)).rejects.toThrow(/System default/)
    expect(setSinkId).toHaveBeenCalledWith('headset')
    expect(close).toHaveBeenCalledOnce()
  })
  it('raises quiet speech, protects peaks and rejects silent or unusable audio', () => {
    expect(speechGain(new Float32Array([0, .008, -.008]))).toBe(3.2)
    expect(speechGain(new Float32Array([.06, -.06, 1]))).toBeLessThanOrEqual(.97)
    expect(() => speechGain(new Float32Array([0, 0, .0001]))).toThrow(/no sound/)
    expect(() => speechGain(new Float32Array([.6, NaN]))).toThrow(/no sound/)
  })
  it('offers a neural counterpart on upgrade and keeps an explicit classic choice, mute and output', () => {
    const speakers = [{ id: 200, name: 'Arthur' }, { id: 202, name: 'Nora' }, { id: 324, name: 'Daniel' }, { id: 303, name: 'Heart' }]
    let prefs = {}
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(prefs) })
    expect(voicePreferences(speakers)).toMatchObject({ speaker: 324, speed: 1, delivery: 'expressive', greeting: true, volume: 100 })
    prefs = { speaker: 202, volume: 0 }
    expect(voicePreferences(speakers)).toMatchObject({ speaker: 303, volume: 0 })
    prefs = { version: 2, speaker: 200, output: 'headset', greeting: false, interruptible: false }
    expect(voicePreferences(speakers)).toMatchObject(prefs)
  })
  it('queues every completed lead block in order and rejects an unowned user turn', () => {
    const lead = { agentId: 'root', at: 1 }
    const user = { ...lead, id: 'asked', block: { kind: 'user' as const, text: 'Review' } }
    const say = (id: string) => ({ ...lead, id, block: { kind: 'text' as const, text: '**' + id + '**' } })
    const nudge = { ...user, id: 'nudge', source: 'harness' as const }
    const entries = [user, say('a'), { ...say('internal'), agentId: 'child' }, nudge, say('b'), say('c')]
    expect(turnReplies(entries, new Set(), 'root', 'Review')).toEqual(['a', 'b', 'c'].map(id => ({ id, text: id })))
    expect(turnReplies(entries, new Set(['asked', 'a']), 'root')?.map(e => e.id)).toEqual(['b', 'c'])
    expect(() => turnReplies(entries, new Set(), 'root')).toThrow(/Another message/)
  })
  it('resumes before the next chunk when the first ends during a pending pause', async () => {
    let pending: (() => void) | undefined
    let clips = 0
    vi.stubGlobal('AudioContext', class {
      createGain() { return { gain: {}, connect() {} } }
      createBuffer() { return { copyToChannel() {} } }
      createBufferSource() {
        return {
          playbackRate: {}, connect() {}, disconnect() {}, onended: null as null | (() => void),
          start() {
            expect(pending).toBeUndefined()
            clips++
            queueMicrotask(() => this.onended?.())
          }
        }
      }
      suspend() { return new Promise<void>(resolve => { pending = resolve }) }
      async resume() {
        await Promise.resolve()
        pending?.()
        pending = undefined
      }
      async close() {}
    })
    vi.stubGlobal('window', { orgai: { voice: { speak: async () => ({ sampleRate: 24000, samples: Float32Array.of(0.12) }) } } })
    await speakTurn('x'.repeat(500), { speed: 1, volume: 100, speaker: 200 }, new AbortController().signal,
      control => { if (clips === 1) void control?.pause() })
    expect(clips).toBe(2)
  })
  it('encodes the original sample rate and clips outliers for pitch-preserving playback', () => {
    const bytes = waveBytes({ samples: Float32Array.of(-2, 0, 1), sampleRate: 24000 })
    const view = new DataView(bytes.buffer)
    expect(view.getUint32(24, true)).toBe(24000)
    expect(view.getUint32(40, true)).toBe(6)
    expect(view.getInt16(44, true)).toBe(-32767)
    expect(view.getInt16(48, true)).toBe(32767)
  })
  it('groups short thoughts and skips a recent playback echo', () => {
    const reply = 'Hmm. Do you mean the first version, or the second?'
    expect([...spokenPhrases(reply)]).toEqual([reply])
    expect(echoOfReply('do you mean the first version', reply)).toBe(true)
    expect(echoOfReply('Do you mean a first version', reply)).toBe(true)
    expect(echoOfReply('Wait, go back to yesterday', reply)).toBe(false)
    expect([...spokenPhrases(reply.repeat(20))].every(s => s.length <= 400)).toBe(true)
  })
  it('starts with Pocket Lewis at normal speed and honours existing preferences', () => {
    const speakers = [{ id: 9, name: 'George' }, { id: 110, name: 'Pocket · Lewis' }]
    vi.stubGlobal('localStorage', { getItem: () => null })
    expect(voicePreferences(speakers)).toMatchObject({ speaker: 110, speed: 1, delivery: 'conversational' })
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ speaker: 9, speed: 0.9 }) })
    expect(voicePreferences(speakers)).toMatchObject({ speaker: 9, speed: 0.9 })
  })
  it('only reads the matching new root reply and refuses interleaved messages', () => {
    const root = { agentId: 'root', at: 1 }
    const user = { ...root, id: 'a', block: { kind: 'user' as const, text: 'Hello' } }
    const reply = { ...root, id: 'b', block: { kind: 'text' as const, text: '**Hello** there!' } }
    const entries = [user, reply, { ...reply, agentId: 'other', id: 'c' }, { ...reply, source: 'harness' as const, id: 'd' }]
    expect(turnReply(entries, new Set(['a', 'b']), 'root', 'Hello')).toBeUndefined()
    expect(turnReply([user], new Set(), 'root', 'Hello')).toBe('')
    expect(turnReply(entries, new Set(), 'root', 'Hello')).toBe('Hello there!')
    expect(() => turnReply([...entries, user], new Set(), 'root', 'Hello')).toThrow()
  })
  it('restores the failed send before newly dictated words and preserves both sets of images', () => {
    expect(restoreDraft({ text: 'First', images: ['a'] }, { text: 'Second', images: ['b'] }))
      .toEqual({ text: 'First\nSecond', images: ['a', 'b'] })
  })
  it('prefers sentence breaks and bounds every chunk without splitting a surrogate pair', () => {
    const first = 'Hello '.repeat(57).trim() + '.'
    expect([...speechChunks(first + ' ' + 'Next '.repeat(40))][0]).toBe(first)
    const input = 'z'.repeat(399) + '😀' + 'y'.repeat(405)
    const chunks = [...speechChunks(input)]
    expect(chunks.map(chunk => chunk.length)).toEqual([399, 400, 7])
    expect(chunks.join('')).toBe(input)
  })

  it('mixes bounded mono samples and ignores invalid channel values', () => {
    expect([...monoSamples([Float32Array.of(0.5, 2, -2, NaN), Float32Array.of(-0.5, 2, -2, 1)])])
      .toEqual([0, 1, -1, 0.5])
    expect(monoSamples([new Float32Array(480_001)])).toHaveLength(480_000)
  })

  it('preserves existing draft text and only adds a separator when needed', () => {
    expect(appendDictation('Already typed', ' new words ')).toBe('Already typed new words')
    expect(appendDictation('Another line\n', 'new words')).toBe('Another line\nnew words')
    expect(appendDictation('Existing', ' ')).toBe('Existing')
  })
})

describe('voice cancellation', () => {
  it('arms before requesting audio alone and releases a stream granted after cancellation', async () => {
    let grant!: (stream: MediaStream) => void
    const pending = new Promise<MediaStream>(resolve => { grant = resolve })
    const stopTrack = vi.fn()
    const arm = vi.fn(async () => undefined)
    const getUserMedia = vi.fn(() => pending)
    const started = vi.fn()
    vi.stubGlobal('window', { orgai: { voice: { arm } } })
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })

    const controller = new AbortController()
    const recording = captureVoice(controller.signal, started, vi.fn())
    const cancelled = expect(recording).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalled())
    expect(arm.mock.invocationCallOrder[0]).toBeLessThan(getUserMedia.mock.invocationCallOrder[0])
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false })

    controller.abort()
    grant({ getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream)
    await cancelled
    expect(stopTrack).toHaveBeenCalledOnce()
    expect(started).not.toHaveBeenCalled()
  })

  it('keeps the voice slot until cancellation completes and ignores stale job completion', async () => {
    let settleCancel!: () => void
    const pending = new Promise<void>(resolve => { settleCancel = resolve })
    const cancel = vi.fn(() => pending)
    vi.stubGlobal('window', { orgai: { voice: { cancel, status: async () => ({ phase: 'ready' }) } } })
    await refreshVoice()

    const firstOwner = {}
    const nextOwner = {}
    const first = claimVoice(firstOwner, 'dictation')!
    const cancelling = cancelVoice(firstOwner)
    expect(first.controller.signal.aborted).toBe(true)
    expect(claimVoice(nextOwner, 'playback')).toBeNull()
    settleCancel()
    await cancelling

    const next = claimVoice(nextOwner, 'playback')!
    expect(next).toBeTruthy()
    finishVoice(first)
    expect(claimVoice({}, 'dictation')).toBeNull()
    finishVoice(next)
    expect(cancel).toHaveBeenCalledOnce()
  })
})
