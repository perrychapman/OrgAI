import { afterEach, describe, expect, it, vi } from 'vitest'
import { captureVoice, monoSamples, waveBytes } from './voiceAudio'
import { speakTurn, voicePreferences } from './voicePlayback'
import { cancelVoice, claimVoice, finishVoice, refreshVoice } from './voiceSession'
import { appendDictation, echoOfReply, restoreDraft, speechChunks, spokenPhrases, turnReply } from './voiceText'

afterEach(() => vi.unstubAllGlobals())

describe('voice payloads', () => {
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
    vi.stubGlobal('window', { orgai: { voice: { speak: async () => ({ sampleRate: 24000, samples: Float32Array.of(0) }) } } })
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
