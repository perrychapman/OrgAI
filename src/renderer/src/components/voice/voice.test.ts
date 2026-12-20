import { afterEach, describe, expect, it, vi } from 'vitest'
import { captureVoice, monoSamples } from './voiceAudio'
import { voicePreferences } from './voicePlayback'
import { cancelVoice, claimVoice, finishVoice, refreshVoice } from './voiceSession'
import { appendDictation, restoreDraft, speechChunks, turnReply } from './voiceText'

afterEach(() => vi.unstubAllGlobals())

describe('voice payloads', () => {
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
    expect(turnReply(entries, new Set(['a', 'b']), 'root', 'Hello')).toBe('')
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
