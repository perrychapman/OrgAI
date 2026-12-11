import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project, ProviderId, ProviderModel } from '@shared/types'
import { QUICK_PROJECT_ID } from '@shared/types'
import { RunManager, type RunManagerOptions } from './runManager'
import { RunStore } from '../store/runs'
import type { SetupService } from '../setup/service'
import type { CompletionInput, RuntimeAdapter } from './types'
import { project as makeProject, role } from './testHelpers'

const warn = vi.fn()
vi.mock('../log', () => ({ logRunEvent: () => {}, logPermission: () => {}, log: { debug: () => {}, info: () => {}, warn: (m: string) => warn(m), error: () => {} } }))

// App redesign F5 A3 / A5: RunManager.completeCapped, the spend-capped one-shot behind the schedule draft and the to-do
// break-down. Fake adapters only (no tokens): what refuses before the adapter is called, how the cost is worked out and
// that provider text never reaches the caller.

let dir: string
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-capped-')))
  warn.mockClear()
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const model = (id: string): ProviderModel => ({ id, label: id, connection: 'anthropic', family: 'claude', adapter: 'claude', source: 'builtin' })
const CATALOG: ProviderModel[] = [model('claude-sonnet-4-5'), model('mystery-model')]

type Usage = Parameters<NonNullable<CompletionInput['onUsage']>>[0]

/** `usage`: what the fake adapter reports through onUsage (nothing when undefined). `fail`: the call throws it. */
function rig(adapterId: ProviderId, behave: { usage?: Usage; fail?: Error; failAfterUsage?: Error; text?: string } = {}, extra: RunManagerOptions = {}) {
  const calls: CompletionInput[] = []
  const adapter: RuntimeAdapter = {
    id: adapterId,
    complete: async (input) => {
      calls.push(input)
      if (behave.fail) throw behave.fail
      if (behave.usage) input.onUsage?.(behave.usage)
      if (behave.failAfterUsage) throw behave.failAfterUsage
      return behave.text ?? 'answer'
    },
    start: async () => {
      throw new Error('completeCapped never starts a run')
    }
  }
  const setup = { applyProposal: vi.fn(), markScaffolded: vi.fn(), markArchitectureUpdated: vi.fn(), hiddenContext: vi.fn(() => ''), complete: vi.fn() } as unknown as SetupService
  const store = new RunStore(join(dir, 'data'))
  const m = new RunManager({ [adapterId]: adapter }, () => {}, store, setup, () => 100, { dataDir: join(dir, 'data'), catalog: () => CATALOG, ...extra })
  return { m, store, calls }
}

const folder = (): string => {
  const p = join(dir, 'work')
  mkdirSync(p, { recursive: true })
  return p
}

/** A Claude project whose everyday-tier role names the model that answers. */
const team = (everydayModel: string | undefined, over: Partial<Project> = {}): Project => {
  const p = makeProject({ id: 'p1', path: folder(), provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' } }, ...over })
  p.roles = [role({ id: 'r-lead', slug: 'lead', name: 'Lead', model: everydayModel ?? 'inherit', ...(everydayModel ? { tier: 'everyday' as const } : {}) })]
  return p
}

const INPUT = { system: 's', prompt: 'p', kind: 'schedule-draft', tier: 'everyday' } as const
const NO_PRICE = (m: string): string => `This project has a spending limit, but ${m} has no known price, so the limit cannot be enforced. Set a model price in Settings or remove the limit.`
const tokens = (input: number, output: number) => ({ input, output, cacheRead: 0, cacheWrite: 0 })

describe('completeCapped refusals (the adapter is never called)', () => {
  it('refuses with the cap sentence when the daily cap is reached', async () => {
    const p = team('claude-sonnet-4-5', { maxDailyUsd: 5 })
    const r = rig('claude', {}, { resolveProject: () => p })
    r.store.upsert({ id: 'prev', projectId: p.id, kind: 'work', prompt: 'x', status: 'finished', startedAt: Date.now(), totalCostUsd: 9, usage: { costUsd: 9, costSource: 'computed' } } as never)
    await expect(r.m.completeCapped(p, INPUT)).rejects.toThrow(/This project reached its daily spending limit of \$5/)
    expect(r.calls).toEqual([])
  })

  it('refuses when the monthly cap is reached', async () => {
    const p = team('claude-sonnet-4-5', { maxMonthlyUsd: 5 })
    const r = rig('claude', {}, { resolveProject: () => p })
    r.store.upsert({ id: 'prev', projectId: p.id, kind: 'work', prompt: 'x', status: 'finished', startedAt: Date.now(), totalCostUsd: 9, usage: { costUsd: 9, costSource: 'computed' } } as never)
    await expect(r.m.completeCapped(p, INPUT)).rejects.toThrow(/monthly spending limit/)
    expect(r.calls).toEqual([])
  })

  it('answers while the caps are not reached', async () => {
    const p = team('claude-sonnet-4-5', { maxDailyUsd: 5, maxMonthlyUsd: 50 })
    const r = rig('claude', {}, { resolveProject: () => p })
    await expect(r.m.completeCapped(p, INPUT)).resolves.toMatchObject({ text: 'answer', model: 'claude-sonnet-4-5' })
    expect(r.calls).toHaveLength(1)
  })

  it('refuses an unpriced model under a daily, a monthly and a per-run cap', async () => {
    for (const cap of [{ maxDailyUsd: 5 }, { maxMonthlyUsd: 50 }, { maxBudgetUsd: 1 }]) {
      const p = team('mystery-model', cap)
      const r = rig('claude', {}, { resolveProject: () => p })
      await expect(r.m.completeCapped(p, INPUT)).rejects.toThrow(NO_PRICE('mystery-model'))
      expect(r.calls).toEqual([])
    }
  })

  it('refuses an unresolved model (the adapter default) under a cap, naming it', async () => {
    const p = team(undefined, { maxDailyUsd: 5 })
    const r = rig('claude', {}, { resolveProject: () => p })
    await expect(r.m.completeCapped(p, INPUT)).rejects.toThrow(NO_PRICE('its default model'))
    expect(r.calls).toEqual([])
  })

  it('answers with an unpriced or unresolved model when the project has no limit', async () => {
    const p = team('mystery-model')
    const r = rig('claude', {}, { resolveProject: () => p })
    await expect(r.m.completeCapped(p, INPUT)).resolves.toMatchObject({ model: 'mystery-model', costUsd: null })
    const q = team(undefined)
    const r2 = rig('claude', {}, { resolveProject: () => q })
    await expect(r2.m.completeCapped(q, INPUT)).resolves.toMatchObject({ text: 'answer' })
  })

  it('exempts the mock adapter from the price rule', async () => {
    const p = makeProject({ id: 'p1', path: folder(), maxDailyUsd: 5 })
    const r = rig('mock', {}, { resolveProject: () => p })
    await expect(r.m.completeCapped(p, INPUT)).resolves.toMatchObject({ text: 'answer' })
    expect(r.calls).toHaveLength(1)
  })

  it('refuses the harness and skills projects, and refuses while quitting', async () => {
    const r = rig('mock')
    for (const id of ['harness', 'skills']) {
      await expect(r.m.completeCapped(makeProject({ id, path: folder() }), INPUT)).rejects.toThrow(/no model connection/)
    }
    expect(r.calls).toEqual([])
    Reflect.set(r.m, 'quitting', true)
    await expect(r.m.completeCapped(makeProject({ id: 'p1', path: folder() }), INPUT)).rejects.toThrow(/quitting/)
    expect(r.calls).toEqual([])
  })

  it('gives Chat no daily or monthly cap (its project is built by quickProject)', async () => {
    const chat = { ...team('mystery-model', { maxDailyUsd: 0.01, maxMonthlyUsd: 0.01 }), id: QUICK_PROJECT_ID }
    const r = rig('claude', {}, { resolveProject: () => ({ ...chat, id: 'someone-else' }) })
    r.store.upsert({ id: 'prev', projectId: QUICK_PROJECT_ID, kind: 'work', prompt: 'x', status: 'finished', startedAt: Date.now(), totalCostUsd: 99, usage: { costUsd: 99, costSource: 'computed' } } as never)
    await expect(r.m.completeCapped(chat, INPUT)).resolves.toMatchObject({ text: 'answer', model: 'mystery-model' })
    expect(r.calls).toHaveLength(1)
  })
})

describe('completeCapped cost', () => {
  const p = (): Project => team('claude-sonnet-4-5', { maxDailyUsd: 5 })

  it('takes the adapter-reported cost when it is finite and above zero', async () => {
    const proj = p()
    const r = rig('claude', { usage: { tokens: tokens(1000, 500), costUsd: 0.25, model: 'claude-sonnet-4-5' } }, { resolveProject: () => proj })
    await expect(r.m.completeCapped(proj, INPUT)).resolves.toEqual({ text: 'answer', model: 'claude-sonnet-4-5', costUsd: 0.25 })
  })

  it('prices the tokens with the price table when the adapter reports no cost', async () => {
    const proj = p()
    for (const costUsd of [undefined, 0, Number.NaN]) {
      const r = rig('claude', { usage: { tokens: tokens(1000, 500), ...(costUsd !== undefined ? { costUsd } : {}) } }, { resolveProject: () => proj })
      const out = await r.m.completeCapped(proj, INPUT)
      // claude-sonnet-4-5: $3 per million input, $15 per million output.
      expect(out.costUsd).toBeCloseTo(1000 * 3e-6 + 500 * 15e-6, 9)
    }
  })

  it('answers null (never 0) when nothing is reported, tokens are zero or the model has no price', async () => {
    const proj = p()
    const none = rig('claude', {}, { resolveProject: () => proj })
    expect((await none.m.completeCapped(proj, INPUT)).costUsd).toBeNull()
    const zero = rig('claude', { usage: { tokens: tokens(0, 0), costUsd: 0 } }, { resolveProject: () => proj })
    expect((await zero.m.completeCapped(proj, INPUT)).costUsd).toBeNull()
    const free = team('mystery-model')
    const unpriced = rig('claude', { usage: { tokens: tokens(10, 10) } }, { resolveProject: () => free })
    expect((await unpriced.m.completeCapped(free, INPUT)).costUsd).toBeNull()
  })

  it("still forwards the caller's onUsage and signal", async () => {
    const proj = p()
    const onUsage = vi.fn()
    const signal = new AbortController().signal
    const r = rig('claude', { usage: { tokens: tokens(1, 1), costUsd: 0.5 } }, { resolveProject: () => proj })
    await r.m.completeCapped(proj, { ...INPUT, onUsage, signal })
    expect(onUsage).toHaveBeenCalledOnce()
    expect(r.calls[0]).toMatchObject({ kind: 'schedule-draft', model: 'claude-sonnet-4-5', cwd: proj.path })
    expect(r.calls[0].signal).toBeInstanceOf(AbortSignal)
  })

  it("aborts the adapter's signal on the caller's stop and on quit (review L5)", async () => {
    const proj = p()
    for (const how of ['caller', 'quit'] as const) {
      let seen: AbortSignal | undefined
      const ac = new AbortController()
      const r = rig('claude', {}, { resolveProject: () => proj })
      const adapter = Reflect.get(r.m, 'adapters') as Record<string, RuntimeAdapter>
      adapter.claude.complete = (input) =>
        new Promise((_, reject) => {
          seen = input.signal
          input.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        })
      const call = r.m.completeCapped(proj, { ...INPUT, signal: ac.signal })
      await Promise.resolve()
      if (how === 'caller') ac.abort()
      else r.m.markQuit()
      await expect(call).rejects.toThrow(/^Stopped\.$/)
      expect(seen?.aborted).toBe(true)
    }
  })
})

describe('completeCapped spend counts toward the caps (F5 A3 / A5 review)', () => {
  it('adds each priced draft to the daily total until the cap refuses the next one', async () => {
    const proj = team('claude-sonnet-4-5', { maxDailyUsd: 1 })
    const r = rig('claude', { usage: { tokens: tokens(1, 1), costUsd: 0.6, model: 'claude-sonnet-4-5' } }, { resolveProject: () => proj })
    await r.m.completeCapped(proj, INPUT)
    expect(r.m.helperSpendOf(proj.id)).toEqual([{ at: expect.any(Number), usd: 0.6 }])
    await r.m.completeCapped(proj, INPUT)
    // 1.2 spent against a $1 daily cap: the third draft is refused before the adapter is called.
    await expect(r.m.completeCapped(proj, INPUT)).rejects.toThrow(/daily spending limit of \$1/)
    expect(r.calls).toHaveLength(2)
  })

  it('keeps counting after a restart (a new RunManager on the same data folder)', async () => {
    const proj = team('claude-sonnet-4-5', { maxDailyUsd: 1 })
    const r = rig('claude', { usage: { tokens: tokens(1, 1), costUsd: 1.2 } }, { resolveProject: () => proj })
    await r.m.completeCapped(proj, INPUT)
    const again = rig('claude', {}, { resolveProject: () => proj })
    await expect(again.m.completeCapped(proj, INPUT)).rejects.toThrow(/daily spending limit of \$1/)
    expect(again.calls).toEqual([])
  })

  it('counts a call that failed after the provider reported usage', async () => {
    const proj = team('claude-sonnet-4-5', { maxDailyUsd: 1 })
    const r = rig('claude', { usage: { tokens: tokens(1, 1), costUsd: 0.4 }, failAfterUsage: new Error('stream cut') }, { resolveProject: () => proj })
    await expect(r.m.completeCapped(proj, INPUT)).rejects.toThrow(/did not answer/)
    expect(r.m.helperSpendOf(proj.id).map((x) => x.usd)).toEqual([0.4])
  })

  it('records nothing for Chat or an unknown cost', async () => {
    const chat = { ...team('claude-sonnet-4-5'), id: QUICK_PROJECT_ID }
    const r = rig('claude', { usage: { tokens: tokens(1, 1), costUsd: 0.6 } }, { resolveProject: () => chat })
    await r.m.completeCapped(chat, INPUT)
    expect(r.m.helperSpendOf(QUICK_PROJECT_ID)).toEqual([])
    const proj = team('claude-sonnet-4-5', { maxDailyUsd: 1 })
    const none = rig('claude', {}, { resolveProject: () => proj })
    await none.m.completeCapped(proj, INPUT)
    expect(none.m.helperSpendOf(proj.id)).toEqual([])
  })
})

describe('completeCapped adapter errors', () => {
  it('logs the raw message and throws one fixed sentence', async () => {
    const proj = team('claude-sonnet-4-5')
    const r = rig('claude', { fail: new Error('401 sk-secret-token from provider') }, { resolveProject: () => proj })
    const err = await r.m.completeCapped(proj, INPUT).catch((e: Error) => e)
    expect((err as Error).message).toBe('The model did not answer. Check the model and the connection, then try again.')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('401 sk-secret-token from provider'))
  })

  it('throws "Stopped." when the signal was aborted', async () => {
    const proj = team('claude-sonnet-4-5')
    const ac = new AbortController()
    const r = rig('claude', { fail: new Error('aborted by provider') }, { resolveProject: () => proj })
    ac.abort()
    await expect(r.m.completeCapped(proj, { ...INPUT, signal: ac.signal })).rejects.toThrow(/^Stopped\.$/)
  })
})

describe('completeForProject is unchanged', () => {
  it('still refuses every virtual project, Chat included', async () => {
    const r = rig('mock')
    await expect(r.m.completeForProject(makeProject({ id: QUICK_PROJECT_ID, path: folder() }), { ...INPUT, kind: 'skills' })).rejects.toThrow(/no model connection/)
  })
})
