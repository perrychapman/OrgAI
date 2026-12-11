import { DRAFT_TIMEOUT_MS } from '../shared/types'

/**
 * App redesign F5 A3 / A5: the bookkeeping of one-shot drafts (schedule drafts, to-do break-downs). At most one call per
 * kind is in flight; each can be named by a caller-chosen request id and stopped; each stops by itself after
 * DRAFT_TIMEOUT_MS. Pure of Electron: overhaulIpc.ts owns an instance. The sentences are the ones the window shows.
 */

export type DraftKind = 'schedule' | 'todos'

export const DRAFT_BUSY = 'A draft is already being made. Wait for it, or stop it.'
export const DRAFT_TIMED_OUT = 'The draft took too long. Try again.'
export const DRAFT_STOPPED = 'Stopped.'

const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/

interface Flight {
  kind: DraftKind
  requestId: string | undefined
  controller: AbortController
  /** Why the signal was aborted; read when fn settles. */
  reason: 'timeout' | 'cancel' | undefined
}

export class DraftCalls {
  private flights = new Set<Flight>()

  constructor(private timeoutMs: number = DRAFT_TIMEOUT_MS) {}

  /** Calls in flight (tests). */
  get active(): number {
    return this.flights.size
  }

  /**
   * Run `fn` as the one draft of its kind. Refuses (before fn is called) a request id that is not 1..64 of [A-Za-z0-9_-] or is
   * already in use, and a second draft of the same kind. `fn` gets the signal that the timeout and cancel() abort; whatever it
   * rejects with after an abort is replaced by the timeout or "Stopped." sentence.
   */
  async run<T>(kind: DraftKind, requestId: unknown, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    let id: string | undefined
    if (requestId !== undefined && requestId !== null) {
      if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) throw new Error('Invalid request id')
      id = requestId
    }
    for (const f of this.flights) {
      if (id !== undefined && f.requestId === id) throw new Error('That request id is already in use.')
    }
    for (const f of this.flights) if (f.kind === kind) throw new Error(DRAFT_BUSY)
    const flight: Flight = { kind, requestId: id, controller: new AbortController(), reason: undefined }
    this.flights.add(flight)
    const timer = setTimeout(() => {
      flight.reason ??= 'timeout'
      flight.controller.abort()
    }, this.timeoutMs)
    const aborted = new Promise<never>((_, reject) => {
      flight.controller.signal.addEventListener('abort', () => reject(new Error(flight.reason === 'timeout' ? DRAFT_TIMED_OUT : DRAFT_STOPPED)), { once: true })
    })
    // The race below handles a rejection; this keeps a late one from being reported as unhandled.
    aborted.catch(() => {})
    try {
      return await Promise.race([fn(flight.controller.signal), aborted])
    } catch (e) {
      if (flight.controller.signal.aborted) throw new Error(flight.reason === 'timeout' ? DRAFT_TIMED_OUT : DRAFT_STOPPED)
      throw e
    } finally {
      clearTimeout(timer)
      this.flights.delete(flight)
    }
  }

  /** Stop the draft with this request id. false when none is running (or the id is not a valid one). */
  cancel(requestId: unknown): boolean {
    if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) return false
    for (const f of this.flights) {
      if (f.requestId === requestId) {
        f.reason ??= 'cancel'
        f.controller.abort()
        return true
      }
    }
    return false
  }
}
