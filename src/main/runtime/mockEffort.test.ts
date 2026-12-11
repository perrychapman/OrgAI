import { describe, expect, it, vi } from 'vitest'
import type { RunEvent } from '@shared/types'
import { MODEL_SWITCH_HOLD_TOKEN, MODEL_SWITCH_TOKEN, MockAdapter, mockEffortLog, type MockSession } from './mock'
import { ROOT_AGENT_ID } from './types'
import { fakeCtx, orgChart } from './testHelpers'

// F5 A2: the reference live root effort change (RuntimeSession.setEffort).

const statuses = (events: RunEvent[]): string[] => events.flatMap((e) => (e.type === 'run.status' ? [e.status] : []))
const transcripts = (events: RunEvent[]): number => events.filter((e) => e.type === 'transcript').length

async function idleSession(over: Parameters<typeof fakeCtx>[0] = {}) {
  const ctx = fakeCtx({ prompt: MODEL_SWITCH_TOKEN, autoContinue: false, ...over })
  const session = (await new MockAdapter({ script: { delayMs: 0 } }).start(ctx)) as MockSession
  await vi.waitFor(() => expect(session.settlement()).toMatchObject({ rootIdle: true, quiescent: true }))
  await vi.waitFor(() => expect(statuses(ctx.events).at(-1)).toBe('idle'))
  return { ctx, session }
}

describe('mock setEffort', () => {
  it('applies at an idle boundary from the next root turn: no turn, no transcript, grants and allow-once answers kept', async () => {
    const roles = orgChart().map((r) => (r.reportsTo === null ? { ...r, effort: 'low' as const } : r))
    const { ctx, session } = await idleSession({ roles })
    expect(session.rootTurnEfforts).toEqual(['low'])
    const before = session.settlement()
    const shown = transcripts(ctx.events)
    const once = (session as unknown as { onceAllowances: { grant: (a: string, t: string, f: string) => void; size: number } }).onceAllowances
    once.grant(ROOT_AGENT_ID, 'Bash', 'fp')
    await session.setEffort('high')
    // Nothing started and nothing was written to the conversation.
    expect(session.settlement()).toEqual(before)
    expect(transcripts(ctx.events)).toBe(shown)
    expect(session.rootTurnEfforts).toEqual(['low'])
    expect(once.size).toBe(1)
    expect(ctx.events).toContainEqual({ type: 'log', runId: ctx.run.id, level: 'info', message: mockEffortLog('high') })
    // The adapter emits no run.effort (RunManager does).
    expect(ctx.events.some((e) => e.type === 'run.effort')).toBe(false)
    await session.send('Next please')
    await vi.waitFor(() => expect(session.rootTurnEfforts).toEqual(['low', 'high']))
    expect(session.rootEffort()).toBe('high')
    await session.stop()
    await session.finished
  })

  it('refuses while a root turn runs, with a pending card, after stop and on a bridged child, without changing anything', async () => {
    let pending = 0
    const { ctx, session } = await idleSession({ pendingInteractions: () => pending })
    expect(session.rootEffort()).toBeUndefined()
    // A running turn.
    await session.send(`Hold ${MODEL_SWITCH_HOLD_TOKEN}`)
    await vi.waitFor(() => expect(statuses(ctx.events).at(-1)).toBe('running'))
    await expect(session.setEffort('high')).rejects.toThrow('idle')
    await session.interrupt()
    await vi.waitFor(() => expect(session.settlement()).toMatchObject({ rootIdle: true, quiescent: true }))
    // A pending card.
    pending = 1
    await expect(session.setEffort('high')).rejects.toThrow('decision cards')
    pending = 0
    expect(session.rootEffort()).toBeUndefined()
    expect(ctx.events.some((e) => e.type === 'log' && e.message === mockEffortLog('high'))).toBe(false)
    // The next turn still runs at the old effort.
    const turns = session.rootTurnEfforts.length
    await session.send('Go on')
    await vi.waitFor(() => expect(session.rootTurnEfforts.length).toBe(turns + 1))
    expect(session.rootTurnEfforts.at(-1)).toBeUndefined()
    await vi.waitFor(() => expect(session.settlement()).toMatchObject({ rootIdle: true, quiescent: true }))
    await session.stop()
    await session.finished
    await expect(session.setEffort('high')).rejects.toThrow('not live')
    expect(session.rootEffort()).toBeUndefined()

    const child = (await new MockAdapter({ script: { delayMs: 0 } }).start(
      fakeCtx({ prompt: 'x', autoContinue: false, bridgedChild: { agentId: 'b1', parentAgentId: ROOT_AGENT_ID, roleId: 'r-eng' } })
    )) as MockSession
    await expect(child.setEffort('high')).rejects.toThrow('Only the run root')
    await child.stop()
    await child.finished
  })
})
