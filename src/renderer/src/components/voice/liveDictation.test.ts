import { expect, it, vi } from 'vitest'
import { liveDictation } from './liveDictation'

function session(decode = async (_samples: Float32Array) => 'words', end?: () => void) {
  const controller = new AbortController()
  const preview = vi.fn()
  const commit = vi.fn()
  const fail = vi.fn()
  const recognize = vi.fn(decode)
  const overload = vi.fn()
  const live = liveDictation(controller.signal, recognize, preview, commit, fail, overload, end && { pauseMs: 1200, end })
  const feed = (count: number, amplitude = 0.2) => {
    for (let n = 0; n < count; n++) live.push(new Float32Array(1024).fill(amplitude))
  }
  return { live, controller, preview, commit, fail, recognize, feed, overload }
}

it('ends one turn only after actual silence, including across full recognition windows', async () => {
  const end = vi.fn()
  const s = session(undefined, end)
  s.feed(100, 0)
  s.feed(1)
  s.feed(40, 0)
  s.feed(190)
  s.feed(11, 0)
  expect(end).not.toHaveBeenCalled()
  s.feed(35, 0)
  expect(end).toHaveBeenCalledOnce()
  await s.live.stop()
})

it('previews speech, commits at a pause, and returns only the uncommitted tail', async () => {
  const s = session()
  s.feed(15)
  await vi.waitFor(() => expect(s.preview).toHaveBeenCalledWith('words'))
  s.feed(10, 0)
  s.feed(7)
  expect(await s.live.stop()).toBe('words')
  expect(s.commit).toHaveBeenCalledExactlyOnceWith('words')
})

it('bounds recognition windows and skips silence across a long recording', async () => {
  const s = session()
  s.feed(600, 0)
  expect(s.recognize).not.toHaveBeenCalled()
  s.feed(210)
  await s.live.stop()
  expect(s.commit).toHaveBeenCalledTimes(1)
  expect(s.recognize.mock.calls.every(([pcm]) => pcm.length <= 16000 * 12)).toBe(true)
})

it('stops at the backlog limit and drains the accepted audio', async () => {
  const s = session()
  expect(() => s.feed(562)).not.toThrow()
  expect(s.overload).toHaveBeenCalledOnce()
  expect(await s.live.stop()).toBe('words')
  expect(s.commit).toHaveBeenCalledTimes(2)
  expect(s.fail).not.toHaveBeenCalled()
})

it('coalesces slow previews and discards late results on cancellation', async () => {
  let deliver!: (value: string) => void
  const s = session(() => new Promise<string>(resolve => { deliver = resolve }))
  s.feed(90)
  await Promise.resolve()
  expect(s.recognize).toHaveBeenCalledTimes(1)
  s.controller.abort()
  deliver('late')
  await expect(s.live.stop()).rejects.toMatchObject({ name: 'AbortError' })
  expect(s.commit).not.toHaveBeenCalled()
  expect(s.preview).not.toHaveBeenCalled()
})
