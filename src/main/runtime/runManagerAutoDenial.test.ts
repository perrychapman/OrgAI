import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QUICK_PROJECT_ID } from '@shared/types'
import type { PermissionDecision, RunEvent } from '@shared/types'
import type { RuntimeAdapter, RuntimeContext } from './types'
import { RunManager, type RunManagerOptions } from './runManager'
import { RunStore } from '../store/runs'
import type { SetupService } from '../setup/service'
import { appRulesFile } from '../store/projectData'
import { readAllowCounts } from './allowCounter'
import { project as makeProject } from './testHelpers'

// PermissionRequest.autoModeDenial: the provider's auto mode blocked the call and the adapter asks the user instead.
// RunManager offers Allow once and Deny only. Fake adapter, no tokens.

vi.mock('../log', () => ({ logRunEvent: () => {}, logPermission: () => {}, log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } }))

let dir: string
let events: RunEvent[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orgai-autodeny-'))
  mkdirSync(join(dir, 'repo'), { recursive: true })
  events = []
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function rig(options: RunManagerOptions = {}) {
  const ctxs: RuntimeContext[] = []
  const adapter: RuntimeAdapter = {
    id: 'mock',
    complete: async () => '',
    start: async (ctx) => {
      ctxs.push(ctx)
      ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: `s-${ctxs.length}` })
      return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: new Promise<void>(() => {}) }
    }
  }
  const setup = { applyProposal: vi.fn(), markScaffolded: vi.fn(), markArchitectureUpdated: vi.fn(), hiddenContext: vi.fn(() => '') } as unknown as SetupService
  const m = new RunManager({ mock: adapter }, (e) => void events.push(e), new RunStore(join(dir, 'data')), setup, () => 100, { dataDir: join(dir, 'data'), ...options })
  return { m, ctxs }
}

type PermReq = Extract<RunEvent, { type: 'permission.request' }>['request']
const DESKTOP = { decidedBy: { surface: 'desktop' as const } }
const SUGGESTIONS = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'git push:*' }], behavior: 'allow', destination: 'project' }]

function ask(ctx: RuntimeContext, over: Record<string, unknown> = {}): { card: PermReq; answer: Promise<PermissionDecision> } {
  const answer = ctx.requestPermission({
    agentId: 'root',
    toolName: 'Bash',
    input: { command: 'git push origin dev' },
    summary: 'Run git push origin dev',
    suggestions: SUGGESTIONS as never,
    ruleLabels: ['Bash(git push:*)'],
    ...over
  } as never)
  const card = events.filter((e): e is Extract<RunEvent, { type: 'permission.request' }> => e.type === 'permission.request').at(-1)!.request
  return { card, answer }
}

const REASON = 'Auto mode blocked this call: "pushes to a shared branch".'
const counts = (projectId: string): number => [...readAllowCounts(join(dir, 'data'), projectId)].length

describe('autoModeDenial permission requests', () => {
  it('offers Allow once and Deny only: maxScope once, no suggestions, no rule labels, the reason kept', async () => {
    const { m, ctxs } = rig()
    const run = await m.start({ project: makeProject({ path: join(dir, 'repo') }), prompt: 'go' })
    const { card } = ask(ctxs[0], { autoModeDenial: { reason: REASON } })
    expect(card.autoModeDenial).toEqual({ reason: REASON })
    expect(card.maxScope).toBe('once')
    expect(card.suggestions).toBeUndefined()
    expect(card.ruleLabels).toBeUndefined()
    expect(run.id).toBeTruthy()
    await m.stopAll()
  })

  it.each(['session', 'project'] as const)('narrows a %s allow to once and saves nothing', async (scope) => {
    const p = makeProject({ id: 'p1', path: join(dir, 'repo') })
    const { m, ctxs } = rig()
    const run = await m.start({ project: p, prompt: 'go' })
    const { card, answer } = ask(ctxs[0], { autoModeDenial: { reason: REASON } })
    m.decide(run.id, card.id, { behavior: 'allow', scope }, DESKTOP)
    expect(await answer).toEqual({ behavior: 'allow', scope: 'once' })
    const resolved = events.find((e) => e.type === 'permission.resolved')
    expect(resolved).toBeDefined()
    expect(resolved).not.toHaveProperty('savedToProject')
    expect(resolved).toMatchObject({ scope: 'once' })
    // no project file, no folder settings, no run rules, no allow counter
    expect(existsSync(appRulesFile(join(dir, 'data'), 'p1'))).toBe(false)
    expect(existsSync(join(dir, 'repo', '.claude'))).toBe(false)
    expect(readdirSync(join(dir, 'repo'))).toEqual([])
    expect(ctxs[0].savedRules?.() ?? []).toEqual([])
    expect(counts('p1')).toBe(0)
    await m.stopAll()
  })

  it('an allow with a missing or unknown scope becomes once and saves nothing, and a deny passes through', async () => {
    const { m, ctxs } = rig()
    const run = await m.start({ project: makeProject({ id: 'p1', path: join(dir, 'repo') }), prompt: 'go' })
    const a = ask(ctxs[0], { autoModeDenial: { reason: REASON } })
    m.decide(run.id, a.card.id, { behavior: 'allow' })
    expect(await a.answer).toEqual({ behavior: 'allow', scope: 'once' })
    const u = ask(ctxs[0], { autoModeDenial: { reason: REASON } })
    m.decide(run.id, u.card.id, { behavior: 'allow', scope: 'forever', extra: 1 } as never)
    expect(await u.answer).toEqual({ behavior: 'allow', scope: 'once' })
    expect(existsSync(appRulesFile(join(dir, 'data'), 'p1'))).toBe(false)
    expect(ctxs[0].savedRules?.() ?? []).toEqual([])
    const d = ask(ctxs[0], { autoModeDenial: { reason: REASON } })
    m.decide(run.id, d.card.id, { behavior: 'deny', message: 'no' })
    expect(await d.answer).toEqual({ behavior: 'deny', message: 'no' })
    await m.stopAll()
  })

  it('never reads or counts the allow counter, even for the desktop user and a key an ordinary card had counted', async () => {
    const p = makeProject({ id: 'p1', path: join(dir, 'repo') })
    const { m, ctxs } = rig()
    const run = await m.start({ project: p, prompt: 'go' })
    // an ordinary Allow once on the same call is counted ...
    const plain = ask(ctxs[0])
    m.decide(run.id, plain.card.id, { behavior: 'allow', scope: 'once' }, DESKTOP)
    await plain.answer
    expect(counts('p1')).toBe(1)
    // ... but the denial card neither shows that count nor adds to it
    const denied = ask(ctxs[0], { autoModeDenial: { reason: REASON }, priorAllows: 9 })
    expect('priorAllows' in denied.card).toBe(false)
    m.decide(run.id, denied.card.id, { behavior: 'allow', scope: 'once' }, DESKTOP)
    await denied.answer
    expect([...readAllowCounts(join(dir, 'data'), 'p1')].map(([, n]) => n)).toEqual([1])
    await m.stopAll()
  })

  it('a restricted run (Chat) drops the field: the card is the ordinary restricted one with session', async () => {
    mkdirSync(join(dir, 'chat'), { recursive: true })
    const quickProject = makeProject({ id: QUICK_PROJECT_ID, path: join(dir, 'chat') })
    const { m, ctxs } = rig()
    const run = await m.start({ project: quickProject, prompt: 'go', quick: { folder: join(dir, 'chat'), team: 'default', allowEdits: true, gitRepo: false } })
    const plain = ask(ctxs[0])
    expect(plain.card.maxScope).toBe('session')
    m.decide(run.id, plain.card.id, { behavior: 'deny', message: 'no' })
    const { card, answer } = ask(ctxs[0], { autoModeDenial: { reason: REASON } })
    expect('autoModeDenial' in card).toBe(false)
    expect(card.maxScope).toBe('session')
    expect(card.suggestions).toBeDefined()
    expect(card.workingFolder).toBe(join(dir, 'chat'))
    m.decide(run.id, card.id, { behavior: 'allow', scope: 'project' })
    expect(await answer).toEqual({ behavior: 'allow', scope: 'session' })
    await m.stopAll()
  })

  it.each([
    ['a string', 'because'],
    ['an array', ['because']],
    ['null', null],
    ['a number', 5],
    ['an object without reason', {}],
    ['a non-string reason', { reason: 7 }],
    ['an empty reason', { reason: '' }],
    ['a blank reason', { reason: '  \n\t ' }],
    ['a reason of only control and bidi characters', { reason: '\u0000‮​⁦\u001b' }]
  ])('drops %s and treats the card as ordinary', async (_name, value) => {
    const { m, ctxs } = rig()
    const run = await m.start({ project: makeProject({ id: 'p1', path: join(dir, 'repo') }), prompt: 'go' })
    const { card, answer } = ask(ctxs[0], { autoModeDenial: value })
    expect('autoModeDenial' in card).toBe(false)
    expect(card.maxScope).toBeUndefined()
    expect(card.suggestions).toBeDefined()
    expect(card.ruleLabels).toEqual(['Bash(git push:*)'])
    // an ordinary card keeps its scopes
    m.decide(run.id, card.id, { behavior: 'allow', scope: 'session' })
    expect(await answer).toEqual({ behavior: 'allow', scope: 'session' })
    await m.stopAll()
  })

  it('strips control and bidi characters, collapses whitespace and keeps the visible text', async () => {
    const { m, ctxs } = rig()
    await m.start({ project: makeProject({ path: join(dir, 'repo') }), prompt: 'go' })
    const { card } = ask(ctxs[0], { autoModeDenial: { reason: '  Blocked:‮ evil\u0000 \r\n\t "x​ y"⁦ ' } })
    expect(card.autoModeDenial?.reason).toBe('Blocked: evil "x y"')
    expect(card.autoModeDenial?.reason).not.toMatch(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/)
    await m.stopAll()
  })

  it('cuts a long reason to 400 characters and keeps nothing but the reason from the object', async () => {
    const { m, ctxs } = rig()
    await m.start({ project: makeProject({ path: join(dir, 'repo') }), prompt: 'go' })
    const { card } = ask(ctxs[0], { autoModeDenial: { reason: 'x'.repeat(1000), extra: 'dropped', scope: 'project' } })
    expect(card.autoModeDenial?.reason.length).toBe(400)
    expect(card.autoModeDenial?.reason.endsWith('…')).toBe(true)
    expect(Object.keys(card.autoModeDenial!)).toEqual(['reason'])
    await m.stopAll()
  })

  it('an adapter-sent maxScope without the field is still dropped', async () => {
    const { m, ctxs } = rig()
    await m.start({ project: makeProject({ path: join(dir, 'repo') }), prompt: 'go' })
    const { card } = ask(ctxs[0], { maxScope: 'once' })
    expect(card.maxScope).toBeUndefined()
    expect(card.suggestions).toBeDefined()
    await m.stopAll()
  })
})
