import { afterEach, expect, it, vi } from 'vitest'
import { playbackGate } from './playbackGate'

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
  expect(gate.takeOverlap()).toHaveLength(4)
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
