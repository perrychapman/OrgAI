import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DRAFT_TIMEOUT_MS } from '../shared/types'
import { DRAFT_BUSY, DRAFT_STOPPED, DRAFT_TIMED_OUT, DraftCalls } from './drafts'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** A call that settles when the test says so, or rejects with `cause` when its signal is aborted. */
function hanging<T>(): { fn: (s: AbortSignal) => Promise<T>; resolve: (v: T) => void; signal: () => AbortSignal | undefined } {
  let signal: AbortSignal | undefined
  let resolve!: (v: T) => void
  const fn = (s: AbortSignal): Promise<T> => {
    signal = s
    return new Promise<T>((res, rej) => {
      resolve = res
      s.addEventListener('abort', () => rej(new Error('provider said: 429 secret')))
    })
  }
  return { fn, resolve: (v) => resolve(v), signal: () => signal }
}

describe('DraftCalls.run', () => {
  it('resolves with the call result and cleans up', async () => {
    const d = new DraftCalls()
    await expect(d.run('schedule', 'req_1', async () => 'ok')).resolves.toBe('ok')
    expect(d.active).toBe(0)
    // The same id and kind are free again.
    await expect(d.run('schedule', 'req_1', async () => 'again')).resolves.toBe('again')
  })

  it('takes no request id (then it cannot be cancelled)', async () => {
    const d = new DraftCalls()
    const h = hanging<string>()
    const p = d.run('todos', undefined, h.fn)
    expect(d.cancel('anything')).toBe(false)
    h.resolve('done')
    await expect(p).resolves.toBe('done')
  })

  it('refuses an invalid request id before calling fn', async () => {
    const d = new DraftCalls()
    const fn = vi.fn(async () => 'x')
    for (const bad of ['', 'a b', 'x'.repeat(65), 'ü', '../x', 42, {}, ['a']]) {
      await expect(d.run('schedule', bad, fn)).rejects.toThrow('Invalid request id')
    }
    expect(fn).not.toHaveBeenCalled()
    expect(d.active).toBe(0)
  })

  it('accepts the 64-character id', async () => {
    const d = new DraftCalls()
    await expect(d.run('schedule', 'a'.repeat(64), async () => 1)).resolves.toBe(1)
  })

  it('allows one call per kind and refuses a second of the same kind, but not another kind', async () => {
    const d = new DraftCalls()
    const first = hanging<string>()
    const p1 = d.run('schedule', 'one', first.fn)
    const fn = vi.fn(async () => 'x')
    await expect(d.run('schedule', 'two', fn)).rejects.toThrow(DRAFT_BUSY)
    await expect(d.run('schedule', undefined, fn)).rejects.toThrow(DRAFT_BUSY)
    expect(fn).not.toHaveBeenCalled()
    const other = hanging<string>()
    const p2 = d.run('todos', 'two', other.fn)
    expect(d.active).toBe(2)
    first.resolve('a')
    other.resolve('b')
    await expect(p1).resolves.toBe('a')
    await expect(p2).resolves.toBe('b')
    expect(d.active).toBe(0)
    await expect(d.run('schedule', undefined, fn)).resolves.toBe('x')
  })

  it('refuses a request id already in use, even for another kind', async () => {
    const d = new DraftCalls()
    const h = hanging<string>()
    const p = d.run('schedule', 'same', h.fn)
    await expect(d.run('todos', 'same', async () => 'x')).rejects.toThrow('That request id is already in use.')
    h.resolve('ok')
    await p
  })

  it('stops after DRAFT_TIMEOUT_MS: aborts the signal and rejects with the fixed sentence, never the provider text', async () => {
    const d = new DraftCalls()
    const h = hanging<string>()
    const p = d.run('schedule', 'slow', h.fn)
    const seen = p.catch((e: Error) => e)
    await vi.advanceTimersByTimeAsync(DRAFT_TIMEOUT_MS - 1)
    expect(h.signal()!.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(h.signal()!.aborted).toBe(true)
    expect(((await seen) as Error).message).toBe(DRAFT_TIMED_OUT)
    expect(d.active).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects at the timeout even when fn ignores the signal', async () => {
    const d = new DraftCalls(1000)
    const p = d.run('todos', undefined, () => new Promise<string>(() => {}))
    const seen = p.catch((e: Error) => e)
    await vi.advanceTimersByTimeAsync(1000)
    expect(((await seen) as Error).message).toBe(DRAFT_TIMED_OUT)
    expect(d.active).toBe(0)
  })

  it('clears the timer when the call finishes first', async () => {
    const d = new DraftCalls()
    await d.run('schedule', undefined, async () => 'fast')
    expect(vi.getTimerCount()).toBe(0)
  })

  it("passes fn's own rejection through when nothing aborted it", async () => {
    const d = new DraftCalls()
    await expect(
      d.run('schedule', undefined, async () => {
        throw new Error('This project reached its daily spending limit of $5.')
      })
    ).rejects.toThrow('This project reached its daily spending limit')
    expect(d.active).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('DraftCalls.cancel', () => {
  it('aborts the call by its request id: it rejects "Stopped." and the slot is free', async () => {
    const d = new DraftCalls()
    const h = hanging<string>()
    const p = d.run('schedule', 'stop-me', h.fn)
    const seen = p.catch((e: Error) => e)
    expect(d.cancel('stop-me')).toBe(true)
    expect(h.signal()!.aborted).toBe(true)
    expect(((await seen) as Error).message).toBe(DRAFT_STOPPED)
    expect(d.active).toBe(0)
    expect(d.cancel('stop-me')).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    await expect(d.run('schedule', 'stop-me', async () => 'next')).resolves.toBe('next')
  })

  it('answers false for an unknown, finished or invalid id, and never throws', async () => {
    const d = new DraftCalls()
    expect(d.cancel('nothing')).toBe(false)
    expect(d.cancel(undefined)).toBe(false)
    expect(d.cancel({})).toBe(false)
    expect(d.cancel('bad id!')).toBe(false)
    await d.run('schedule', 'done', async () => 1)
    expect(d.cancel('done')).toBe(false)
  })

  it('only stops the call it names', async () => {
    const d = new DraftCalls()
    const a = hanging<string>()
    const b = hanging<string>()
    const pa = d.run('schedule', 'a', a.fn)
    const pb = d.run('todos', 'b', b.fn)
    const seenA = pa.catch((e: Error) => e)
    expect(d.cancel('a')).toBe(true)
    expect(b.signal()!.aborted).toBe(false)
    expect(((await seenA) as Error).message).toBe(DRAFT_STOPPED)
    b.resolve('fine')
    await expect(pb).resolves.toBe('fine')
  })
})
