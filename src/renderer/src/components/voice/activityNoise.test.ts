import { afterEach, expect, it, vi } from 'vitest'
import { activityQueue } from './activityQueue'
import { liveDictation } from './liveDictation'
import { captureVoice } from './voiceAudio'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('classifies worklet packets in capture order and resets after pre-flush audio', async () => {
  vi.useFakeTimers()
  const frame = new Float32Array(1024)
  const partial = frame.subarray(0, 128)
  const seen: unknown[] = []
  const fail = vi.fn()
  const detect = vi.fn(async (pcm: Float32Array | null) => pcm === frame)
  const queue = activityQueue(detect, (pcm, active) => seen.push([pcm, active]), fail)
  queue.push(partial)
  queue.push(() => seen.push('flush acknowledged'))
  queue.push(frame)
  await vi.advanceTimersByTimeAsync(1)
  expect(detect.mock.calls).toEqual([[partial], [null], [frame]])
  expect(seen).toEqual([[partial, false], 'flush acknowledged', [frame, true]])
  expect(fail).not.toHaveBeenCalled()
})

it('drops a pending detector response when capture closes', async () => {
  let resolve!: (active: boolean) => void
  const detect = vi.fn(() => new Promise<boolean>(done => { resolve = done }))
  const received = vi.fn()
  const fail = vi.fn()
  const queue = activityQueue(detect, received, fail)
  const frame = new Float32Array(1024)
  queue.push(frame)
  queue.push(frame)
  queue.close()
  resolve(true)
  await Promise.resolve()
  expect(detect).toHaveBeenCalledOnce()
  expect(received).not.toHaveBeenCalled()
  expect(fail).not.toHaveBeenCalled()
})

it.each(['overload', 'timeout', 'rejected response'])('stops capture on detector %s without forwarding PCM', async failure => {
  vi.useFakeTimers()
  const detect = vi.fn(() => failure === 'rejected response'
    ? Promise.reject(new Error('Detector exited.'))
    : new Promise<boolean>(() => {}))
  const received = vi.fn()
  const fail = vi.fn()
  const queue = activityQueue(detect, received, fail)
  const frame = new Float32Array(1024)
  for (let i = 0; i < (failure === 'overload' ? 15 : 2); i++) queue.push(frame)
  await vi.advanceTimersByTimeAsync(1000)
  expect(fail).toHaveBeenCalledOnce()
  expect(received).not.toHaveBeenCalled()
})

it.each(['microphone refusal', 'cancellation during arming'])('releases the activity lease after %s', async failure => {
  const controller = new AbortController()
  const arm = vi.fn(async () => {
    if (failure === 'cancellation during arming') controller.abort()
  })
  const endActivity = vi.fn(async () => {})
  const activity = vi.fn()
  const getUserMedia = vi.fn(async () => { throw new Error('No microphone.') })
  vi.stubGlobal('window', { orgai: { voice: { arm, endActivity, activity } } })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  await expect(captureVoice(controller.signal, vi.fn(), vi.fn(), vi.fn(), vi.fn(), {
    detectSpeech: true, pauseMs: 800, attach: vi.fn(), begin: vi.fn(), ready: async () => {},
    filter: frame => [frame], respond: vi.fn()
  })).rejects.toThrow()
  expect(arm).toHaveBeenCalledWith(true)
  expect(endActivity).toHaveBeenCalledOnce()
  expect(activity).not.toHaveBeenCalled()
  expect(getUserMedia).toHaveBeenCalledTimes(failure === 'cancellation during arming' ? 0 : 1)
})

it('keeps the original quiet opening and ends the turn over strict RMS-level noise', async () => {
  const begin = vi.fn()
  const end = vi.fn()
  const recognize = vi.fn(async (_pcm: Float32Array) => 'Do not change it.')
  const dictation = liveDictation(new AbortController().signal, recognize, vi.fn(), vi.fn(), vi.fn(), vi.fn(), {
    pauseMs: 800, begin, end
  })
  const noise = new Float32Array(1024).fill(.12)
  const opening = new Float32Array(1024).fill(.003)
  const speech = new Float32Array(1024).fill(.005)
  for (let i = 0; i < 36; i++) dictation.push(noise, false)
  expect(begin).not.toHaveBeenCalled()
  dictation.push(opening, false)
  for (let i = 0; i < 40; i++) dictation.push(noise, false)
  dictation.push(speech, true)
  dictation.push(speech, true)
  expect(begin).toHaveBeenCalledOnce()
  for (let i = 0; i < 13; i++) dictation.push(noise, false)
  expect(end).toHaveBeenCalledOnce()
  await expect(dictation.stop()).resolves.toBe('Do not change it.')
  expect(recognize.mock.calls[0]?.[0]).toContain(opening[0])
})
