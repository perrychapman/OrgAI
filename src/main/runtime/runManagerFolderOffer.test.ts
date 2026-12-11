import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FOLDER_OFFER_THRESHOLD, PROJECT_ALLOWED_DIRECTORIES_MAX, QUICK_PROJECT_ID } from '@shared/types'
import type { PermissionDecision, Project, RunEvent } from '@shared/types'
import type { RuntimeAdapter, RuntimeContext } from './types'
import { RunManager, resolveAllowedDirectories, type RunManagerOptions } from './runManager'
import { cleanAllowedDirectories, cleanReferenceDirectories } from '../store/projects'
import { knownDocumentsDirs, setKnownDocumentsDirs } from './permissionRules'
import { RunStore } from '../store/runs'
import type { SetupService } from '../setup/service'
import { project as makeProject } from './testHelpers'
import { FOLDER_OFFER_TOKEN, MOCK_FOLDER_OFFER_DONE, MockAdapter } from './mock'

// PermissionRequest.folderOffer (folderOffer.ts) and allowed-folder saves reaching a live run. Fake adapter, no tokens.

vi.mock('../log', () => ({ logRunEvent: () => {}, logPermission: () => {}, log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } }))

let dir: string
let events: RunEvent[]

beforeEach(() => {
  // The real spelling: offers need a folder spelled as the file system spells it (review M1), and CI temp folders may
  // be an 8.3 short name (Windows) or behind /var -> /private/var (macOS).
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-folderoffer-')))
  events = []
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const mk = (...parts: string[]): string => {
  const p = join(dir, ...parts)
  mkdirSync(p, { recursive: true })
  return p
}
const lower = (xs: readonly string[]): string[] => xs.map((x) => x.toLowerCase())

/** A fake ProjectStore over one in-memory project (saveProjectPermissions appends; resolveProject reads it). */
function store(p: Project) {
  let stored = p
  const save = vi.fn((_id: string, patch: { addDirectories?: string[] }) => {
    stored = { ...stored, ...(patch.addDirectories ? { allowedDirectories: [...(stored.allowedDirectories ?? []), ...patch.addDirectories] } : {}) }
    return stored
  })
  return { save, get: () => stored, set: (next: Project) => void (stored = next) }
}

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

function ask(ctx: RuntimeContext, toolName: string, input: Record<string, unknown>, over: Record<string, unknown> = {}): { card: PermReq; answer: Promise<PermissionDecision> } {
  const answer = ctx.requestPermission({ agentId: 'root', toolName, input, summary: toolName, ...over } as never)
  const card = events.filter((e): e is Extract<RunEvent, { type: 'permission.request' }> => e.type === 'permission.request').at(-1)!.request
  return { card, answer }
}

/** The mock marker's four calls under S: two Reads, a Grep, an Edit in a subfolder. */
/** What an adapter sends for an outside read (permissionRules.ts deriveSuggestions): the folder only. */
const dirSuggestion = (d: string) => ({ suggestions: [{ type: 'addDirectories', directories: [d], destination: 'session' }] })

function fourCalls(ctx: RuntimeContext, shared: string): PermReq[] {
  return [
    ask(ctx, 'Read', { file_path: join(shared, 'notes.md') }, dirSuggestion(shared)).card,
    ask(ctx, 'Read', { file_path: join(shared, 'plan.md') }, dirSuggestion(shared)).card,
    ask(ctx, 'Grep', { pattern: 'TODO', path: shared }, dirSuggestion(shared)).card,
    ask(ctx, 'Edit', { file_path: join(shared, 'sub', 'todo.md'), old_string: 'a', new_string: 'b' }, { suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }, { type: 'addDirectories', directories: [join(shared, 'sub')], destination: 'session' }] }).card
  ]
}

async function started(over: Partial<Project> = {}, options: RunManagerOptions = {}) {
  const repo = mk('repo')
  const shared = mk('repo-shared')
  mk('repo-shared', 'sub')
  const p = makeProject({ id: 'p1', path: repo, ...over })
  const s = store(p)
  const { m, ctxs } = rig({ saveProjectPermissions: s.save, resolveProject: () => s.get(), ...options })
  const run = await m.start({ project: p, prompt: 'go' })
  return { m, ctx: ctxs[0], run, shared, repo, s, p }
}

describe('folder offers', () => {
  it('the third request under one outside folder carries folderOffer, and later ones too, with exactly that folder suggested', async () => {
    expect(FOLDER_OFFER_THRESHOLD).toBe(3)
    const { m, ctx, shared } = await started()
    const cards = fourCalls(ctx, shared)
    expect(cards[0].folderOffer).toBeUndefined()
    expect(cards[1].folderOffer).toBeUndefined()
    expect(cards[2].folderOffer).toEqual({ folder: shared, access: 'read', asked: 3 })
    // An edit among the counted requests makes the access 'edit'; the adapter's narrower folder is replaced by the offer.
    expect(cards[3].folderOffer).toEqual({ folder: shared, access: 'edit', asked: 4 })
    expect(cards[3].suggestions).toEqual([{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }, { type: 'addDirectories', directories: [shared], destination: 'session' }])
    expect(cards[2].suggestions).toEqual([{ type: 'addDirectories', directories: [shared], destination: 'session' }])
    expect(cards[2].ruleLabels).toEqual([`Edits and reads in ${shared}`])
    expect(cards[2].maxScope).toBeUndefined()
    await m.stopAll()
  })

  it("drops an adapter's folderOffer and never counts requests inside the project", async () => {
    const { m, ctx, repo } = await started()
    for (let i = 0; i < 4; i++) {
      const { card } = ask(ctx, 'Read', { file_path: join(repo, 'src', `f${i}.ts`) }, { folderOffer: { folder: repo, access: 'edit', asked: 9 } })
      expect(card.folderOffer).toBeUndefined()
    }
    await m.stopAll()
  })

  it("a project allow saves exactly the card's folder, the run takes it at once and later calls under it are free", async () => {
    const { m, ctx, run, shared, s } = await started()
    const cards = fourCalls(ctx, shared)
    m.decide(run.id, cards[2].id, { behavior: 'allow', scope: 'project' })
    expect(s.save).toHaveBeenCalledWith('p1', { addDirectories: [shared] })
    expect(lower(ctx.allowedDirectories!())).toContain(shared.toLowerCase())
    // The adapter's own narrower addDirectories (inside the saved folder) saves nothing more.
    expect(lower(ctx.allowDirectories!([join(shared, 'sub')]))).toEqual([join(shared, 'sub').toLowerCase()])
    expect(s.save).toHaveBeenCalledTimes(1)
    // A later request under it is not counted any more (it is free now).
    const later = ask(ctx, 'Read', { file_path: join(shared, 'x.md') }).card
    expect(later.folderOffer).toBeUndefined()
    await m.stopAll()
  })

  it('a session allow frees the folder for this run only: allowedDirectories() lists it, nothing is saved', async () => {
    const { m, ctx, run, shared, s } = await started()
    const cards = fourCalls(ctx, shared)
    const answer = ask(ctx, 'Read', { file_path: join(shared, 'again.md') }, dirSuggestion(shared))
    m.decide(run.id, cards[2].id, { behavior: 'allow', scope: 'session' })
    expect(s.save).not.toHaveBeenCalled()
    expect(lower(ctx.allowedDirectories!())).toEqual([shared.toLowerCase()])
    expect(events.some((e) => e.type === 'log' && e.message === `Allowed folder for this run only: ${shared}`)).toBe(true)
    expect(answer.card.folderOffer).toBeDefined()
    await m.stopAll()
  })

  it('narrows the allow to once when the folder is gone at answer time, and saves nothing', async () => {
    const { m, ctx, run, shared, s } = await started()
    const cards = fourCalls(ctx, shared)
    const pending = ask(ctx, 'Read', { file_path: join(shared, 'z.md') }, dirSuggestion(shared))
    expect(pending.card.folderOffer?.folder).toBe(shared)
    rmSync(shared, { recursive: true, force: true })
    m.decide(run.id, pending.card.id, { behavior: 'allow', scope: 'project' })
    expect(await pending.answer).toEqual({ behavior: 'allow', scope: 'once' })
    expect(s.save).not.toHaveBeenCalled()
    expect(ctx.allowedDirectories!()).toEqual([])
    expect(cards.length).toBe(4)
    await m.stopAll()
  })

  // Directory junctions need no privilege on Windows; on POSIX the 'junction' type is ignored and a symlink is made.
  it('review M1: a folder reached through a junction or symlink is never offered', async () => {
    const { m, ctx } = await started()
    const target = mk('target')
    const link = join(dir, 'repo-link')
    symlinkSync(target, link, 'junction')
    const cards = [0, 1, 2, 3].map((i) => ask(ctx, 'Read', { file_path: join(link, `f${i}.md`) }, dirSuggestion(link)).card)
    expect(cards.every((c) => c.folderOffer === undefined)).toBe(true)
    await m.stopAll()
  })

  it('review M1 and L3: a folder swapped for a junction before the answer is not granted, and the failure counts as a decline', async () => {
    const { m, ctx, run, shared, s } = await started()
    const other = mk('other')
    const cards = fourCalls(ctx, shared)
    expect(cards[2].folderOffer?.folder).toBe(shared)
    rmSync(shared, { recursive: true, force: true })
    symlinkSync(other, shared, 'junction')
    const pending = ask(ctx, 'Read', { file_path: join(shared, 'z.md') }, dirSuggestion(shared))
    // The swap happened after the count: this card is no longer offered (the folder is not its own real spelling).
    expect(pending.card.folderOffer).toBeUndefined()
    // Answering the earlier offer card: the grant fails on the real path, the allow is narrowed to once, nothing saved.
    m.decide(run.id, cards[2].id, { behavior: 'allow', scope: 'project' })
    expect(s.save).not.toHaveBeenCalled()
    expect(lower(ctx.allowedDirectories!())).not.toContain(shared.toLowerCase())
    expect(events.some((e) => e.type === 'permission.resolved' && e.requestId === cards[2].id && e.scope === 'once' && !e.savedToProject)).toBe(true)
    // Back to a real folder: one failed grant plus one Allow once on an offer card are two declines, so no more offers.
    rmSync(shared, { recursive: true, force: true })
    mkdirSync(shared)
    m.decide(run.id, cards[3].id, { behavior: 'allow', scope: 'once' })
    expect(ask(ctx, 'Read', { file_path: join(shared, 'n.md') }, dirSuggestion(shared)).card.folderOffer).toBeUndefined()
    await m.stopAll()
  })

  it('review L3: a grant that fails counts as a decline (a folder gone twice is not offered a third time)', async () => {
    const { m, ctx, run, shared } = await started()
    fourCalls(ctx, shared)
    for (let i = 0; i < 2; i++) {
      mkdirSync(shared, { recursive: true })
      const c = ask(ctx, 'Read', { file_path: join(shared, `g${i}.md`) }, dirSuggestion(shared))
      expect(c.card.folderOffer?.folder).toBe(shared)
      rmSync(shared, { recursive: true, force: true })
      m.decide(run.id, c.card.id, { behavior: 'allow', scope: 'session' })
      expect(await c.answer).toEqual({ behavior: 'allow', scope: 'once' })
    }
    mkdirSync(shared, { recursive: true })
    expect(ask(ctx, 'Read', { file_path: join(shared, 'h.md') }, dirSuggestion(shared)).card.folderOffer).toBeUndefined()
    await m.stopAll()
  })

  it('two declines of the offer end offers of that folder for the run', async () => {
    const { m, ctx, run, shared } = await started()
    const cards = fourCalls(ctx, shared)
    m.decide(run.id, cards[2].id, { behavior: 'allow', scope: 'once' })
    m.decide(run.id, cards[3].id, { behavior: 'deny', message: 'no' })
    const next = ask(ctx, 'Read', { file_path: join(shared, 'n.md') }, dirSuggestion(shared)).card
    expect(next.folderOffer).toBeUndefined()
    // The adapter's own suggestion is left as it sent it.
    expect(next.suggestions).toEqual(dirSuggestion(shared).suggestions)
    await m.stopAll()
  })

  it('review H1: no offer when the adapter would grant a folder outside the offered one (it applies its own suggestions)', async () => {
    const { m, ctx, shared } = await started()
    const elsewhere = mk('elsewhere')
    ask(ctx, 'Read', { file_path: join(shared, 'a.md') }, dirSuggestion(shared))
    ask(ctx, 'Read', { file_path: join(shared, 'b.md') }, dirSuggestion(shared))
    const third = ask(ctx, 'Bash', { command: `cd ${shared} && make` }, dirSuggestion(elsewhere)).card
    expect(third.folderOffer).toBeUndefined()
    expect(third.suggestions).toEqual(dirSuggestion(elsewhere).suggestions)
    // A folder inside the offer is fine.
    const fourth = ask(ctx, 'Read', { file_path: join(shared, 'sub', 'c.md') }, dirSuggestion(join(shared, 'sub'))).card
    expect(fourth.folderOffer?.folder).toBe(shared)
    await m.stopAll()
  })

  it('review M2 and L1: no offer when the adapter sent no suggestions, and relative targets are never counted', async () => {
    const { m, ctx, shared } = await started()
    const cards = [0, 1, 2].map((i) => ask(ctx, 'Read', { file_path: join(shared, `r${i}.md`) }).card)
    expect(cards[2].folderOffer).toBeUndefined()
    expect(cards[2].suggestions).toBeUndefined()
    const fresh = await started()
    for (let i = 0; i < 4; i++) expect(ask(fresh.ctx, 'Read', { file_path: `../repo-shared/r${i}.md` }, dirSuggestion(fresh.shared)).card.folderOffer).toBeUndefined()
    await fresh.m.stopAll()
    await m.stopAll()
  })

  it('no offer when the project lists the maximum number of folders', async () => {
    const extra = Array.from({ length: PROJECT_ALLOWED_DIRECTORIES_MAX }, (_, i) => join(dir, `x${i}`))
    const full = await started({ allowedDirectories: extra })
    expect(fourCalls(full.ctx, full.shared).every((c) => c.folderOffer === undefined)).toBe(true)
    await full.m.stopAll()
  })

  it('no offer on reference-folder, auto-mode-denial or trust-restricted (Chat) requests, nor on exec runs', async () => {
    const a = await started()
    for (let i = 0; i < 3; i++) ask(a.ctx, 'Read', { file_path: join(a.shared, `r${i}.md`) })
    expect(ask(a.ctx, 'Read', { file_path: join(a.shared, 'q.md') }, { referenceFolder: a.shared }).card.folderOffer).toBeUndefined()
    expect(ask(a.ctx, 'Read', { file_path: join(a.shared, 'q.md') }, { autoModeDenial: { reason: 'blocked' } }).card.folderOffer).toBeUndefined()
    await a.m.stopAll()

    const chat = mk('chat')
    const { m, ctxs } = rig({ saveProjectPermissions: vi.fn() })
    await m.start({ project: makeProject({ id: QUICK_PROJECT_ID, path: chat }), prompt: 'hi', quick: { folder: chat, team: 'default', allowEdits: true, gitRepo: false } })
    const outside = mk('elsewhere')
    const cards = [0, 1, 2, 3].map((i) => ask(ctxs[0], 'Read', { file_path: join(outside, `f${i}.md`) }).card)
    expect(cards.every((c) => c.folderOffer === undefined)).toBe(true)
    await m.stopAll()

    events = []
    const ex = rig({ saveProjectPermissions: vi.fn() })
    const repo2 = mk('repo2')
    await ex.m.start({ project: makeProject({ id: 'p2', path: repo2 }), prompt: 'go', overrides: { execMode: true } } as never)
    const execCards = [0, 1, 2, 3].map((i) => ask(ex.ctxs[0], 'Read', { file_path: join(outside, `e${i}.md`) }).card)
    expect(execCards.every((c) => c.folderOffer === undefined)).toBe(true)
    await ex.m.stopAll()
  })

  it('works the same for an engagement project (folders on)', async () => {
    const { m, ctx, run, shared, s } = await started({ kind: 'engagement' })
    expect(ctx.allowedDirectories).toBeDefined()
    const cards = fourCalls(ctx, shared)
    expect(cards[2].folderOffer).toEqual({ folder: shared, access: 'read', asked: 3 })
    m.decide(run.id, cards[2].id, { behavior: 'allow', scope: 'project' })
    expect(s.save).toHaveBeenCalledWith('p1', { addDirectories: [shared] })
    expect(lower(ctx.allowedDirectories!())).toContain(shared.toLowerCase())
    await m.stopAll()
  })
})

describe('[mock:folder-offer] through RunManager and the real mock adapter', () => {
  function mockRig(p: Project) {
    const s = store(p)
    const setup = { applyProposal: vi.fn(), markScaffolded: vi.fn(), markArchitectureUpdated: vi.fn(), hiddenContext: vi.fn(() => '') } as unknown as SetupService
    const m = new RunManager({ mock: new MockAdapter({ script: { delayMs: 0 } }) }, (e) => void events.push(e), new RunStore(join(dir, 'data')), setup, () => 100, { dataDir: join(dir, 'data'), saveProjectPermissions: s.save, resolveProject: () => s.get() })
    return { m, s }
  }
  const cards = (): PermReq[] => events.filter((e): e is Extract<RunEvent, { type: 'permission.request' }> => e.type === 'permission.request').map((e) => e.request)

  it.each(['session', 'project'] as const)('cards 1-3 ask, card 3 carries the offer; after a %s allow calls 4 and 5 raise no card', async (scope) => {
    const repo = mk('repo')
    const shared = mk('repo-shared')
    const p = makeProject({ id: 'p1', path: repo })
    const { m, s } = mockRig(p)
    const run = await m.start({ project: p, prompt: `go ${FOLDER_OFFER_TOKEN}` })
    for (let i = 0; i < 3; i++) {
      await vi.waitFor(() => expect(cards().length).toBe(i + 1), { timeout: 5000 })
      const card = cards()[i]
      if (i < 2) {
        expect(card.folderOffer).toBeUndefined()
        m.decide(run.id, card.id, { behavior: 'allow', scope: 'once' })
      } else {
        expect(card.toolName).toBe('Grep')
        expect(card.folderOffer).toEqual({ folder: shared, access: 'read', asked: 3 })
        m.decide(run.id, card.id, { behavior: 'allow', scope })
      }
    }
    await vi.waitFor(() => expect(events.some((e) => e.type === 'transcript' && JSON.stringify(e).includes(MOCK_FOLDER_OFFER_DONE))).toBe(true), { timeout: 5000 })
    expect(cards()).toHaveLength(3)
    expect(s.save).toHaveBeenCalledTimes(scope === 'project' ? 1 : 0)
    await m.stopAll()
  })

  it('after Allow once on every card, cards 3 and 4 carry the offer and all five calls ask', async () => {
    const repo = mk('repo')
    const shared = mk('repo-shared')
    const p = makeProject({ id: 'p1', path: repo })
    const { m } = mockRig(p)
    const run = await m.start({ project: p, prompt: `go ${FOLDER_OFFER_TOKEN}` })
    for (let i = 0; i < 5; i++) {
      await vi.waitFor(() => expect(cards().length).toBe(i + 1), { timeout: 5000 })
      m.decide(run.id, cards()[i].id, { behavior: 'allow', scope: 'once' })
    }
    const offers = cards().map((c) => c.folderOffer?.folder ?? null)
    // Two Allow once answers on offer cards are two declines: the fifth card is not offered again.
    expect(offers).toEqual([null, null, shared, shared, null])
    expect(cards()[3].folderOffer?.access).toBe('edit')
    await m.stopAll()
  })
})

describe('allowed-folder saves reach a live run', () => {
  it.each(['code', 'engagement'] as const)('a projects:save adding and removing folders moves the live %s run at once, with a log line and run.liveChange', async (kind) => {
    const a = mk('a')
    const b = mk('b')
    const { m, ctx, p } = await started({ kind, allowedDirectories: [a] }, { liveHostChanges: true })
    expect(lower(ctx.allowedDirectories!())).toEqual([a.toLowerCase()])
    const saved: Project = { ...p, allowedDirectories: [b] }
    const out = await m.applyProjectChange('p1', saved, { kind: 'projectSave', before: p, request: saved })
    expect(out).toHaveLength(1)
    expect(out[0].availability).toBe('now')
    expect(lower(ctx.allowedDirectories!())).toEqual([b.toLowerCase()])
    const live = events.find((e) => e.type === 'run.liveChange')
    expect(live).toMatchObject({ what: ['folders'], source: 'user' })
    const line = events.find((e): e is Extract<RunEvent, { type: 'log' }> => e.type === 'log' && e.message.startsWith('You changed the allowed folders'))
    expect(line?.message).toMatch(/^You changed the allowed folders \(added .*; removed .*\)\. Agents in this run can use the added folders now\. Agents now ask before reading or changing files in a removed folder; shell commands the provider allows on its own may still reach it until its session restarts\.$/)
    // Review M2: the removed folder is reported to the adapter (typed and real spelling), the added one is not.
    expect(lower(ctx.revokedDirectories!())).toContain(a.toLowerCase())
    expect(lower(ctx.revokedDirectories!())).not.toContain(b.toLowerCase())
    await m.stopAll()
  })

  it('review M2: a removed folder stays revoked until a save or a session / project card allow names it again', async () => {
    const a = mk('a')
    const { m, ctx, run, p } = await started({ allowedDirectories: [a] }, { liveHostChanges: true })
    expect(ctx.revokedDirectories!()).toEqual([])
    const removed: Project = { ...p, allowedDirectories: [] }
    await m.applyProjectChange('p1', removed, { kind: 'projectSave', before: p, request: removed })
    expect(lower(ctx.revokedDirectories!())).toEqual([a.toLowerCase()])
    // Allow once of a card naming it changes nothing.
    const once = ask(ctx, 'Read', { file_path: join(a, 'x.md') }, dirSuggestion(a)).card
    m.decide(run.id, once.id, { behavior: 'allow', scope: 'once' })
    expect(lower(ctx.revokedDirectories!())).toEqual([a.toLowerCase()])
    // A session allow of a card naming a folder containing it takes it off.
    const sess = ask(ctx, 'Read', { file_path: join(a, 'y.md') }, dirSuggestion(a)).card
    m.decide(run.id, sess.id, { behavior: 'allow', scope: 'session' })
    expect(ctx.revokedDirectories!()).toEqual([])
    // Removed again, then added back by a save.
    const withA: Project = { ...p, allowedDirectories: [a] }
    await m.applyProjectChange('p1', removed, { kind: 'projectSave', before: withA, request: removed })
    expect(lower(ctx.revokedDirectories!())).toEqual([a.toLowerCase()])
    await m.applyProjectChange('p1', withA, { kind: 'projectSave', before: removed, request: withA })
    expect(ctx.revokedDirectories!()).toEqual([])
    await m.stopAll()
  })

  it('a removal also ends a session grant under it; a save that leaves folders alone changes nothing', async () => {
    const { m, ctx, run, shared, p } = await started({}, { liveHostChanges: true })
    const cards = fourCalls(ctx, shared)
    m.decide(run.id, cards[2].id, { behavior: 'allow', scope: 'session' })
    expect(lower(ctx.allowedDirectories!())).toEqual([shared.toLowerCase()])
    const same = await m.applyProjectChange('p1', p, { kind: 'projectSave', before: p, request: p })
    expect(same).toEqual([])
    const withIt: Project = { ...p, allowedDirectories: [shared] }
    const removed: Project = { ...p, allowedDirectories: [] }
    await m.applyProjectChange('p1', removed, { kind: 'projectSave', before: withIt, request: removed })
    expect(ctx.allowedDirectories!()).toEqual([])
    await m.stopAll()
  })

  it('reaches a single-agent work run for folders only', async () => {
    const a = mk('a')
    const { m, ctx, p } = await started({}, { liveHostChanges: true })
    void ctx
    await m.stopAll()
    events = []
    const s = store(p)
    const r = rig({ saveProjectPermissions: s.save, resolveProject: () => s.get(), liveHostChanges: true })
    await r.m.start({ project: p, prompt: 'go', team: 'single' } as never)
    const saved: Project = { ...p, allowedDirectories: [a] }
    const out = await r.m.applyProjectChange('p1', saved, { kind: 'projectSave', before: p, request: saved })
    expect(out).toHaveLength(1)
    expect(lower(r.ctxs[0].allowedDirectories!())).toEqual([a.toLowerCase()])
    await r.m.stopAll()
  })
})

describe('second re-review N1 / N2 / N4: card folders are checked centrally, the saved-folder rule is unchanged', () => {
  const dirsOf = (c: PermReq): string[] => (c.suggestions ?? []).flatMap((s) => (s.type === 'addDirectories' ? s.directories : []))
  const editCard = (ctx: RuntimeContext, file: string, folder: string) =>
    ask(ctx, 'Edit', { file_path: file, old_string: 'a', new_string: 'b' }, { suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }, { type: 'addDirectories', directories: [folder], destination: 'session' }] })

  it('N1: an ordinary edit card never shows a junction to a protected folder; the rest of the card stays', async () => {
    const { m, ctx } = await started()
    const target = mk('prot')
    mk('prot', 'PowerShell')
    const link = join(dir, 'prot-link')
    symlinkSync(target, link, 'junction')
    const { card } = editCard(ctx, join(link, 'Microsoft.PowerShell_profile.ps1'), link)
    expect(dirsOf(card)).toEqual([])
    expect(card.suggestions).toEqual([{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }])
    expect(card.ruleLabels?.some((l) => l.includes('prot'))).toBe(false)
    // The real folder is refused too (it holds a PowerShell folder: the N2 backstop); a missing folder is dropped.
    expect(dirsOf(editCard(ctx, join(target, 'x.ps1'), target).card)).toEqual([])
    expect(dirsOf(editCard(ctx, join(dir, 'missing', 'x.md'), join(dir, 'missing')).card)).toEqual([])
    // An ordinary existing sibling is still shown.
    const plain = mk('plain')
    expect(dirsOf(editCard(ctx, join(plain, 'x.md'), plain).card)).toEqual([plain])
    await m.stopAll()
  })

  it('N1: a card with nothing left but the folder loses its suggestions (Allow once only)', async () => {
    const { m, ctx } = await started()
    const { card } = ask(ctx, 'Read', { file_path: join(dir, 'missing', 'a.md') }, dirSuggestion(join(dir, 'missing')))
    expect(card.suggestions).toBeUndefined()
    expect(card.ruleLabels).toBeUndefined()
    await m.stopAll()
  })

  it.skipIf(process.platform !== 'win32')('N1 (win32): trailing-dot and 8.3 spellings never reach a card', async () => {
    const { m, ctx } = await started()
    mk('Documents', 'PowerShell')
    const dotted = `${join(dir, 'Documents')}.\\PowerShell`
    expect(dirsOf(editCard(ctx, `${dotted}\\Microsoft.PowerShell_profile.ps1`, dotted).card)).toEqual([])
    expect(dirsOf(editCard(ctx, join(dir, 'DOCUME~1', 'POWERS~1', 'p.ps1'), join(dir, 'DOCUME~1', 'POWERS~1')).card)).toEqual([])
    await m.stopAll()
  })

  it('N1 at answer time: a folder swapped for a junction after the card narrows the allow to once, nothing saved', async () => {
    const { m, ctx, run, s } = await started()
    const other = mk('other')
    const plain = mk('plain')
    const session = editCard(ctx, join(plain, 'x.md'), plain)
    const project = editCard(ctx, join(plain, 'y.md'), plain)
    expect(dirsOf(session.card)).toEqual([plain])
    rmSync(plain, { recursive: true, force: true })
    symlinkSync(other, plain, 'junction')
    m.decide(run.id, session.card.id, { behavior: 'allow', scope: 'session' })
    expect(await session.answer).toEqual({ behavior: 'allow', scope: 'once' })
    m.decide(run.id, project.card.id, { behavior: 'allow', scope: 'project' })
    expect(await project.answer).toEqual({ behavior: 'allow', scope: 'once' })
    expect(s.save).not.toHaveBeenCalled()
    const resolved = events.filter((e): e is Extract<RunEvent, { type: 'permission.resolved' }> => e.type === 'permission.resolved')
    expect(resolved.every((e) => e.scope === 'once' && !e.savedToProject)).toBe(true)
    expect(events.some((e) => e.type === 'log' && e.level === 'warn' && e.message.includes('nothing was saved'))).toBe(true)
    await m.stopAll()
  })

  it('N1 at answer time: an unchanged folder keeps the session / project scope', async () => {
    const { m, ctx, run } = await started()
    const plain = mk('plain')
    const c = editCard(ctx, join(plain, 'x.md'), plain)
    m.decide(run.id, c.card.id, { behavior: 'allow', scope: 'project' })
    expect(await c.answer).toEqual({ behavior: 'allow', scope: 'project' })
    expect(events.some((e) => e.type === 'permission.resolved' && e.savedToProject === true)).toBe(true)
    await m.stopAll()
  })

  it('N4: a card answer naming ~/Documents saves nothing (refused before the store), and no card shows it', async () => {
    const { m, ctx, s } = await started()
    const docs = join(homedir(), 'Documents')
    expect(ctx.allowDirectories!([docs])).toEqual([])
    expect(s.save).not.toHaveBeenCalled()
    expect(dirsOf(ask(ctx, 'Read', { file_path: join(docs, 'a.md') }, dirSuggestion(docs)).card)).toEqual([])
    await m.stopAll()
  })

  it('N4: a saved ~/Documents allowed folder and a reference folder survive the store clean and run start as before', () => {
    const home = mk('home')
    const docs = mk('home', 'Documents')
    const ref = mk('home', 'Documents', 'Clients')
    const repo = mk('home', 'work', 'repo')
    const data = join(dir, 'data')
    expect(cleanAllowedDirectories([docs], data, { home, projectPath: repo })).toEqual([docs])
    expect(cleanReferenceDirectories([docs, ref], data, { home, projectPath: repo })).toEqual([docs, ref])
    const r = resolveAllowedDirectories([docs], { projectPath: repo, dataDir: data, home })
    expect(lower(r.dirs)).toEqual([docs.toLowerCase()])
    expect(r.unsafe).toEqual([])
  })

  it('N2: RunManagerOptions.documentsDirs reaches the card rule (a redirected Documents folder is not offered)', async () => {
    const before = knownDocumentsDirs()
    try {
      const docs = mk('Redirected', 'Docs')
      const { m, ctx } = await started({}, { documentsDirs: [docs] })
      expect(knownDocumentsDirs()).toEqual([docs])
      expect(dirsOf(ask(ctx, 'Read', { file_path: join(docs, 'a.md') }, dirSuggestion(docs)).card)).toEqual([])
      const client = mk('Redirected', 'Docs', 'Clients')
      expect(dirsOf(ask(ctx, 'Read', { file_path: join(client, 'a.md') }, dirSuggestion(client)).card)).toEqual([client])
      await m.stopAll()
    } finally {
      setKnownDocumentsDirs(before)
    }
  })
})
