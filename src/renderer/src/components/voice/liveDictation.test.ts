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

it('never learns a quieter continuation of speech as silence', async () => {
  const end = vi.fn()
  const s = session(undefined, end)
  s.feed(16)
  s.feed(30, 0.02)
  expect(end).not.toHaveBeenCalled()
  s.feed(20, 0)
  expect(end).toHaveBeenCalledOnce()
  await s.live.stop()
})

it('keeps confirmed speech over rollover directly into quiet background', async () => {
  const end = vi.fn()
  const s = session(undefined, end)
  s.feed(187)
  s.feed(20, 0.002)
  expect(end).toHaveBeenCalledOnce()
  await s.live.stop()
  expect(s.commit).toHaveBeenCalledWith('words')
})

it('ends a spoken turn despite recurring brief clicks', async () => {
  const end = vi.fn()
  const s = session(undefined, end)
  const click = new Float32Array(1024).fill(0.25, 50, 80)
  const clicks = () => {
    for (let i = 0; i < 5; i++) {
      s.live.push(click)
      s.feed(8, 0)
    }
  }
  clicks()
  expect(s.recognize).not.toHaveBeenCalled()
  s.feed(10)
  clicks()
  expect(end).toHaveBeenCalledOnce()
  await s.live.stop()
})

it('retains nonuniform soft speech at startup and after a full window', async () => {
  const end = vi.fn()
  const s = session(undefined, end)
  const soft = new Float32Array(1024).fill(0.003).fill(0.025, 0, 128)
  for (let i = 0; i < 187; i++) s.live.push(soft)
  await vi.waitFor(() => expect(s.recognize).toHaveBeenCalled())
  for (let i = 0; i < 30; i++) s.live.push(soft)
  expect(end).not.toHaveBeenCalled()
  s.feed(20, 0)
  expect(end).toHaveBeenCalledOnce()
  expect(await s.live.stop()).toBe('words')
  expect(s.commit).toHaveBeenCalledWith('words')
})

it('keeps quiet speech from the first frame', async () => {
  const end = vi.fn()
  const s = session(undefined, end)
  s.feed(45, 0.02)
  expect(end).not.toHaveBeenCalled()
  s.feed(20, 0.002)
  expect(end).toHaveBeenCalledOnce()
  expect(await s.live.stop()).toBe('words')
})

it('keeps an isolated click and captions out of a draft and final turn', async () => {
  const s = session(async () => '(upbeat music) [BLANK_AUDIO]')
  s.feed(1, 0.6)
  s.feed(20, 0)
  expect(s.recognize).not.toHaveBeenCalled()
  s.feed(14)
  s.feed(15, 0)
  s.feed(5)
  expect(await s.live.stop()).toBe('')
  expect(s.commit).not.toHaveBeenCalled()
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
