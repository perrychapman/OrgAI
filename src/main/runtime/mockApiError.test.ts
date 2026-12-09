import { describe, expect, it, vi } from 'vitest'
import type { RunEvent } from '@shared/types'
import { API_ERROR_ALWAYS_TOKEN, API_ERROR_TOKEN, MOCK_API_ERROR_TEXT, MockAdapter, type MockSession } from './mock'
import { PROVIDER_RECOVERY_GIVE_UP_TEXT, providerRecoverySummary } from './continuation'
import { ROOT_AGENT_ID, type RootTurnEnd, type RuntimeContext } from './types'
import { fakeCtx, runSummary } from './testHelpers'

// Provider recovery markers on the mock adapter (the reference adapter). Token-free.

function start(prompt: string, over: Partial<RuntimeContext> = {}) {
  const ends: RootTurnEnd[] = []
  const base = fakeCtx({ prompt, autoContinue: false, continuationDelayMs: 5, providerRecoveryDelaysMs: [5], ...over })
  const ctx = Object.assign(base, { onRootTurnEnded: (e: RootTurnEnd) => ends.push(e) })
  const adapter = new MockAdapter({ script: { delayMs: 0 } })
  const sessionP = adapter.start(ctx) as Promise<MockSession>
  return { ctx, sessionP, ends }
}

const harnessRows = (events: RunEvent[]) =>
  events.flatMap((e) => (e.type === 'transcript' && e.entry.source === 'harness' && e.entry.block.kind === 'system' ? [e.entry.block.text] : []))
const rootState = (events: RunEvent[]) =>
  events.filter((e): e is Extract<RunEvent, { type: 'agent.upsert' }> => e.type === 'agent.upsert' && e.agent.id === ROOT_AGENT_ID).at(-1)!.agent

describe('mock provider recovery markers', () => {
  it('[mock:api-error]: the first turn fails as a transient API error, the harness retries once, the retry turn ends ok', async () => {
    const { ctx, sessionP, ends } = start(`Do it ${API_ERROR_TOKEN}`)
    const session = await sessionP
    await vi.waitFor(() => expect(ends).toHaveLength(2))
    expect(ends[0]).toEqual({ turnGen: 1, ok: false, errorSubtype: 'api_error', apiError: true, retrying: true })
    expect(ends[1]).toEqual({ turnGen: 2, ok: true })
    expect(session.harnessMessages).toHaveLength(1)
    expect(session.harnessMessages[0]).toContain('attempt 1 of 4')
    expect(session.harnessMessages[0]).not.toContain('ECONNRESET')
    expect(harnessRows(ctx.events)).toContain(providerRecoverySummary(1))
    // The provider's words stay in the root's own transcript only.
    expect(ctx.events.some((e) => e.type === 'transcript' && e.entry.block.kind === 'text' && e.entry.block.text === MOCK_API_ERROR_TEXT)).toBe(true)
    expect(rootState(ctx.events).state).toBe('idle')
    await session.stop()
    await session.finished
  })

  it('[mock:api-error-always]: four retries, then one give-up line; the turn settles and the root shows the failure', async () => {
    const { ctx, sessionP, ends } = start(`Do it ${API_ERROR_ALWAYS_TOKEN}`)
    const session = await sessionP
    await vi.waitFor(() => expect(ends).toHaveLength(5))
    await vi.waitFor(() => expect(session.settlement()).toMatchObject({ rootTurnGen: 5, continuationSettled: true }))
    expect(ends.map((e) => !!e.retrying)).toEqual([true, true, true, true, false])
    expect(ends.every((e) => e.apiError === true && e.ok === false)).toBe(true)
    expect(harnessRows(ctx.events).filter((t) => t === PROVIDER_RECOVERY_GIVE_UP_TEXT)).toHaveLength(1)
    expect(rootState(ctx.events)).toMatchObject({ state: 'error', activity: 'Provider connection failed' })
    await new Promise((r) => setTimeout(r, 30))
    expect(ends).toHaveLength(5)
    // "Reply to try again": the user's message starts a new streak (the marker still fails it, and it is retried again).
    await session.send('try again')
    await vi.waitFor(() => expect(ends).toHaveLength(10))
    expect(ends.slice(5).map((e) => !!e.retrying)).toEqual([true, true, true, true, false])
    // One give-up line per streak.
    await vi.waitFor(() => expect(harnessRows(ctx.events).filter((t) => t === PROVIDER_RECOVERY_GIVE_UP_TEXT)).toHaveLength(2))
    await session.stop()
    await session.finished
  })

  it('works on a run whose plan nudges are off (an MCP assistant run)', async () => {
    const { sessionP, ends } = start(`Help ${API_ERROR_TOKEN}`, { run: runSummary({ kind: 'mcp-assist' }) })
    const session = await sessionP
    await vi.waitFor(() => expect(ends.length).toBeGreaterThanOrEqual(2))
    expect(ends[0]).toMatchObject({ apiError: true, retrying: true })
    expect(ends[1]).toMatchObject({ turnGen: 2, ok: true })
    await session.stop()
    await session.finished
  })
})
