import { afterEach, expect, it, vi } from 'vitest'
import { studioPauses } from './studioPauses'
import { speechTempo } from './speechTempo'
import { studioLevel, playStudio } from './studioPlayback'
import { captureVoice } from './voiceAudio'
import { prepareInNewRun, startupSpeaker } from './useStudio'
import { voicePreferences } from './voicePlayback'
import type { OutputControl } from './playbackGate'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each([.7, .85, 1, 1.15, 1.4])('adjusts duration at %sx while preserving pitch and packet boundaries', rate => {
  const pcm = Float32Array.from({ length: 48121 }, (_, i) => .55 * Math.sin(2 * Math.PI * 240 * i / 24000))
  const process = speechTempo(rate)
  const parts: number[] = []
  for (let i = 0; i < pcm.length; i += 11520) parts.push(...process(pcm.subarray(i, i + 11520)))
  parts.push(...process())
  expect(parts.length).toBe(Math.round(pcm.length / rate))
  expect(parts.every(x => Number.isFinite(x) && Math.abs(x) < .56)).toBe(true)
  const crossings = parts.filter((x, i) => x >= 0 && parts[i - 1] < 0).length
  expect(Math.abs(24000 * crossings / parts.length - 240)).toBeLessThan(2)
  const together = speechTempo(rate)
  const joined = [...together(pcm), ...together()]
  expect(joined.every((x, i) => x === parts[i])).toBe(true)
  if (rate === 1) expect(parts.every((x, i) => x === pcm[i])).toBe(true)
})

it('keeps gain continuous across chunks and gives headroom to unexpected peaks', () => {
  const normalize = studioLevel(400)
  const first = normalize(Float32Array.of(.07, 0, .04))
  const second = normalize(Float32Array.of(.07, .08, 1, -1))
  expect(first[0]).toBe(second[0])
  expect(first[1]).toBe(0)
  expect(first[0]).toBeGreaterThan(first[2])
  expect(second[3]).toBeCloseTo(-second[2])
  expect(second[2]).toBeLessThan(.98)
  const before = normalize(new Float32Array(11520).fill(.05))
  const after = normalize(new Float32Array(11520).fill(.34))
  expect(after[0] / .34).toBeCloseTo(before.at(-1)! / .05)
  expect(after.at(-1)! / after[0]).toBeGreaterThanOrEqual(.889)
})

it('keeps scheduled packets paused during an echo probe and drops all pending audio on interruption', async () => {
  const starts: number[] = []
  const stop = vi.fn()
  let gate: OutputControl | undefined
  const output = vi.fn((control?: OutputControl) => { gate = control })
  const phrase = vi.fn()
  const context = {
    currentTime: .4,
    suspend: vi.fn(async () => {}),
    resume: vi.fn(async () => {}),
    createBuffer: () => ({ duration: .48, copyToChannel: vi.fn() }),
    createBufferSource: () => ({ start: (at: number) => starts.push(at), stop, connect: vi.fn(), disconnect: vi.fn() })
  }
  const abort = new AbortController()
  const stream = async (_input: unknown, emit: (event: unknown) => void) => {
    const audio = { samples: new Float32Array(11520).fill(.1), sampleRate: 24000 }
    emit(audio)
    expect(gate).toBeDefined()
    await gate!.pause()
    emit(audio)
    emit(audio)
    abort.abort()
    emit(audio)
  }
  vi.stubGlobal('window', { orgai: { voice: { stream } } })
  await expect(playStudio([{ caption: 'Hello.', input: { text: 'Hello.', delivery: 'expressive', speaker: 400, speed: 1 } }],
    { context: context as unknown as AudioContext, gain: {} as GainNode, output, phrase, signal: abort.signal })).rejects.toThrow()
  expect(starts).toHaveLength(3)
  expect(starts[1] - starts[0]).toBeCloseTo(.48)
  expect(starts[2] - starts[1]).toBeCloseTo(.48)
  expect(context.suspend).toHaveBeenCalledOnce()
  expect(context.resume).not.toHaveBeenCalled()
  expect(phrase).not.toHaveBeenCalled()
  expect(stop).toHaveBeenCalledTimes(3)
  expect(output).toHaveBeenCalledTimes(2)
  expect(gate).toBeUndefined()
})

it('uses Studio only when installed and preserves saved choices and explicit opt-outs', () => {
  const speakers = [{ id: 400, name: 'Aiden' }, { id: 324, name: 'Daniel' }]
  vi.stubGlobal('localStorage', { getItem: () => null })
  expect(voicePreferences(speakers)).toMatchObject({ speaker: 400, noiseFilter: true, requireAddress: false })
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ speaker: 324, noiseFilter: false, requireAddress: true, input: 'close' }) })
  expect(voicePreferences(speakers)).toMatchObject({ speaker: 324, noiseFilter: false, requireAddress: true, input: 'close' })
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ speaker: 400 }) })
  expect(voicePreferences(speakers.slice(1))).toMatchObject({ speaker: 400, unavailable: true })
  expect(voicePreferences(speakers).unavailable).toBeUndefined()
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ version: 2, speaker: 401 }) })
  expect(voicePreferences(speakers)).toMatchObject({ speaker: 401, unavailable: true })
})

it('uses only the chosen microphone and reports a missing device without opening another', async () => {
  const getUserMedia = vi.fn(async () => { throw new Error('Disconnected.') })
  vi.stubGlobal('window', { orgai: { voice: { arm: vi.fn() } } })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  await expect(captureVoice(new AbortController().signal, vi.fn(), vi.fn(), vi.fn(), vi.fn(), {
    input: 'headset', pauseMs: 800, attach: vi.fn(), begin: vi.fn(), ready: async () => {},
    filter: frame => [frame], respond: vi.fn()
  })).rejects.toThrow(/Reconnect/)
  expect(getUserMedia).toHaveBeenCalledOnce()
  expect(getUserMedia).toHaveBeenCalledWith({
    video: false, audio: { deviceId: { exact: 'headset' }, noiseSuppression: true, echoCancellation: true, channelCount: 1 }
  })
})

it('warms Studio once in New run by default, respecting on-demand and unavailable selections', () => {
  for (const stored of ['null', '{"speaker":408}', '{"speaker":409,"preloadNewRun":true}']) {
    vi.stubGlobal('localStorage', { getItem: () => stored })
    expect(prepareInNewRun()).toBe(true)
    expect(startupSpeaker()).toBe(0)
  }
  for (const stored of ['{', '[]', '{"speaker":324}', '{"speaker":407}', '{"speaker":402,"prepareStudio":true}',
    '{"speaker":409,"preloadNewRun":false}']) {
    vi.stubGlobal('localStorage', { getItem: () => stored })
    expect(prepareInNewRun()).toBe(false)
  }
})

it('only preloads a saved Studio speaker on app launch when explicitly enabled', () => {
  for (const stored of ['null', '{', '{"speaker":400}', '{"prepareStudio":true,"speaker":324}', '{"prepareStudio":"true","speaker":402}']) {
    vi.stubGlobal('localStorage', { getItem: () => stored })
    expect(startupSpeaker()).toBe(0)
  }
  vi.stubGlobal('localStorage', { getItem: () => '{"prepareStudio":true,"speaker":402}' })
  expect(startupSpeaker()).toBe(402)
})

it('shortens only uninterrupted near-silence and preserves breaths across block boundaries', () => {
  const trim = studioPauses()
  const sound = new Float32Array(240).fill(.2)
  const bed = new Float32Array(240).fill(.0001)
  const breath = new Float32Array(240).fill(.009)
  const combine = (n: number) => Float32Array.from({ length: n * 240 }, (_, i) => bed[i % bed.length])
  expect(trim(combine(80))).toHaveLength(0)
  expect(trim(sound)).toHaveLength(7 * 240)
  expect(trim(combine(29))).toHaveLength(29 * 240)
  expect(trim(breath)).toEqual(breath)
  expect(trim(combine(45))).toHaveLength(45 * 240)
  expect(trim(combine(75))).toHaveLength(240)
  const soft = new Float32Array(240).fill(.0008)
  expect(trim(soft)).toHaveLength(0)
  const next = trim(sound)
  expect(next).toHaveLength(7 * 240)
  expect(next.slice(-480, -240)).toEqual(soft)
  expect(next.slice(-240)).toEqual(sound)
})

it('does not switch speakers between paragraphs of one response', async () => {
  const context = {
    currentTime: 1, createBuffer: () => ({ duration: .48, copyToChannel: vi.fn() }),
    createBufferSource: () => ({ start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn() })
  }
  const stream = vi.fn(async (_input: unknown, emit: (x: unknown) => void) => {
    emit({ samples: new Float32Array(11520).fill(.1), sampleRate: 24000 })
  })
  vi.stubGlobal('window', { orgai: { voice: { stream } } })
  const parts = [404, 409].map(speaker => ({ caption: 'Part', input: { speaker, delivery: 'expressive' as const, text: 'Part', speed: 1 } }))
  await expect(playStudio(parts, {
    context: context as unknown as AudioContext, gain: {} as GainNode, signal: new AbortController().signal
  })).rejects.toThrow(/Voice changed/)
  expect(stream).toHaveBeenCalledOnce()
})

it('waits for a slow phrase before scheduling it without gaps', async () => {
  let clock = 0
  vi.stubGlobal('performance', { now: () => clock })
  const starts: number[] = []
  const context = {
    currentTime: 0, createBuffer: () => ({ duration: .48, copyToChannel: vi.fn() }),
    createBufferSource: () => ({ start: (at: number) => { starts.push(at) }, stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn() })
  }
  const stream = async (_: unknown, emit: (event: unknown) => void) => {
    for (let i = 0; i < 5; i++) {
      clock += 1200
      context.currentTime = clock / 1000
      emit({ samples: new Float32Array(11520).fill(.05), sampleRate: 24000 })
      expect(starts).toHaveLength(0)
    }
  }
  vi.stubGlobal('window', { orgai: { voice: { stream } } })
  const output = () => { if (starts.length === 1) queueMicrotask(() => { context.currentTime += 5 }) }
  await playStudio([{ caption: 'Brief update.', input: { speaker: 404, text: 'Brief update.', delivery: 'expressive', speed: 1 } }],
    { context: context as unknown as AudioContext, gain: {} as GainNode, signal: new AbortController().signal, output })
  expect(starts).toHaveLength(5)
  starts.forEach((at, i) => expect(at).toBeCloseTo(6.025 + i * .48))
})
