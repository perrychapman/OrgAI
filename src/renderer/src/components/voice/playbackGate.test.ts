import { afterEach, expect, it, vi } from 'vitest'
import { playbackGate } from './playbackGate'
import { compareInterruption, voiceTurn } from './voiceRun'

afterEach(() => vi.useRealTimers())

it('never accepts the tail of buffered speech as a fresh answer to a clarification', () => {
  const gate = playbackGate(vi.fn(), 800)
  const speech = new Float32Array(1024).fill(.05)
  const silence = new Float32Array(1024)
  gate.beforeClarification([silence, speech])
  gate.filter(speech)
  expect(gate.takeOverlap()).toBeNull()
  gate.beforeClarification([speech])
  for (let i = 0; i < 14; i++) gate.filter(silence)
  expect(gate.takeOverlap()).toBeUndefined()
  gate.beforeClarification([silence])
  expect(gate.takeOverlap()).toBeUndefined()
})

it('never releases old audio after a delayed worklet acknowledgement', async () => {
  vi.useFakeTimers()
  const gate = playbackGate(vi.fn())
  let ack!: () => void
  gate.attach(() => new Promise<void>(resolve => { ack = resolve }))
  gate.output({ pause: async () => {}, resume: vi.fn() })
  const echo = new Float32Array(1024).fill(0.09)
  const fresh = new Float32Array(1024).fill(0.05)
  expect(gate.filter(echo)).toEqual([])
  await vi.advanceTimersByTimeAsync(1200)
  for (let i = 0; i < 25; i++) expect(gate.filter(echo)).toEqual([])
  ack()
  await Promise.resolve()
  expect(gate.filter(fresh)).toEqual([])
  vi.advanceTimersByTime(64)
  expect(gate.filter(fresh)).toEqual([])
  vi.advanceTimersByTime(64)
  expect(gate.filter(fresh)).toEqual([fresh, fresh, fresh])
  expect(gate.takeOverlap()).toBeNull()
  expect(gate.takeOverlap()).toBeUndefined()
})

it('resumes after an echo and interrupts only when speech continues without playback', async () => {
  vi.useFakeTimers()
  const gate = playbackGate(vi.fn())
  const flush = vi.fn(async () => {})
  gate.attach(flush)
  const control = { pause: vi.fn(async () => {}), resume: vi.fn() }
  gate.output(control)
  const speech = new Float32Array(1024).fill(0.08)
  const silence = new Float32Array(1024)
  expect(gate.filter(speech)).toEqual([])
  await Promise.resolve()
  for (let i = 0; i < 10; i++) {
    await vi.advanceTimersByTimeAsync(64)
    expect(gate.filter(i < 3 ? speech : silence)).toEqual([])
  }
  expect(control.resume).toHaveBeenCalledOnce()
  expect(gate.takeOverlap()).toBeUndefined()
  expect(gate.filter(speech)).toEqual([])
  await Promise.resolve()
  let captured = 0
  for (let i = 0; i < 8; i++) {
    await vi.advanceTimersByTimeAsync(64)
    captured += gate.filter(speech).length
  }
  expect(captured).toBe(5)
  expect(gate.takeOverlap()?.slice(-4)).toEqual([speech, speech, speech, speech])
  expect(gate.takeOverlap()).toBeUndefined()
  expect(flush).toHaveBeenCalledTimes(2)
  expect(control.pause).toHaveBeenCalledTimes(2)
  expect(control.resume).toHaveBeenCalledOnce()
})

it('marks a clipped start during natural speaker decay, including a partial worklet frame', async () => {
  vi.useFakeTimers()
  const gate = playbackGate(vi.fn(), 800)
  gate.attach(async () => {})
  const speech = new Float32Array(1024).fill(0.05)
  const silence = new Float32Array(1024)
  const endClip = async () => {
    gate.output({ pause: async () => {}, resume() {} })
    gate.output()
    expect(gate.filter(speech.subarray(0, 128))).toEqual([])
    await vi.advanceTimersByTimeAsync(240)
  }
  await endClip()
  for (let i = 0; i < 3; i++) expect(gate.filter(speech)).toEqual([speech])
  expect(gate.takeOverlap()).toBeNull()
  await endClip()
  for (let i = 0; i < 13; i++) gate.filter(silence)
  gate.filter(speech)
  expect(gate.takeOverlap()).toBeUndefined()
})

it('marks a quiet opening just before playback ends as uncertain', async () => {
  vi.useFakeTimers()
  const gate = playbackGate(vi.fn())
  const prefix = new Float32Array(1024).fill(.0025)
  const suffix = new Float32Array(1024).fill(.02)
  gate.attach(async () => {})
  gate.output({ pause: async () => {}, resume() {} })
  expect(gate.filter(prefix, false)).toEqual([])
  gate.output()
  await vi.advanceTimersByTimeAsync(300)
  gate.filter(suffix, true)
  expect(gate.takeOverlap()).toBeNull()
  expect(voiceTurn('Ship it.', 'clipped', false, true)).toMatchObject({ kind: 'clarify' })
})

it.each(['pause', 'flush'])('ends capture when %s stalls', async operation => {
  vi.useFakeTimers()
  const fail = vi.fn()
  const gate = playbackGate(fail)
  const stall = () => new Promise<void>(() => {})
  gate.attach(stall)
  gate.output({ pause: operation === 'pause' ? stall : async () => {}, resume: vi.fn() })
  gate.filter(new Float32Array(1024).fill(0.08))
  await vi.advanceTimersByTimeAsync(2600)
  expect(fail).toHaveBeenCalledOnce()
})

it('ignores loud classified noise, retaining onset audio for an interruption that survives the flush', async () => {
  vi.useFakeTimers()
  const gate = playbackGate(vi.fn())
  const pause = vi.fn(async () => {})
  const resume = vi.fn()
  gate.attach(async () => {})
  gate.output({ pause, resume })
  const noise = new Float32Array(1024).fill(.08)
  const firstWord = new Float32Array(1024).fill(.003)
  for (let i = 0; i < 16; i++) expect(gate.filter(noise, false)).toEqual([])
  expect(pause).not.toHaveBeenCalled()
  gate.filter(firstWord, false)
  gate.filter(noise, true)
  expect(pause).toHaveBeenCalledOnce()
  for (let i = 0; i < 3; i++) {
    await vi.advanceTimersByTimeAsync(64)
    expect(gate.filter(noise, true)).toEqual([])
  }
  await vi.advanceTimersByTimeAsync(64)
  expect(gate.filter(noise, false)).toEqual([])
  await vi.advanceTimersByTimeAsync(64)
  expect(gate.filter(noise, false)).toEqual([])
  await vi.advanceTimersByTimeAsync(64)
  expect(gate.filter(firstWord, true)).toEqual([noise, noise, firstWord])
  expect(gate.takeOverlap()).toContain(firstWord)
  expect(resume).not.toHaveBeenCalled()
})

it('resumes when the old activity was leakage and only noise survives the flush', async () => {
  vi.useFakeTimers()
  const gate = playbackGate(vi.fn())
  const pause = vi.fn(async () => {})
  const resume = vi.fn()
  gate.attach(async () => {})
  gate.output({ pause, resume })
  const noise = new Float32Array(1024).fill(.08)
  gate.filter(noise, true)
  for (let i = 0; i < 15; i++) {
    await vi.advanceTimersByTimeAsync(64)
    expect(gate.filter(noise, false)).toEqual([])
  }
  expect(resume).toHaveBeenCalledOnce()
  expect(gate.takeOverlap()).toBeUndefined()
})

it('does not pause for playback-only candidates and still probes overlapping user speech', async () => {
  vi.useFakeTimers()
  const gate = playbackGate(vi.fn())
  const pause = vi.fn(async () => {})
  const played = Float32Array.from({ length: 8192 }, (_, i) => .03 * Math.sin(i * (.038 + i * .000003)) + .009 * Math.sin(i * .43))
  const leakage = Float32Array.from(played.subarray(5650, 6674), sample => sample * .7)
  const near = Float32Array.from(leakage, (sample, i) => sample + .005 * Math.sin(i * (.113 + i * .000014)))
  const reference = vi.fn(() => ({ samples: played, sampleRate: 16_000 }))
  gate.attach(async () => {})
  gate.output({ pause, resume: vi.fn(), reference })
  for (let i = 0; i < 10; i++) expect(gate.filter(leakage, true)).toEqual([])
  expect(reference).toHaveBeenCalledTimes(10)
  expect(pause).not.toHaveBeenCalled()
  expect(gate.filter(near, true)).toEqual([])
  expect(pause).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(350)
  expect(gate.filter(near, true)).toEqual([near])
  expect(reference).toHaveBeenCalledTimes(11)
})

it.each([40, 50])('does not turn a quiet negation into an affirmative command after %i unclassified frames', async delayedFrames => {
  vi.useFakeTimers()
  const gate = playbackGate(vi.fn())
  gate.attach(async () => {})
  gate.output({ pause: async () => {}, resume() {} })
  const negation = new Float32Array(1024).fill(.0028)
  const quietWords = new Float32Array(1024).fill(.003)
  const suffix = new Float32Array(1024).fill(.02)
  expect(gate.filter(negation, false)).toEqual([])
  for (let i = 0; i < delayedFrames; i++) expect(gate.filter(quietWords, false)).toEqual([])
  expect(gate.filter(suffix, true)).toEqual([])
  await vi.advanceTimersByTimeAsync(350)
  expect(gate.filter(suffix, true)).toEqual([suffix])
  const overlap = gate.takeOverlap()
  if (delayedFrames === 40) expect(overlap).toContain(negation)
  else expect(overlap).toBeNull()
  // Model the independently decoded clean suffix and full overlap. A lost
  // prefix also carries explicit uncertainty instead of trusting that suffix.
  const clean = 'Ship it.'
  const result = compareInterruption(clean, overlap?.includes(negation) ? "Don't ship it." : clean)
  const review = overlap === null || result.review ? 'clipped' : undefined
  expect(voiceTurn(result.text, review, false, true)).toMatchObject({ kind: 'clarify' })
})

it.each([true, false])('asks locally about plausible clipped speech only if the conversation accepts the handoff (%s)', async accept => {
  vi.useFakeTimers()
  const unclear = vi.fn(() => accept)
  const gate = playbackGate(vi.fn(), 1200, true, unclear)
  const pause = vi.fn(async () => {})
  const resume = vi.fn()
  const played = Float32Array.from({ length: 8192 }, (_, i) => .03 * Math.sin(i * (.038 + i * .000003)) + .009 * Math.sin(i * .43))
  const leakage = Float32Array.from(played.subarray(4352, 5376), sample => sample * .7)
  const near = Float32Array.from(leakage, (sample, i) => sample + .045 * Math.sin(i * (.113 + i * .000014)))
  const silence = new Float32Array(1024)
  gate.attach(async () => {})
  gate.output({ pause, resume, reference: () => ({ samples: played, sampleRate: 16_000 }) })
  gate.filter(leakage, true)
  gate.filter(leakage, true)
  expect(pause).not.toHaveBeenCalled()
  gate.filter(near, true)
  expect(pause).toHaveBeenCalledOnce()
  for (let i = 0; i < 3; i++) {
    await vi.advanceTimersByTimeAsync(64)
    expect(gate.filter(near, true)).toEqual([])
  }
  for (let i = 0; i < 9; i++) {
    await vi.advanceTimersByTimeAsync(64)
    expect(gate.filter(silence, false)).toEqual([])
  }
  expect(unclear).toHaveBeenCalledOnce()
  expect(resume).toHaveBeenCalledTimes(accept ? 0 : 1)
  expect(gate.takeOverlap()).toBeUndefined()
})

it('counts quiet frames across a rejected probe and an immediate skip only once', async () => {
  vi.useFakeTimers()
  const gate = playbackGate(vi.fn(), 800)
  const silence = new Float32Array(1024)
  const speech = new Float32Array(1024).fill(.08)
  const resume = vi.fn()
  gate.attach(async () => {})
  gate.output({ pause: async () => {}, resume })
  gate.filter(speech)
  await Promise.resolve()
  for (let i = 0; i < 11; i++) {
    await vi.advanceTimersByTimeAsync(64)
    gate.filter(i < 2 ? speech : silence)
  }
  expect(resume).toHaveBeenCalledOnce()
  gate.output()
  for (let i = 0; i < 5; i++) {
    await vi.advanceTimersByTimeAsync(64)
    gate.filter(silence)
  }
  gate.filter(speech)
  expect(gate.takeOverlap()).toBeUndefined()
})
