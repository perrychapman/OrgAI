import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project, RunRecord, RunSummary, SessionLoopSnapshot, SpecialistPhase, StartRunInput } from '@shared/types'

const summary: RunSummary = {
  id: 'r1', projectId: 'p1', kind: 'work', prompt: 'Look ahead', status: 'idle', startedAt: 1, totalCostUsd: 0
}

function loop(phase: SpecialistPhase): SessionLoopSnapshot {
  return {
    specialists: [{
      id: 's1', name: 'Dependency specialist', role: 'reviewer', objective: 'Check the impact',
      check: 'Find affected callers', phase, waitingOn: [], attempts: 1, revision: 1, updatedAt: 1
    }],
    methods: 0,
    reuses: 0
  }
}

const record: RunRecord = { summary, agents: {}, transcript: [], logs: [], sessionLoop: loop('preparing') }
const api = {
  runs: {
    start: vi.fn(async (_input: StartRunInput) => summary),
    get: vi.fn(async (_runId: string): Promise<RunRecord> => record),
    listLive: vi.fn(async () => [summary])
  }
}
vi.stubGlobal('window', {
  orgai: api, dispatchEvent: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), location: { hash: '' }
})
vi.stubGlobal('Event', class {})
vi.stubGlobal('requestAnimationFrame', () => 0)

const { useAppStore } = await import('./useAppStore')

describe('session loop renderer state', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState({
      projects: [{ id: 'p1' } as Project], selectedProjectId: 'p1', runs: {},
      historyByProject: {}, unreadByRun: {}, activeRunByProject: {}
    })
  })

  it('hydrates the snapshot from a record and replaces it with the next event', async () => {
    await useAppStore.getState().loadLiveRuns()
    expect(useAppStore.getState().runs.r1.sessionLoop).toEqual(record.sessionLoop)
    const next = loop('checking')
    useAppStore.getState().handleEvent({ type: 'run.loop', runId: 'r1', loop: next })
    expect(useAppStore.getState().runs.r1.sessionLoop).toEqual(next)
  })

  it('keeps a live snapshot when the earlier run record arrives after its event', async () => {
    const next = loop('checking')
    useAppStore.getState().handleEvent({ type: 'run.loop', runId: 'r1', loop: next })
    await vi.waitFor(() => expect(useAppStore.getState().runs.r1.summary.projectId).toBe('p1'))
    expect(useAppStore.getState().runs.r1.sessionLoop).toEqual(next)
  })

  it('sends a proactive override only on explicit opt-out and keeps the other per-run choices', async () => {
    await useAppStore.getState().startRun('Look ahead')
    expect(api.runs.start.mock.calls[0][0]).not.toHaveProperty('overrides')
    await useAppStore.getState().startRun('Use the existing team only', { proactive: false, extraVerification: true })
    expect(api.runs.start.mock.calls[1][0].overrides).toEqual({ proactive: false, extraVerification: true })
  })
})
