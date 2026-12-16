import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImageAttachment, Project } from '@shared/types'

vi.stubGlobal('window', { orgai: {}, dispatchEvent: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() })
vi.stubGlobal('Event', class {})
vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
  cb()
  return 0
})

// The Enter hold is Composer's module state: spy on the call itself.
const hold = vi.fn()
vi.mock('../Composer', () => ({ holdEnterAfterHandoff: hold, HANDOFF_ENTER_HOLD_MS: 600 }))

const { useAppStore } = await import('../../store/useAppStore')
const { startRunWithDefaults, StartRefused, isStarting } = await import('./startRun')

const project = (over: Partial<Project> = {}): Project =>
  ({
    id: 'p1',
    name: 'Harbor',
    path: '/tmp/harbor',
    kind: 'code',
    provider: { id: 'mock' },
    roles: [{ id: 'root', name: 'Orchestrator', reportsTo: null, color: '#888888', model: 'everyday' }],
    permissionMode: 'default',
    createdAt: new Date(0).toISOString(),
    ...over
  }) as unknown as Project

const img = { mediaType: 'image/png', data: 'x', name: 'a.png' } as unknown as ImageAttachment

beforeEach(() => {
  useAppStore.setState({ projects: [project()], selectedProjectId: 'p1', activeRunByProject: {} })
})

describe('startRunWithDefaults (Project.md 5.1)', () => {
  it('passes the text and images and no override at all: main applies the project defaults and caps', async () => {
    const calls: unknown[][] = []
    const start = vi.fn(async (prompt: string, opts: object) => {
      calls.push([prompt, opts])
      useAppStore.setState({ activeRunByProject: { p1: 'run-1' } })
    })
    const id = await startRunWithDefaults('p1', '  Fix the tests  ', [img], { start })
    expect(id).toBe('run-1')
    expect(calls).toEqual([['Fix the tests', { images: [img] }]])
    const opts = calls[0]![1] as Record<string, unknown>
    for (const key of ['modelSelection', 'effort', 'permissionMode', 'excludeRoleIds', 'maxBudgetUsd', 'planning', 'goal', 'scaffold']) expect(opts).not.toHaveProperty(key)
  })
  it('passes the displayed provider as a precondition for an Ask run', async () => {
    const start = vi.fn(async () => undefined)
    const preview = { expectedRunProvider: 'openai', expectedProjectConnection: 'anthropic' } as const
    await startRunWithDefaults('p1', 'Check', undefined, { ask: true, start, preview })
    expect(start).toHaveBeenCalledWith('Check', { ...preview, team: 'single' })
  })
  it('One assistant mode asks for a single-assistant run and nothing else', async () => {
    const start = vi.fn(async () => undefined)
    await startRunWithDefaults('p1', 'What changed?', undefined, { ask: true, start })
    expect(start).toHaveBeenCalledWith('What changed?', { team: 'single' })
  })
  it('refuses empty text, an assistant, another project and setup pending without calling main', async () => {
    const start = vi.fn(async () => undefined)
    await expect(startRunWithDefaults('p1', '   ', undefined, { start })).rejects.toBeInstanceOf(StartRefused)
    await expect(startRunWithDefaults('__chat__', 'hi', undefined, { start })).rejects.toBeInstanceOf(StartRefused)
    useAppStore.setState({ selectedProjectId: 'p2' })
    await expect(startRunWithDefaults('p1', 'go', undefined, { start })).rejects.toBeInstanceOf(StartRefused)
    useAppStore.setState({ selectedProjectId: 'p1', projects: [project({ setup: { state: 'pending', kind: 'existing' } as unknown as Project['setup'] })] })
    await expect(startRunWithDefaults('p1', 'go', undefined, { start })).rejects.toBeInstanceOf(StartRefused)
    expect(start).not.toHaveBeenCalled()
  })
  it("rethrows main's refusal unchanged (the box shows it; the caller keeps the draft) and frees the project", async () => {
    const refusal = new Error('This project reached its daily spending limit of $5.00. It counts from zero again when the day ends, or you can raise the limit in Settings.')
    const start = vi.fn(async () => {
      throw refusal
    })
    await expect(startRunWithDefaults('p1', 'go', undefined, { start })).rejects.toBe(refusal)
    expect(isStarting('p1')).toBe(false)
  })
  it('starts one run for a double press: the second call while the first is in flight starts nothing', async () => {
    let release: () => void = () => undefined
    const start = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
    )
    const first = startRunWithDefaults('p1', 'go', undefined, { start })
    expect(isStarting('p1')).toBe(true)
    // Refused (not dropped), so the box keeps its draft and says why.
    await expect(startRunWithDefaults('p1', 'go', undefined, { start })).rejects.toBeInstanceOf(StartRefused)
    release()
    await first
    expect(start).toHaveBeenCalledTimes(1)
    expect(isStarting('p1')).toBe(false)
  })
  it('holds Enter after a start (a held key cannot send into the Live composer), and not after a refusal', async () => {
    hold.mockClear()
    await startRunWithDefaults('p1', 'go', undefined, { start: async () => undefined })
    expect(hold).toHaveBeenCalledTimes(1)
    hold.mockClear()
    await expect(startRunWithDefaults('p1', 'go', undefined, { start: async () => Promise.reject(new Error('refused')) })).rejects.toThrow('refused')
    expect(hold).not.toHaveBeenCalled()
  })
})
