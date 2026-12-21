import { expect, it, vi } from 'vitest'
import { createVoiceActivity } from './activity'

const mocks = vi.hoisted(() => ({
  native: vi.fn(), construct: vi.fn(), acceptWaveform: vi.fn(), isDetected: vi.fn(),
  isEmpty: vi.fn(), pop: vi.fn(), reset: vi.fn()
}))
vi.mock('./native', () => ({ resolveVoiceEngine: mocks.native }))
vi.mock('node:module', async importOriginal => ({
  ...await importOriginal<typeof import('node:module')>(),
  createRequire: () => () => ({
    Vad: class {
      constructor(options: unknown, maxSeconds: number) { mocks.construct(options, maxSeconds) }
      acceptWaveform = mocks.acceptWaveform
      isDetected = mocks.isDetected
      isEmpty = mocks.isEmpty
      pop = mocks.pop
      reset = mocks.reset
    }
  })
}))

it('uses an independent native stream and disposes closed speech segments', () => {
  mocks.native.mockReturnValue('installed-sherpa-engine')
  mocks.isEmpty.mockReturnValueOnce(false).mockReturnValue(true)
  mocks.isDetected.mockReturnValue(true)
  const detect = createVoiceActivity('verified-model.onnx')
  const pcm = Float32Array.of(.2, -.2)
  expect(detect(pcm)).toBe(true)
  expect(mocks.acceptWaveform).toHaveBeenCalledWith(pcm)
  expect(mocks.pop).toHaveBeenCalledOnce()
  expect(mocks.construct).toHaveBeenCalledWith(expect.objectContaining({
    sileroVad: expect.objectContaining({ model: 'verified-model.onnx', threshold: .5, windowSize: 512 }),
    sampleRate: 16_000, numThreads: 1
  }), 15)
  expect(detect(null)).toBe(false)
  expect(mocks.reset).toHaveBeenCalledOnce()
  expect(mocks.acceptWaveform).toHaveBeenCalledOnce()
})

it('ignores leading digital silence after every reset while keeping all later pauses', () => {
  mocks.native.mockReturnValue('installed-sherpa-engine')
  mocks.acceptWaveform.mockClear()
  mocks.isEmpty.mockReturnValue(true)
  const detect = createVoiceActivity('verified-model.onnx')
  const frame = new Float32Array(1024)
  expect(detect(frame)).toBe(false)
  expect(mocks.acceptWaveform).not.toHaveBeenCalled()
  detect(Float32Array.of(0, 0, .0005, .001))
  expect(mocks.acceptWaveform).toHaveBeenLastCalledWith(Float32Array.of(.0005, .001))
  detect(frame)
  expect(mocks.acceptWaveform).toHaveBeenLastCalledWith(frame)
  detect(null)
  expect(detect(frame)).toBe(false)
  expect(mocks.acceptWaveform).toHaveBeenCalledTimes(2)
})
