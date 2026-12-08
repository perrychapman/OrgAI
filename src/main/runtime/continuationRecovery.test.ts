import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunKind, RunPlan } from '@shared/types'
import {
  ContinuationDriver,
  PROVIDER_RECOVERY_DELAYS_MS,
  PROVIDER_RECOVERY_GIVE_UP_TEXT,
  PROVIDER_RECOVERY_MAX_ATTEMPTS,
  providerRecoveryDecision,
  providerRecoverySummary,
  providerRecoveryText,
  type ContinuationHost,
  type ProviderRecoveryInput
} from './continuation'

// Provider recovery (2026-12-08): a root turn that ended on a transient provider error is tried again, bounded.

const base = (over: Partial<ProviderRecoveryInput> = {}): ProviderRecoveryInput => ({
  transient: true,
  attempts: 0,
  held: false,
  stopping: false,
  rateLimited: false,
  pendingInteractions: 0,
  compactionThrash: false,
  disposed: false,
  ...over
})

describe('providerRecoveryDecision', () => {
  it('backs off 5 s, 15 s, 45 s, 120 s over at most 4 tries, then gives up', () => {
    expect(PROVIDER_RECOVERY_MAX_ATTEMPTS).toBe(4)
    expect(PROVIDER_RECOVERY_DELAYS_MS).toEqual([5_000, 15_000, 45_000, 120_000])
    const seq = [0, 1, 2, 3].map((attempts) => providerRecoveryDecision(base({ attempts })))
    expect(seq).toEqual([
      { kind: 'retry', delayMs: 5_000, attempt: 1 },
      { kind: 'retry', delayMs: 15_000, attempt: 2 },
      { kind: 'retry', delayMs: 45_000, attempt: 3 },
      { kind: 'retry', delayMs: 120_000, attempt: 4 }
    ])
    expect(providerRecoveryDecision(base({ attempts: 4 }))).toEqual({ kind: 'give-up', reason: 'attempts' })
    expect(providerRecoveryDecision(base({ attempts: 9 }))).toEqual({ kind: 'give-up', reason: 'attempts' })
  })

  it('never retries a lasting failure, a held, stopping, usage-limited, card-waiting, thrash-stopped or disposed run', () => {
    const none = (over: Partial<ProviderRecoveryInput>) => providerRecoveryDecision(base(over)).kind
    expect(none({ transient: false })).toBe('none')
    expect(none({ held: true })).toBe('none')
    expect(none({ stopping: true })).toBe('none')
    expect(none({ rateLimited: true })).toBe('none')
    expect(none({ pendingInteractions: 1 })).toBe('none')
    expect(none({ compactionThrash: true })).toBe('none')
    expect(none({ disposed: true })).toBe('none')
    // Even with the tries used up, a blocked run is 'none' (no give-up line while the user is already needed).
    expect(none({ attempts: 4, held: true })).toBe('none')
  })

  it('uses overridden waits, repeating the last one, and ignores an empty or broken override', () => {
    expect(providerRecoveryDecision(base({ attempts: 2, delaysMs: [10, 20] }))).toEqual({ kind: 'retry', delayMs: 20, attempt: 3 })
    expect(providerRecoveryDecision(base({ delaysMs: [] }))).toEqual({ kind: 'retry', delayMs: 5_000, attempt: 1 })
    expect(providerRecoveryDecision(base({ delaysMs: [Number.NaN] }))).toEqual({ kind: 'retry', delayMs: 5_000, attempt: 1 })
  })

  it('the harness sentences are fixed OrgAI text', () => {
    expect(providerRecoveryText(2)).toBe(
      'Harness: your last turn ended because the connection to the model provider failed (attempt 2 of 4). Nothing you sent was lost on the harness side; check what you already did, then continue where you stopped.'
    )
    expect(providerRecoverySummary(3)).toBe('Retrying after a provider connection error (3 of 4).')
    expect(PROVIDER_RECOVERY_GIVE_UP_TEXT).toBe('The provider connection kept failing (4 tries), so the run is waiting. Reply to try again, or choose another model.')
  })
})

describe('ContinuationDriver provider recovery', () => {
  let current: RunPlan | undefined
  let host: ContinuationHost & { nudges: [string, string, string][]; told: string[]; logs: [string, string][]; settled: number[]; dropped: number }
  let held = { stopping: false, cards: 0, limited: false, busy: false, live: 0 }

  function makeHost(kind: RunKind = 'work', over: Partial<ContinuationHost> = {}) {
    const nudges: [string, string, string][] = []
    const told: string[] = []
    const logs: [string, string][] = []
    const settled: number[] = []
    const h = {
      kind,
      autoContinue: false,
      maxAutoContinues: 0,
      delayMs: 100,
      getPlan: () => current,
      updatePlan: vi.fn(async (p: RunPlan) => {
        current = p
      }),
      liveReports: () => held.live,
      pendingInteractions: () => held.cards,
      rateLimited: () => held.limited,
      stopping: () => held.stopping,
      orchestratorBusy: () => held.busy,
      nudge: (text: string, activity: string, summary: string) => nudges.push([text, activity, summary]),
      log: (level: 'info' | 'warn' | 'error', message: string) => logs.push([level, message]),
      tellUser: (text: string) => told.push(text),
      onSettled: (gen: number) => settled.push(gen),
      recoveryDropped: () => h.dropped++,
      nudges,
      told,
      logs,
      settled,
      dropped: 0,
      ...over
    }
    return h
  }

  beforeEach(() => {
    vi.useFakeTimers()
    current = undefined
    held = { stopping: false, cards: 0, limited: false, busy: false, live: 0 }
    host = makeHost()
  })
  afterEach(() => vi.useRealTimers())

  it('schedules the backoff sequence, is not settled while a try is pending, and sends the fixed text', async () => {
    const d = new ContinuationDriver(host)
    const waits = [5_000, 15_000, 45_000, 120_000]
    for (let i = 0; i < 4; i++) {
      const gen = i + 1
      expect(d.wouldRecover({ transient: true })).toBe(true)
      expect(d.turnFailed(gen, { transient: true })).toBe(true)
      expect(d.isSettledForTurn(gen)).toBe(false)
      await vi.advanceTimersByTimeAsync(waits[i] - 1)
      expect(host.nudges).toHaveLength(i)
      await vi.advanceTimersByTimeAsync(1)
      expect(host.nudges).toHaveLength(i + 1)
      expect(host.nudges[i]).toEqual([providerRecoveryText(i + 1), 'Retrying after a provider error…', providerRecoverySummary(i + 1)])
      // A nudge was sent: the generation stays unsettled (the retry's turn gets the next one).
      expect(d.isSettledForTurn(gen)).toBe(false)
    }
    expect(d.recoveryAttemptsSent).toBe(4)
    // The fifth failure in a row: give up, tell the user once, settle.
    expect(d.wouldRecover({ transient: true })).toBe(false)
    expect(d.turnFailed(5, { transient: true })).toBe(false)
    expect(d.isSettledForTurn(5)).toBe(true)
    expect(host.told).toEqual([PROVIDER_RECOVERY_GIVE_UP_TEXT])
    expect(host.logs.filter(([l]) => l === 'warn')).toHaveLength(1)
    // A report waking the root into another failed turn does not repeat it.
    expect(d.turnFailed(6, { transient: true })).toBe(false)
    expect(host.told).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(300_000)
    expect(host.nudges).toHaveLength(4)
  })

  it('never counts against maxAutoContinues, never touches the plan, and works with autoContinue off', async () => {
    current = { goal: 'g', steps: [{ id: 'p1', title: 'a', status: 'pending' }], status: 'active', autoContinues: 0, updatedAt: 0 }
    const d = new ContinuationDriver(host)
    d.turnFailed(1, { transient: true })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(host.nudges).toHaveLength(1)
    expect(host.updatePlan).not.toHaveBeenCalled()
    expect(current.autoContinues).toBe(0)
  })

  it('retries a run whose plan nudges are off (an assistant run) too, and live reports do not block it', async () => {
    held.live = 2
    host = makeHost('mcp-assist')
    const d = new ContinuationDriver(host)
    expect(d.turnFailed(1, { transient: true })).toBe(true)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(host.nudges).toHaveLength(1)
  })

  it('a lasting failure behaves exactly like skipTurn', () => {
    const d = new ContinuationDriver(host)
    expect(d.turnFailed(1, { transient: false })).toBe(false)
    expect(d.isSettledForTurn(1)).toBe(true)
    expect(host.settled).toEqual([1])
    expect(host.told).toEqual([])
  })

  it('an ok turn end and the user message reset the streak', async () => {
    const d = new ContinuationDriver(host)
    d.turnFailed(1, { transient: true })
    await vi.advanceTimersByTimeAsync(5_000)
    d.turnFailed(2, { transient: true })
    await vi.advanceTimersByTimeAsync(15_000)
    expect(d.recoveryAttemptsSent).toBe(2)
    d.turnEnded(3)
    expect(d.recoveryAttemptsSent).toBe(0)
    d.turnFailed(4, { transient: true })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(host.nudges.at(-1)?.[2]).toBe(providerRecoverySummary(1))
    d.turnFailed(5, { transient: true })
    await vi.advanceTimersByTimeAsync(15_000)
    expect(d.recoveryAttemptsSent).toBe(2)
    d.userMessage()
    expect(d.recoveryAttemptsSent).toBe(0)
    // userMessage also drops a pending try.
    d.turnFailed(6, { transient: true })
    d.userMessage()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(host.nudges).toHaveLength(4)
  })

  it('hold and dispose cancel a pending try and settle its generation', async () => {
    const d = new ContinuationDriver(host)
    d.turnFailed(1, { transient: true })
    d.hold()
    expect(d.isSettledForTurn(1)).toBe(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(host.nudges).toHaveLength(0)
    // Held: a failure while held schedules nothing.
    expect(d.wouldRecover({ transient: true })).toBe(false)
    expect(d.turnFailed(2, { transient: true })).toBe(false)

    const d2 = new ContinuationDriver(host)
    d2.turnFailed(1, { transient: true })
    d2.dispose()
    expect(d2.isSettledForTurn(1)).toBe(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(host.nudges).toHaveLength(0)
    expect(d2.turnFailed(2, { transient: true })).toBe(false)
  })

  it('re-checks every condition when the try is due: a card, a usage limit, stopping or a busy root drops it', async () => {
    for (const block of ['cards', 'limited', 'stopping', 'busy'] as const) {
      held = { stopping: false, cards: 0, limited: false, busy: false, live: 0 }
      host = makeHost()
      const d = new ContinuationDriver(host)
      expect(d.turnFailed(1, { transient: true })).toBe(true)
      if (block === 'cards') held.cards = 1
      else if (block === 'limited') held.limited = true
      else if (block === 'stopping') held.stopping = true
      else held.busy = true
      await vi.advanceTimersByTimeAsync(5_000)
      expect(host.nudges).toHaveLength(0)
      expect(d.isSettledForTurn(1)).toBe(true)
      expect(host.dropped).toBe(1)
      expect(d.recoveryAttemptsSent).toBe(0)
    }
  })

  it('a compaction thrash stop blocks recovery until the user replies', () => {
    host = makeHost('work', { autoContinue: true, maxAutoContinues: 5 })
    const d = new ContinuationDriver(host)
    for (let i = 0; i < 3; i++) d.compacted({ agentId: 'root', name: 'Lead' })
    expect(d.compactionStopped).toBe(true)
    expect(d.wouldRecover({ transient: true })).toBe(false)
    d.userMessage()
    expect(d.wouldRecover({ transient: true })).toBe(true)
  })
})
