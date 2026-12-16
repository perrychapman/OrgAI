import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix, sep, win32 } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { McpServerSpec, PluginSpec, Project, Role, SkillSpec } from '@shared/types'
import { PROJECT_CLIENT_MAX_CHARS, PROJECT_ALLOWED_DIRECTORIES_MAX, PROJECT_ALLOWED_DIRECTORY_MAX_CHARS, PROJECT_REFERENCE_DIRECTORIES_MAX, PROJECT_REFERENCE_DIRECTORY_MAX_CHARS } from '@shared/types'
import { projectKindOf, showThinkingOn } from '@shared/defaults'
import { project, role, runSummary } from '../runtime/testHelpers'
import { qualityFindings } from '../skills/evaluate'
import { ProjectStore, RENAME_CARRY_MS, newlyGrantedSkillIds, cleanClient, cleanAllowedDirectories, cleanReferenceDirectories,acceptableRoleModel, sanitizeRoleModels, checkProjectPath, cleanProjectPath, createPathError, reconcileNearLimitProject, suggestedProjectName, type PathFs } from './projects'
import { mkdirSync } from 'node:fs'

describe('reconcileNearLimitProject', () => {
  it('lets an older renderer that toggles only the legacy field win, and mirrors both', () => {
    const stored = { ...project(), preferEverydayNearLimit: false, preferSonnetNearLimit: false }
    expect(reconcileNearLimitProject(stored, { ...stored, preferSonnetNearLimit: true })).toMatchObject({ preferEverydayNearLimit: true, preferSonnetNearLimit: true })
    expect(reconcileNearLimitProject(stored, { ...stored, preferEverydayNearLimit: true })).toMatchObject({ preferEverydayNearLimit: true, preferSonnetNearLimit: true })
  })

  it('migrates a legacy-only project and leaves an unset one unset', () => {
    const legacy = { ...project(), preferSonnetNearLimit: true }
    expect(reconcileNearLimitProject(legacy, { ...legacy })).toMatchObject({ preferEverydayNearLimit: true, preferSonnetNearLimit: true })
    const base = project()
    const none = reconcileNearLimitProject(base, { ...base })
    expect(none.preferEverydayNearLimit).toBeUndefined()
    expect(none.preferSonnetNearLimit).toBeUndefined()
  })
})

const dirs: string[] = []
function dataDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'orgai-projects-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const server = { id: 'mcp1', name: 'github' } as McpServerSpec
const plugin = { id: 'pl1' } as PluginSpec

describe('a role grant restarts the skill never-loaded count (stampGrantedSkills)', () => {
  const OLD = '2026-01-01T00:00:00.000Z'
  const spec = (id: string, over: Partial<SkillSpec> = {}): SkillSpec => ({ id, name: id, description: 'Use when filling in or reading PDF forms, extracting text and merging documents.', enabled: true, source: 'user', digest: 'x', files: [{ path: 'SKILL.md', bytes: 1 }], addedAt: OLD, updatedAt: OLD, ...over })
  const withSkills = (): Project => project({ skills: [spec('s1'), spec('s2')], roles: [role({ id: 'r-eng', slug: 'engineer', skills: ['s2'] }), role({ id: 'r-rev', slug: 'reviewer' })] })

  it('newlyGrantedSkillIds is per role: a skill another role already held is new for this role', () => {
    const before = withSkills()
    expect([...newlyGrantedSkillIds(before, before)]).toEqual([])
    const next = { ...before, roles: before.roles.map((r) => (r.id === 'r-rev' ? { ...r, skills: ['s2'] } : r)) }
    expect([...newlyGrantedSkillIds(before, next)]).toEqual(['s2'])
    // A brand new role holds everything it lists newly; a revoke grants nothing.
    expect([...newlyGrantedSkillIds(before, { roles: [...before.roles, role({ id: 'r-new', slug: 'n', skills: ['s1'] })] })]).toEqual(['s1'])
    expect([...newlyGrantedSkillIds(before, { roles: before.roles.map((r) => ({ ...r, skills: [] })) })]).toEqual([])
  })

  it('a Team-editor style role save (projects:save) moves the skill updatedAt, so it is not flagged for older runs', () => {
    const store = new ProjectStore(dataDir())
    store.save(withSkills())
    const before = store.get('p1')!
    const saved = store.saveFromRenderer({ ...before, roles: before.roles.map((r) => (r.id === 'r-rev' ? { ...r, skills: ['s1'] } : r)) })
    const s1 = saved.skills!.find((s) => s.id === 's1')!
    const s2 = saved.skills!.find((s) => s.id === 's2')!
    expect(Date.parse(s1.updatedAt)).toBeGreaterThan(Date.parse(OLD))
    expect(s1.addedAt).toBe(OLD)
    // The skill that was not newly granted keeps its time; the stored copy matches what the save returned.
    expect(s2.updatedAt).toBe(OLD)
    expect(store.get('p1')!.skills!.find((s) => s.id === 's1')!.updatedAt).toBe(s1.updatedAt)
    // The never-loaded count: runs that started before the grant do not count, so there is no finding.
    const runs = Array.from({ length: 5 }, (_, i) => ({ summary: runSummary({ id: `old${i}`, startedAt: Date.parse(s1.updatedAt) - (i + 1) * 60_000 }), transcript: [] }))
    const info = (sp: SkillSpec, grantedTo: string[]) => ({ info: { spec: sp, grantedTo }, skillMd: '' })
    const found = qualityFindings({ roles: saved.roles, skills: [info(s1, ['r-rev'])], runs, pathExists: () => true }).map((f) => f.kind)
    expect(found).not.toContain('neverLoaded')
    // Without the stamp (the old updatedAt) the same runs would flag it.
    expect(qualityFindings({ roles: saved.roles, skills: [info({ ...s1, updatedAt: OLD }, ['r-rev'])], runs, pathExists: () => true }).map((f) => f.kind)).toContain('neverLoaded')
  })

  it('every writer ends in commitSave: save() and saveInternal() stamp too, and a save that grants nothing leaves updatedAt alone', () => {
    const store = new ProjectStore(dataDir())
    store.save(withSkills())
    const a = store.get('p1')!
    const same = store.save({ ...a, name: 'Renamed' })
    expect(same.skills!.map((s) => s.updatedAt)).toEqual([OLD, OLD])
    const granted = store.saveInternal({ ...same, roles: same.roles.map((r) => (r.id === 'r-rev' ? { ...r, skills: ['s1', 's2'] } : r)) })
    expect(granted.skills!.map((s) => s.updatedAt !== OLD)).toEqual([true, true])
    // A later revoke and an unchanged re-save never move it back.
    const keep = granted.skills!.map((s) => s.updatedAt)
    const revoked = store.save({ ...granted, roles: granted.roles.map((r) => ({ ...r, skills: [] })) })
    expect(revoked.skills!.map((s) => s.updatedAt)).toEqual(keep)
  })
})

describe('ProjectStore.saveFromRenderer', () => {
  it('keeps the stored mcpServers and plugins over a stale renderer copy', () => {
    const store = new ProjectStore(dataDir())
    store.save(project({ mcpServers: [server], plugins: [plugin] }))
    const saved = store.saveFromRenderer(project({ name: 'Renamed', mcpServers: [], plugins: undefined }))
    expect(saved.name).toBe('Renamed')
    expect(saved.mcpServers).toEqual([server])
    expect(saved.plugins).toEqual([plugin])
    expect(store.get('p1')?.mcpServers).toEqual([server])
  })

  it('does not invent mcpServers the store does not have', () => {
    const store = new ProjectStore(dataDir())
    store.save(project())
    const saved = store.saveFromRenderer(project({ mcpServers: [server] }))
    expect(saved.mcpServers).toBeUndefined()
  })

  describe('renames move slug-keyed server grants to id grants (renamedSlugGrants, third review; a saved-shape change)', () => {
    const srv = (id: string, roles?: string[]): McpServerSpec => ({ id, name: id, transport: 'stdio', command: 'x', enabled: true, ...(roles ? { roles } : {}) }) as McpServerSpec
    const slugOf = (p: Project, id: string): Role => p.roles.find((r) => r.id === id)!
    const renamed = (p: Project, id: string, slug: string, name = slug): Project => ({ ...p, roles: p.roles.map((r) => (r.id === id ? { ...r, slug, name } : r)) })

    it('a rename drops the old slug from server roles and grants the role those servers by id; other servers untouched', () => {
      const store = new ProjectStore(dataDir())
      store.save(project({ mcpServers: [srv('docs', ['engineer', 'reviewer']), srv('wiki', ['reviewer']), srv('all')] }))
      const saved = store.saveFromRenderer(renamed(store.get('p1')!, 'r-eng', 'builder', 'Builder'))
      expect(saved.mcpServers!.map((s) => [s.id, s.roles])).toEqual([['docs', ['reviewer']], ['wiki', ['reviewer']], ['all', undefined]])
      expect(slugOf(saved, 'r-eng').mcpServers).toEqual(['docs'])
      expect(slugOf(saved, 'r-rev').mcpServers ?? []).toEqual([])
      expect(store.get('p1')).toEqual(saved)
      // The role inspector's patch already carries the id grant: no duplicate.
      const store2 = new ProjectStore(dataDir())
      store2.save(project({ mcpServers: [srv('docs', ['engineer'])] }))
      const s2 = store2.saveFromRenderer({ ...renamed(store2.get('p1')!, 'r-eng', 'builder'), roles: renamed(store2.get('p1')!, 'r-eng', 'builder').roles.map((r) => (r.id === 'r-eng' ? { ...r, mcpServers: ['docs'] } : r)) })
      expect(slugOf(s2, 'r-eng').mcpServers).toEqual(['docs'])
      expect(s2.mcpServers![0].roles).toEqual([])
    })

    it('per-keystroke saves through in-between slugs, one of them another role\'s slug, end with exactly the start grants', () => {
      const store = new ProjectStore(dataDir())
      store.save(project({ mcpServers: [srv('docs', ['engineer']), srv('wiki', ['reviewer'])] }))
      // "engineer" -> ... -> "reviewer" (the reviewer's slug: a duplicate for one save) -> "reviewers" -> "builder".
      for (const slug of ['r', 're', 'rev', 'review', 'reviewer', 'reviewers', 'b', 'builder']) store.saveFromRenderer(renamed(store.get('p1')!, 'r-eng', slug))
      const p = store.get('p1')!
      expect(slugOf(p, 'r-eng')).toMatchObject({ slug: 'builder', mcpServers: ['docs'] })
      expect(p.mcpServers!.map((s) => [s.id, s.roles])).toEqual([['docs', []], ['wiki', ['reviewer']]])
      expect(slugOf(p, 'r-rev').mcpServers ?? []).toEqual([])
    })

    it('a swap: each role keeps its own servers by id and nobody inherits the other\'s old slug', () => {
      const store = new ProjectStore(dataDir())
      store.save(project({ mcpServers: [srv('docs', ['engineer']), srv('wiki', ['reviewer'])] }))
      const p = store.get('p1')!
      const saved = store.saveFromRenderer({ ...p, roles: p.roles.map((r) => (r.id === 'r-eng' ? { ...r, slug: 'reviewer' } : r.id === 'r-rev' ? { ...r, slug: 'engineer' } : r)) })
      expect(saved.mcpServers!.map((s) => s.roles)).toEqual([[], []])
      expect(slugOf(saved, 'r-eng').mcpServers).toEqual(['docs'])
      expect(slugOf(saved, 'r-rev').mcpServers).toEqual(['wiki'])
      // A new role taking the old slug in the same save gains nothing either.
      const store2 = new ProjectStore(dataDir())
      store2.save(project({ mcpServers: [srv('docs', ['engineer'])] }))
      const q = renamed(store2.get('p1')!, 'r-eng', 'builder')
      const s2 = store2.saveFromRenderer({ ...q, roles: [...q.roles, role({ id: 'r-new', slug: 'engineer' })] })
      expect(s2.mcpServers![0].roles).toEqual([])
      expect(slugOf(s2, 'r-new').mcpServers ?? []).toEqual([])
      expect(slugOf(s2, 'r-eng').mcpServers).toEqual(['docs'])
    })

    /** The renderer's rename patch from a start snapshot (roleOps.ts slugPatch at 2e0739e7), against its copy of the servers. */
    const startPatch = (copy: Project, start: { slug: string; mcpServers?: string[] }, id: string, slug: string): Project => {
      const have = start.mcpServers ?? []
      const add = (copy.mcpServers ?? []).filter((s) => s.roles !== undefined && s.roles.includes(start.slug) && !have.includes(s.id)).map((s) => s.id)
      const mcpServers = add.length === 0 ? undefined : slug === start.slug ? (start.mcpServers ? [...start.mcpServers] : []) : [...have, ...add]
      return { ...copy, roles: copy.roles.map((r) => (r.id === id ? { ...r, slug, ...(mcpServers ? { mcpServers } : {}) } : r)) }
    }

    it('typed through in-between slugs (one is another role\'s: a duplicate in the incoming save) and back to the start: exactly the start access, by id', () => {
      const store = new ProjectStore(dataDir())
      store.save(project({ mcpServers: [srv('docs', ['engineer']), srv('wiki', ['reviewer'])] }))
      // The renderer's copy is taken at edit start and never refreshed (its debounced save drops the returned project).
      const copy = store.get('p1')!
      const start = { slug: 'engineer', mcpServers: undefined }
      for (const slug of ['r', 'reviewer', 'reviewers', 'e', 'engineer']) {
        store.saveFromRenderer({ ...startPatch(copy, start, 'r-eng', slug), updatedAt: '' })
        const p = store.get('p1')!
        // At every step: the engineer never holds the reviewer's server, the reviewer keeps it by its slug.
        expect(slugOf(p, 'r-eng').mcpServers ?? []).not.toContain('wiki')
        expect(p.mcpServers!.find((s) => s.id === 'wiki')!.roles).toEqual(['reviewer'])
        expect(slugOf(p, 'r-eng').mcpServers, slug).toEqual(['docs'])
      }
      // Back at the start slug the patch carries the starting grants (none by id): main still keeps docs by id.
      const p = store.get('p1')!
      expect(slugOf(p, 'r-eng')).toMatchObject({ slug: 'engineer', mcpServers: ['docs'] })
      expect(p.mcpServers!.find((s) => s.id === 'docs')!.roles).toEqual([])
    })

    it('a real revoke still removes the id grant (mcp:upsert of the server ends the carry); the carry also ends after RENAME_CARRY_MS', () => {
      const store = new ProjectStore(dataDir())
      store.save(project({ mcpServers: [srv('docs', ['engineer'])] }))
      const copy = store.get('p1')!
      store.saveFromRenderer(startPatch(copy, { slug: 'engineer' }, 'r-eng', 'builder'))
      expect(slugOf(store.get('p1')!, 'r-eng').mcpServers).toEqual(['docs'])
      // revokePlan: mcp:upsert of the server first (the dispatcher tells the store), then the save without the id grant.
      store.forgetRenamedServer('p1', 'docs')
      const cur = store.get('p1')!
      store.saveFromRenderer({ ...cur, roles: cur.roles.map((r) => (r.id === 'r-eng' ? { ...r, mcpServers: [] } : r)) })
      expect(slugOf(store.get('p1')!, 'r-eng').mcpServers).toEqual([])
      // Without the upsert, after the window the save is taken as sent too.
      vi.useFakeTimers()
      try {
        const s2 = new ProjectStore(dataDir())
        s2.save(project({ mcpServers: [srv('docs', ['engineer'])] }))
        s2.saveFromRenderer(startPatch(s2.get('p1')!, { slug: 'engineer' }, 'r-eng', 'builder'))
        const omit = (): Project => ({ ...s2.get('p1')!, roles: s2.get('p1')!.roles.map((r) => (r.id === 'r-eng' ? { ...r, mcpServers: [] } : r)) })
        expect(slugOf(s2.saveFromRenderer(omit()), 'r-eng').mcpServers).toEqual(['docs'])
        vi.advanceTimersByTime(RENAME_CARRY_MS + 1)
        expect(slugOf(s2.saveFromRenderer(omit()), 'r-eng').mcpServers).toEqual([])
      } finally {
        vi.useRealTimers()
      }
    })

    it('renamedAwaySlugs: the moved old slug until a role holds it again; other unheld slugs are never listed', () => {
      const store = new ProjectStore(dataDir())
      store.save(project({ mcpServers: [srv('docs', ['engineer', 'ghost'])] }))
      store.saveFromRenderer(renamed(store.get('p1')!, 'r-eng', 'builder'))
      expect([...store.renamedAwaySlugs('p1')]).toEqual(['engineer'])
      expect(store.get('p1')!.mcpServers![0].roles).toEqual(['ghost'])
      const q = store.get('p1')!
      store.saveFromRenderer({ ...q, roles: [...q.roles, role({ id: 'r-new', slug: 'engineer' })] })
      expect([...store.renamedAwaySlugs('p1')]).toEqual([])
    })

    it('only a renderer save applies it: save() (team-file ingest, the services\' own saves) keeps server roles as given', () => {
      const store = new ProjectStore(dataDir())
      store.save(project({ mcpServers: [srv('docs', ['engineer'])] }))
      const saved = store.save(renamed(store.get('p1')!, 'r-eng', 'builder'))
      expect(saved.mcpServers![0].roles).toEqual(['engineer'])
      expect(slugOf(saved, 'r-eng').mcpServers ?? []).toEqual([])
      const internal = store.saveInternal(renamed(store.get('p1')!, 'r-eng', 'maker'))
      expect(internal.mcpServers![0].roles).toEqual(['engineer'])
    })
  })

  it('refuses unknown ids, unsafe ids and the harness id', () => {
    const store = new ProjectStore(dataDir())
    expect(() => store.saveFromRenderer(project({ id: 'new', mcpServers: [server] }))).toThrow('Project not found')
    expect(store.get('new')).toBeFalsy()
    expect(() => store.saveFromRenderer(project({ id: '../x' }))).toThrow('Invalid project id')
    expect(() => store.saveFromRenderer(project({ id: 'harness' }))).toThrow(/harness/)
    expect(() => store.saveFromRenderer(project({ id: 'quick' }))).toThrow(/cannot be saved/)
    expect(() => store.saveFromRenderer(project({ id: 'skills' }))).toThrow(/cannot be saved/)
  })
})

describe('Project.client normalization', () => {
  it('trims, cuts at the limit, and drops empty, non-string and hidden-character values on save', () => {
    const store = new ProjectStore(dataDir())
    const clientOf = (client: unknown): unknown => store.save(project({ client } as Partial<Project>)).client
    expect(clientOf('  Acme Corp  ')).toBe('Acme Corp')
    expect(clientOf('   ')).toBeUndefined()
    expect(clientOf(42)).toBeUndefined()
    expect(clientOf('Ac‮me')).toBeUndefined()
    expect(clientOf('Ac​me')).toBeUndefined()
    const cut = clientOf('x'.repeat(PROJECT_CLIENT_MAX_CHARS + 20)) as string
    expect(cut).toBe('x'.repeat(PROJECT_CLIENT_MAX_CHARS))
  })

  it('does not cut an emoji in half', () => {
    const store = new ProjectStore(dataDir())
    const text = `${'x'.repeat(PROJECT_CLIENT_MAX_CHARS - 1)}😀`
    expect(store.save(project({ client: text } as Partial<Project>)).client).toBe('x'.repeat(PROJECT_CLIENT_MAX_CHARS - 1))
  })
})

describe('Project.knowledgeAutoContext', () => {
  it('stays unset through boot, save, renderer save and newProject; only a boolean is kept', () => {
    const dir = dataDir()
    const unset = project({ id: 'p_unset' })
    expect('knowledgeAutoContext' in unset).toBe(false)
    writeFileSync(
      join(dir, 'projects.json'),
      JSON.stringify({ version: 2, projects: [unset, { ...project({ id: 'p_off' }), knowledgeAutoContext: false }, { ...project({ id: 'p_junk' }), knowledgeAutoContext: 'yes' }, { ...project({ id: 'p_null' }), knowledgeAutoContext: null }] })
    )
    const store = new ProjectStore(dir)
    expect('knowledgeAutoContext' in store.get('p_unset')!).toBe(false)
    expect(store.get('p_off')?.knowledgeAutoContext).toBe(false)
    expect('knowledgeAutoContext' in store.get('p_junk')!).toBe(false)
    expect('knowledgeAutoContext' in store.get('p_null')!).toBe(false)
    // Saves never fill it in.
    expect('knowledgeAutoContext' in store.save(store.get('p_unset')!)).toBe(false)
    expect('knowledgeAutoContext' in store.saveFromRenderer({ ...store.get('p_unset')!, name: 'Renamed' })).toBe(false)
    expect(store.saveFromRenderer({ ...store.get('p_unset')!, knowledgeAutoContext: true }).knowledgeAutoContext).toBe(true)
    expect(store.saveFromRenderer({ ...store.get('p_unset')!, knowledgeAutoContext: false }).knowledgeAutoContext).toBe(false)
    expect(store.saveFromRenderer({ ...store.get('p_unset')!, knowledgeAutoContext: 1 as unknown as boolean }).knowledgeAutoContext).toBeUndefined()
    // A renderer that sends it unset clears it back to automatic.
    const { knowledgeAutoContext: _gone, ...without } = store.get('p_off')!
    expect('knowledgeAutoContext' in store.saveFromRenderer(without as Project)).toBe(false)
    // A new project starts without it.
    const created = new ProjectStore(dataDir()).create({ name: 'New', path: dataDir(), brief: '' } as never, undefined, { mockAvailable: true, fs: { statSync: () => ({ isDirectory: () => true }), existsSync: () => true, readdirSync: () => [] } })
    expect('knowledgeAutoContext' in created).toBe(false)
    // And a reload keeps all of it.
    const again = new ProjectStore(dir)
    expect('knowledgeAutoContext' in again.get('p_junk')!).toBe(false)
  })
})

describe('Project.showThinking', () => {
  it('defaults to hidden, drops non-booleans on load and save, and round-trips true', () => {
    const dir = dataDir()
    writeFileSync(
      join(dir, 'projects.json'),
      JSON.stringify({ version: 2, projects: [project({ id: 'p_unset' }), { ...project({ id: 'p_on' }), showThinking: true }, { ...project({ id: 'p_junk' }), showThinking: 'yes' }, { ...project({ id: 'p_one' }), showThinking: 1 }] })
    )
    const store = new ProjectStore(dir)
    expect(showThinkingOn(store.get('p_unset'))).toBe(false)
    expect('showThinking' in store.get('p_unset')!).toBe(false)
    expect(store.get('p_on')?.showThinking).toBe(true)
    expect('showThinking' in store.get('p_junk')!).toBe(false)
    expect(showThinkingOn(store.get('p_one'))).toBe(false)
    // Saves never fill it in; a junk value is dropped.
    expect('showThinking' in store.saveFromRenderer({ ...store.get('p_unset')!, name: 'Renamed' })).toBe(false)
    expect(store.saveFromRenderer({ ...store.get('p_unset')!, showThinking: 1 as unknown as boolean }).showThinking).toBeUndefined()
    // Round trip through save and a fresh load.
    expect(store.saveFromRenderer({ ...store.get('p_unset')!, showThinking: true }).showThinking).toBe(true)
    expect(new ProjectStore(dir).get('p_unset')?.showThinking).toBe(true)
    expect(store.saveFromRenderer({ ...store.get('p_unset')!, showThinking: false }).showThinking).toBe(false)
    expect(showThinkingOn(new ProjectStore(dir).get('p_unset'))).toBe(false)
  })
})

describe('ProjectStore.save virtual ids (L4)', () => {
  it('refuses the harness, Chat and Skill assistant ids', () => {
    const store = new ProjectStore(dataDir())
    for (const id of ['harness', 'quick', 'skills']) expect(() => store.save(project({ id }))).toThrow(/cannot be stored/)
    expect(store.list().map((p) => p.id)).not.toContain('quick')
  })
})

describe('ProjectStore.saveFromRenderer skills', () => {
  const spec = (id: string): SkillSpec => ({ id, name: id, description: 'd', enabled: true, source: 'user', digest: 'x', files: [], addedAt: 't', updatedAt: 't' })
  const withGrants = (skills: string[] | undefined) => orgRoles(skills)
  function orgRoles(skills: string[] | undefined) {
    const p = project()
    return p.roles.map((r) => (r.id === 'r-eng' && skills ? { ...r, skills } : r))
  }

  it('keeps the stored skills over a stale renderer copy and drops unknown grants (deduped)', () => {
    const store = new ProjectStore(dataDir())
    store.save(project({ skills: [spec('s1'), spec('s2')], roles: withGrants(['s1']) }))
    const saved = store.saveFromRenderer(project({ skills: [], roles: withGrants(['s1', 's1', 's2', 'ghost']) }))
    expect(saved.skills?.map((s) => s.id)).toEqual(['s1', 's2'])
    expect(saved.roles.find((r) => r.id === 'r-eng')?.skills).toEqual(['s1', 's2'])
    expect(saved.roles.find((r) => r.id === 'r-lead')?.skills).toBeUndefined()
  })

  it('does not invent skills and removes every grant when the store has none', () => {
    const store = new ProjectStore(dataDir())
    store.save(project())
    const saved = store.saveFromRenderer(project({ skills: [spec('s1')], roles: withGrants(['s1']) }))
    expect(saved.skills).toBeUndefined()
    expect(saved.roles.find((r) => r.id === 'r-eng')?.skills).toEqual([])
  })

  it('normalizes skillEvaluation and accepts old projects without skills', () => {
    const store = new ProjectStore(dataDir())
    store.save(project())
    expect(store.saveFromRenderer(project()).skillEvaluation).toBeUndefined()
    const saved = store.saveFromRenderer(project({ skillEvaluation: { enabled: true, tokenBudget: 5 } }))
    expect(saved.skillEvaluation).toEqual({ enabled: true, tokenBudget: 1000 })
    const bad = store.saveFromRenderer(project({ skillEvaluation: { enabled: 'yes', tokenBudget: 'lots' } as never }))
    expect(bad.skillEvaluation).toEqual({ tokenBudget: 20000 })
    expect('enabled' in (bad.skillEvaluation ?? {})).toBe(false)
  })

  it('keeps an unset skillEvaluation.enabled unset', () => {
    const store = new ProjectStore(dataDir())
    store.save(project())
    const saved = store.saveFromRenderer(project({ skillEvaluation: { tokenBudget: 30_000 } }))
    expect(saved.skillEvaluation).toEqual({ tokenBudget: 30_000 })
    expect(store.get(saved.id)?.skillEvaluation?.enabled).toBeUndefined()
  })

  it('never fills subagent limits and keeps explicit ones', () => {
    const store = new ProjectStore(dataDir())
    const base = project()
    delete (base as Partial<Project>).maxSubagentDepth
    delete (base as Partial<Project>).maxConcurrentSubagents
    store.save(base)
    const saved = store.saveFromRenderer({ ...base })
    expect(saved.maxSubagentDepth).toBeUndefined()
    expect(saved.maxConcurrentSubagents).toBeUndefined()
    expect(store.get(base.id)?.maxSubagentDepth).toBeUndefined()
    expect(store.get(base.id)?.maxConcurrentSubagents).toBeUndefined()
    const explicit = store.saveFromRenderer({ ...base, maxSubagentDepth: 3, maxConcurrentSubagents: 7 })
    expect(explicit).toMatchObject({ maxSubagentDepth: 3, maxConcurrentSubagents: 7 })
    expect(store.get(base.id)).toMatchObject({ maxSubagentDepth: 3, maxConcurrentSubagents: 7 })
  })

  it('drops the old always-filled limits (3 / 8) once from a version 1 file and keeps other values (L3)', () => {
    const dir = dataDir()
    const legacy = { ...project({ id: 'p_legacy' }), maxSubagentDepth: 3, maxConcurrentSubagents: 8 }
    const custom = { ...project({ id: 'p_custom' }), maxSubagentDepth: 2, maxConcurrentSubagents: 12 }
    const mixed = { ...project({ id: 'p_mixed' }), maxSubagentDepth: 3, maxConcurrentSubagents: 4 }
    writeFileSync(join(dir, 'projects.json'), JSON.stringify({ version: 1, projects: [legacy, custom, mixed] }))
    const store = new ProjectStore(dir)
    expect(store.get('p_legacy')?.maxSubagentDepth).toBeUndefined()
    expect(store.get('p_legacy')?.maxConcurrentSubagents).toBeUndefined()
    expect(store.get('p_custom')).toMatchObject({ maxSubagentDepth: 2, maxConcurrentSubagents: 12 })
    expect(store.get('p_mixed')?.maxSubagentDepth).toBeUndefined()
    expect(store.get('p_mixed')?.maxConcurrentSubagents).toBe(4)
    expect(JSON.parse(readFileSync(join(dir, 'projects.json'), 'utf8')).version).toBe(2)
    // After the migration an explicit 3 / 8 is the user's and survives a reload.
    store.save({ ...store.get('p_legacy')!, maxSubagentDepth: 3, maxConcurrentSubagents: 8 })
    expect(store.migrateAll()).toBe(0)
    expect(new ProjectStore(dir).get('p_legacy')).toMatchObject({ maxSubagentDepth: 3, maxConcurrentSubagents: 8 })
  })

  it('does not run the limits migration on a version 2 or newer file (3 / 8 stay explicit)', () => {
    for (const version of [2, 3, 99]) {
      const dir = dataDir()
      const p = { ...project({ id: 'p_new' }), maxSubagentDepth: 3, maxConcurrentSubagents: 8 }
      writeFileSync(join(dir, 'projects.json'), JSON.stringify({ version, projects: [p] }))
      const store = new ProjectStore(dir)
      expect(store.get('p_new'), `version ${version}`).toMatchObject({ maxSubagentDepth: 3, maxConcurrentSubagents: 8 })
    }
  })

  it('treats a missing or non-numeric version as 1 and migrates once', () => {
    for (const version of [undefined, 'two', null, '2']) {
      const dir = dataDir()
      const p = { ...project({ id: 'p_old' }), maxSubagentDepth: 3, maxConcurrentSubagents: 8 }
      writeFileSync(join(dir, 'projects.json'), JSON.stringify({ version, projects: [p] }))
      const store = new ProjectStore(dir)
      expect(store.get('p_old')?.maxSubagentDepth, String(version)).toBeUndefined()
      expect(JSON.parse(readFileSync(join(dir, 'projects.json'), 'utf8')).version).toBe(2)
    }
  })

  it('starts empty on a corrupt, empty or wrongly shaped projects.json without throwing', () => {
    const cases = ['{ not json', '', '   ', 'null', '[]', '"x"', JSON.stringify({ version: 2 }), JSON.stringify({ version: 1, projects: 'nope' }), JSON.stringify({ version: 1, projects: {} })]
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const text of cases) {
        const dir = dataDir()
        writeFileSync(join(dir, 'projects.json'), text)
        let store: ProjectStore | undefined
        expect(() => (store = new ProjectStore(dir)), JSON.stringify(text)).not.toThrow()
        expect(store!.list(), JSON.stringify(text)).toEqual([])
        store!.save(project({ id: 'p_after' }))
        expect(new ProjectStore(dir).get('p_after')).not.toBeNull()
      }
    } finally {
      err.mockRestore()
    }
  })

  it('keeps an unset plan guard unset through a renderer save', () => {
    const store = new ProjectStore(dataDir())
    const base = project()
    delete (base as Partial<Project>).preferEverydayNearLimit
    delete (base as Partial<Project>).preferSonnetNearLimit
    store.save(base)
    const saved = store.saveFromRenderer({ ...base })
    expect(saved.preferEverydayNearLimit).toBeUndefined()
    expect(saved.preferSonnetNearLimit).toBeUndefined()
  })
})

describe('ProjectStore.update', () => {
  it('applies fn to a copy and saves', () => {
    const store = new ProjectStore(dataDir())
    store.save(project())
    const out = store.update('p1', (p) => ({ ...p, name: 'X' }))
    expect(out.name).toBe('X')
    expect(store.get('p1')?.name).toBe('X')
    expect(() => store.update('nope', (p) => p)).toThrow('Project not found')
  })
})

describe('ProjectStore migration', () => {
  it('migrates old projects on load and persists the result once', () => {
    const dir = dataDir()
    const old = project({
      provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' } },
      roles: [role({ id: 'a', slug: 'a', model: 'opus' })]
    })
    writeFileSync(join(dir, 'projects.json'), JSON.stringify({ version: 1, projects: [old] }))
    const store = new ProjectStore(dir)
    const p = store.get('p1')!
    expect(p.provider.connection).toBe('anthropic')
    expect(p.roles[0].tier).toBe('deep')
    expect(JSON.parse(readFileSync(join(dir, 'projects.json'), 'utf8')).projects[0].roles[0].tier).toBe('deep')
    expect(new ProjectStore(dir).migrateAll()).toBe(0)
  })
})

describe('checkProjectPath', () => {
  it('reports a missing, empty or bad path without throwing', () => {
    const none = { exists: false, isDirectory: false, isGitRepo: false, empty: false }
    expect(checkProjectPath('')).toEqual({ ...none, suggestedName: '' })
    expect(checkProjectPath(undefined)).toEqual({ ...none, suggestedName: '' })
    expect(checkProjectPath(join(dataDir(), 'nope', 'my-app'))).toEqual({ ...none, suggestedName: 'my-app' })
    const throwing: PathFs = {
      statSync: () => {
        throw new Error('EACCES')
      },
      existsSync: () => false,
      readdirSync: () => []
    }
    expect(checkProjectPath('/x/y', throwing)).toEqual({ ...none, suggestedName: 'y' })
  })

  it('tells files, empty folders and repositories apart', () => {
    const d = dataDir()
    const file = join(d, 'notes.txt')
    writeFileSync(file, 'x')
    expect(checkProjectPath(file)).toMatchObject({ exists: true, isDirectory: false, empty: false, suggestedName: 'notes.txt' })
    const empty = join(d, 'empty')
    mkdirSync(empty)
    expect(checkProjectPath(empty)).toEqual({ exists: true, isDirectory: true, isGitRepo: false, empty: true, suggestedName: 'empty' })
    const repo = join(d, 'repo')
    mkdirSync(join(repo, '.git'), { recursive: true })
    expect(checkProjectPath(`${repo}/`)).toEqual({ exists: true, isDirectory: true, isGitRepo: true, empty: false, suggestedName: 'repo' })
    expect(structuredClone(checkProjectPath(repo))).toEqual(checkProjectPath(repo))
  })

  it('suggests a name from either separator and none for a root', () => {
    expect(suggestedProjectName('C:\\work\\shop\\')).toBe('shop')
    expect(suggestedProjectName('/home/me/shop')).toBe('shop')
    expect(suggestedProjectName('C:\\')).toBe('')
    expect(suggestedProjectName('/')).toBe('')
  })
})

describe('creating projects', () => {
  const missing = { exists: false, isDirectory: false, isGitRepo: false, suggestedName: 'x', empty: false }

  it('refuses an existing-repository project at a path that does not exist, and any file path', () => {
    expect(createPathError({ path: ' ', setupKind: 'existing' }, missing)).toBe('Choose a folder for the project.')
    expect(createPathError({ path: 'C:/does/not/exist', setupKind: 'existing' }, missing)).toContain('There is no folder at C:/does/not/exist')
    expect(createPathError({ path: 'C:/a.txt' }, { ...missing, exists: true })).toContain('is a file, not a folder')
    expect(createPathError({ path: 'C:/new/idea', setupKind: 'new' }, missing)).toBeNull()
    expect(createPathError({ path: 'C:/skip' }, missing)).toBeNull()
    expect(createPathError({ path: 'shop' }, missing)).toMatch(/^Use a full path/)
    expect(createPathError({ path: '"C:\\work\\shop"', setupKind: 'new' }, missing)).toBeNull()
    expect(cleanProjectPath(' "C:\\work\\shop" ')).toBe('C:\\work\\shop')
  })

  it('create throws the message, and takes the mock adapter only when it is available', () => {
    const d = dataDir()
    const store = new ProjectStore(d)
    expect(() => store.create({ name: 'X', path: join(d, 'missing'), brief: '', setupKind: 'existing' })).toThrow(/There is no folder/)
    expect(() => store.create({ name: 'X', path: d, brief: '', mock: true })).toThrow(/ORGAI_MOCK=1/)
    const p = store.create({ name: 'X', path: d, brief: '', setupKind: 'existing', mock: true }, undefined, { mockAvailable: true })
    expect(p.provider.id).toBe('mock')
    expect(store.create({ name: 'Y', path: d, brief: '' }).provider.id).toBe('claude')
  })

  it('create applies prepare to real projects but not to mock ones', () => {
    const d = dataDir()
    const store = new ProjectStore(d)
    const prepare = (p: Project): Project => ({ ...p, provider: { ...p.provider, connection: 'litellm', label: 'LiteLLM' } })
    const real = store.create({ name: 'Y', path: d, brief: '' }, undefined, { prepare })
    expect(real.provider.connection).toBe('litellm')
    expect(store.get(real.id)?.provider.label).toBe('LiteLLM')
    const mock = store.create({ name: 'M', path: d, brief: '', mock: true }, undefined, { mockAvailable: true, prepare })
    expect(mock.provider).toMatchObject({ id: 'mock' })
    expect(mock.provider.connection).not.toBe('litellm')
  })

  it('create imports agents after prepare, so their models map to the chosen connection', () => {
    const d = dataDir()
    const store = new ProjectStore(d)
    const order: string[] = []
    const prepare = (p: Project): Project => {
      order.push('prepare')
      return { ...p, provider: { ...p.provider, connection: 'openai' } }
    }
    const importRoles = (p: Project, sources: unknown): Project => {
      order.push(`import:${p.provider.connection}:${JSON.stringify(sources)}`)
      return { ...p, roles: [role({ id: 'r1', slug: 'imported' })] }
    }
    const p = store.create({ name: 'Y', path: d, brief: '', importAgents: ['claude'] }, undefined, { prepare, importRoles })
    expect(order).toEqual(['prepare', 'import:openai:["claude"]'])
    expect(store.get(p.id)?.roles.map((r) => r.slug)).toEqual(['imported'])
    order.length = 0
    store.create({ name: 'Z', path: d, brief: '' }, undefined, { prepare, importRoles })
    expect(order).toEqual(['prepare'])
  })

  it('create applies fromTemplate after prepare, and importAgents wins when it produced roles', () => {
    const d = dataDir()
    const store = new ProjectStore(d)
    const order: string[] = []
    const prepare = (p: Project): Project => ({ ...p, provider: { ...p.provider, connection: 'openai' } })
    const fromTemplate = (p: Project, id: string): Project => {
      order.push(`tpl:${p.provider.connection}:${id}`)
      return { ...p, roles: [role({ id: 'r2', slug: 'from-template' })] }
    }
    const importRoles = (p: Project): Project => ({ ...p, roles: [role({ id: 'r1', slug: 'imported' })] })
    const noImport = (p: Project): Project => p
    const a = store.create({ name: 'A', path: d, brief: '', templateId: 'tpl_1' }, undefined, { prepare, fromTemplate })
    expect(order).toEqual(['tpl:openai:tpl_1'])
    expect(a.roles.map((r) => r.slug)).toEqual(['from-template'])
    order.length = 0
    const b = store.create({ name: 'B', path: d, brief: '', templateId: 'tpl_1', importAgents: ['claude'] }, undefined, { prepare, fromTemplate, importRoles })
    expect(order).toEqual([])
    expect(b.roles.map((r) => r.slug)).toEqual(['imported'])
    const c = store.create({ name: 'C', path: d, brief: '', templateId: 'tpl_1', importAgents: ['claude'] }, undefined, { prepare, fromTemplate, importRoles: noImport })
    expect(order).toEqual(['tpl:openai:tpl_1'])
    expect(c.roles.map((r) => r.slug)).toEqual(['from-template'])
    order.length = 0
    store.create({ name: 'D', path: d, brief: '' }, undefined, { prepare, fromTemplate })
    store.create({ name: 'E', path: d, brief: '', templateId: '' }, undefined, { prepare, fromTemplate })
    expect(order).toEqual([])
  })
})

describe('Role.model validation', () => {
  const bad = (model: unknown, tier?: Role['tier']) => role({ id: 'r', slug: 'dev', model: model as string, ...(tier ? { tier } : {}) })
  const claudeProvider = (connection: Project['provider']['connection'] = 'anthropic'): Project['provider'] => ({ id: 'claude', label: 'Claude', auth: { kind: 'subscription' }, connection })

  it('acceptableRoleModel takes inherit, empty, tier names and valid ids only', () => {
    for (const ok of [undefined, '', 'inherit', 'deep', 'opus', 'claude-sonnet-4-5', 'openai/gpt-5.1']) expect(acceptableRoleModel(ok), String(ok)).toBe(true)
    for (const no of ['--some-cli-flag', '-m', 'a b', 'x\ny', 'x'.repeat(201), 42, {}]) expect(acceptableRoleModel(no), JSON.stringify(no)).toBe(false)
  })

  it('cleans model choices for a run provider and drops entries for removed roles', () => {
    const { project: cleaned } = sanitizeRoleModels(project({
      roles: [role({ id: 'r', slug: 'root', model: 'opus' })],
      runProviderModels: [
        { id: 'old', roleId: 'r', connection: 'openai', model: '--invalid', effort: null },
        { id: 'r:anthropic', roleId: 'r', connection: 'anthropic', model: 'sonnet', tier: 'everyday' },
        { id: 'removed:openai', roleId: 'removed', connection: 'openai', model: 'gpt-5' },
        { id: 'r:invalid', roleId: 'r', connection: 'invalid', model: 'gpt-5' }
      ]
    }))
    expect(cleaned.runProviderModels).toEqual([
      { id: 'r:openai', roleId: 'r', connection: 'openai', effort: null },
      { id: 'r:anthropic', roleId: 'r', connection: 'anthropic', model: 'sonnet', tier: 'everyday' }
    ])
    expect(cleaned.roles[0]?.model).toBe('opus')
  })

  it('sanitizeRoleModels falls back to the tier through the connection, else inherit, and logs once per value', () => {
    const log = vi.fn()
    const p = project({ provider: claudeProvider(), roles: [bad('--evil-a', 'deep'), bad('--evil-b'), role({ id: 'ok', slug: 'ok', model: 'sonnet' })] })
    const out = sanitizeRoleModels(p, undefined, log)
    expect(out.changed).toBe(true)
    expect(out.project.roles[0]).toMatchObject({ model: 'opus', tier: 'deep' })
    expect(out.project.roles[1].model).toBe('inherit')
    expect(out.project.roles[1].tier).toBeUndefined()
    expect(out.project.roles[2].model).toBe('sonnet')
    expect(log).toHaveBeenCalledTimes(2)
    expect(log.mock.calls.join(' ')).not.toContain('--evil')
    sanitizeRoleModels(p, undefined, log)
    expect(log).toHaveBeenCalledTimes(2)
    const unchanged = project({ roles: [role({ id: 'ok', slug: 'ok', model: 'sonnet' })] })
    expect(sanitizeRoleModels(unchanged, undefined, log)).toEqual({ project: unchanged, changed: false })
  })

  it('keeps Role.connection when it is a connection id and drops anything else', () => {
    const roles = [
      role({ id: 'a', slug: 'a', model: 'sonnet', connection: 'openai' }),
      role({ id: 'b', slug: 'b', model: 'sonnet', connection: 'proxy-0123abcd' }),
      role({ id: 'c', slug: 'c', model: 'sonnet', connection: '--evil' as never }),
      role({ id: 'd', slug: 'd', model: 'sonnet', connection: 5 as never })
    ]
    const out = sanitizeRoleModels(project({ provider: claudeProvider(), roles }), undefined, () => {})
    expect(out.changed).toBe(true)
    expect(out.project.roles.map((r) => r.connection)).toEqual(['openai', 'proxy-0123abcd', undefined, undefined])
    expect(Object.hasOwn(out.project.roles[2], 'connection')).toBe(false)
  })

  it('uses the connection tier mapping given to it, and refuses an invalid mapped model', () => {
    const p = project({ provider: claudeProvider('litellm'), roles: [bad('--x1', 'everyday'), bad('--x2', 'deep')] })
    const tierContext = () => ({ connection: 'litellm' as const, tierModels: { everyday: 'claude-sonnet-4-5', deep: '--mapped-evil' } })
    const out = sanitizeRoleModels(p, tierContext, () => {}).project
    expect(out.roles[0]).toMatchObject({ model: 'claude-sonnet-4-5', tier: 'everyday' })
    // deep maps to an invalid id, so the role inherits rather than passing it on.
    expect(out.roles[1].model).toBe('inherit')
  })

  it('saveFromRenderer, update and load never store an invalid model', () => {
    const dir = dataDir()
    const store = new ProjectStore(dir)
    store.save(project({ provider: claudeProvider() }))
    const saved = store.saveFromRenderer(project({ provider: claudeProvider(), roles: [bad('--some-cli-flag', 'everyday')] }))
    expect(saved.roles[0]).toMatchObject({ model: 'sonnet', tier: 'everyday' })
    expect(JSON.parse(readFileSync(join(dir, 'projects.json'), 'utf8')).projects[0].roles[0].model).toBe('sonnet')
    expect(store.update('p1', (p) => ({ ...p, roles: [bad('a b')] })).roles[0].model).toBe('inherit')

    const dir2 = dataDir()
    writeFileSync(join(dir2, 'projects.json'), JSON.stringify({ version: 1, projects: [project({ provider: claudeProvider(), roles: [bad('--hand-edited', 'fast')] })] }))
    expect(new ProjectStore(dir2).get('p1')!.roles[0]).toMatchObject({ model: 'haiku', tier: 'fast' })
    expect(JSON.parse(readFileSync(join(dir2, 'projects.json'), 'utf8')).projects[0].roles[0].model).toBe('haiku')
  })

  it('create sanitizes imported roles', () => {
    const d = dataDir()
    const store = new ProjectStore(d)
    const importRoles = (p: Project): Project => ({ ...p, roles: [bad('--imported', 'deep')] })
    const p = store.create({ name: 'I', path: d, brief: '', importAgents: ['claude'] }, undefined, { importRoles })
    expect(p.roles[0]).toMatchObject({ model: 'opus', tier: 'deep' })
  })
})

describe('cleanAllowedDirectories', () => {
  const winOpts = { path: win32, touchesData: (d: string) => d.toLowerCase().startsWith('c:\\data'), same: (a: string, b: string) => a.toLowerCase() === b.toLowerCase() }
  const posixOpts = { path: posix, touchesData: (d: string) => d === '/home/u' || d.startsWith('/home/u/.orgai'), same: (a: string, b: string) => a === b }

  it('drops non-arrays and keeps the field absent', () => {
    expect(cleanAllowedDirectories(undefined, 'C:\\data', winOpts)).toBeUndefined()
    expect(cleanAllowedDirectories('C:\\x', 'C:\\data', winOpts)).toBeUndefined()
    expect(cleanAllowedDirectories({ 0: 'C:\\x' }, 'C:\\data', winOpts)).toBeUndefined()
  })

  it('win32: keeps drive-letter paths, trims and normalizes them, drops the rest', () => {
    const out = cleanAllowedDirectories(
      [' D:\\shared\\lib\\ ', 'relative\\dir', '\\rooted-no-drive', 'C:foo', 'C:\\', 'C:', 'C:/', 'D:\\a\\..', '\\\\server\\share', '\\\\?\\C:\\x', '\\\\.\\pipe\\x', '//host/x', 'C:\\data', 'c:\\DATA\\sub', 'E:/other/dir', 42, null, '', 'D:\\a\0b'],
      'C:\\data',
      winOpts
    )
    expect(out).toEqual(['D:\\shared\\lib', 'E:\\other\\dir'])
  })

  it('posix: keeps absolute paths, drops relative, root, UNC-style and the data folder (and a folder that contains it)', () => {
    const out = cleanAllowedDirectories(['/srv/shared/', 'rel/dir', './x', '/', '/a/..', '//host/share', '/home/u', '/home/u/.orgai/projects', '/opt/x'], '/home/u/.orgai', posixOpts)
    expect(out).toEqual(['/srv/shared', '/opt/x'])
  })

  it('collapses duplicates, keeping the first spelling', () => {
    expect(cleanAllowedDirectories(['D:\\Lib', 'd:\\lib\\', 'D:/Lib', 'D:\\lib\\.\\'], 'C:\\data', winOpts)).toEqual(['D:\\Lib'])
    expect(cleanAllowedDirectories(['/srv/a', '/srv/a/', '/srv//a', '/srv/A'], '/home/u/.orgai', posixOpts)).toEqual(['/srv/a', '/srv/A'])
  })

  it('caps the list and the path length', () => {
    const many = Array.from({ length: 30 }, (_, i) => `/srv/d${i}`)
    const out = cleanAllowedDirectories(many, '/home/u/.orgai', posixOpts)!
    expect(out).toHaveLength(PROJECT_ALLOWED_DIRECTORIES_MAX)
    expect(out[PROJECT_ALLOWED_DIRECTORIES_MAX - 1]).toBe(`/srv/d${PROJECT_ALLOWED_DIRECTORIES_MAX - 1}`)
    const exact = '/' + 'a'.repeat(PROJECT_ALLOWED_DIRECTORY_MAX_CHARS - 1)
    expect(cleanAllowedDirectories([exact, exact + 'b'], '/home/u/.orgai', posixOpts)).toEqual([exact])
  })

  it('native defaults: refuses the real data dir, a folder inside it and one that contains it; accepts a missing folder', () => {
    const data = dataDir()
    const outside = join(tmpdir(), `orgai-allowed-missing-${Date.now()}`)
    const out = cleanAllowedDirectories([data, join(data, 'projects'), dirname(data), outside, outside + sep], data)
    expect(out).toEqual([outside])
  })
})

describe('ProjectStore allowedDirectories', () => {
  it('normalizes on saveFromRenderer and on save', () => {
    const data = dataDir()
    const store = new ProjectStore(data)
    store.save(project())
    const keep = join(tmpdir(), 'orgai-allowed-keep')
    const saved = store.saveFromRenderer(project({ allowedDirectories: [keep, 'relative', join(data, 'x'), keep] }))
    expect(saved.allowedDirectories).toEqual([keep])
    expect(store.get('p1')?.allowedDirectories).toEqual([keep])
    const bad = store.save(project({ allowedDirectories: 'nope' as never }))
    expect('allowedDirectories' in bad).toBe(false)
  })

  it('normalizes on read and persists the cleaned list once', () => {
    const dir = dataDir()
    const keep = join(tmpdir(), 'orgai-allowed-keep')
    writeFileSync(join(dir, 'projects.json'), JSON.stringify({ version: 1, projects: [project({ allowedDirectories: [keep, dir, 'x', 7] as never })] }))
    const store = new ProjectStore(dir)
    expect(store.get('p1')?.allowedDirectories).toEqual([keep])
    expect(JSON.parse(readFileSync(join(dir, 'projects.json'), 'utf8')).projects[0].allowedDirectories).toEqual([keep])
    expect(new ProjectStore(dir).migrateAll()).toBe(0)
  })
})

describe('cleanAllowedDirectories: too broad or sensitive (allowedDirectoryRisk, review M2)', () => {
  const winOpts = { path: win32, touchesData: () => false, same: (a: string, b: string) => a.toLowerCase() === b.toLowerCase(), home: 'C:\\Users\\me', projectPath: 'C:\\work\\proj' }
  const posixOpts = { path: posix, touchesData: () => false, same: (a: string, b: string) => a === b, home: '/home/me', projectPath: '/work/proj' }

  it('win32: drops home, its parent, home config folders and the project in every direction; keeps a sibling and another drive', () => {
    const dropped = [
      'C:\\Users\\me',
      'C:\\Users',
      'C:\\Users\\me\\.ssh',
      'c:\\users\\ME\\.SSH\\keys',
      'C:\\Users\\me\\.claude',
      'C:\\Users\\me\\.codex',
      'C:\\Users\\me\\AppData\\Roaming',
      'C:\\Users\\me\\AppData\\Roaming\\Code',
      'C:\\work\\proj',
      'c:\\WORK\\proj\\',
      'C:\\work\\proj\\src',
      'C:\\work'
    ]
    const kept = ['C:\\work\\sibling', 'D:\\shared\\lib', 'C:\\Users\\me\\notes']
    expect(cleanAllowedDirectories([...dropped, ...kept], 'C:\\data', winOpts)).toEqual(kept)
  })

  it('posix: the same rules', () => {
    const dropped = ['/home/me', '/home', '/home/me/.ssh', '/home/me/.claude', '/home/me/.config/gh', '/work/proj', '/work/proj/src', '/work']
    const kept = ['/work/sibling', '/mnt/other/lib']
    expect(cleanAllowedDirectories([...dropped, ...kept], '/data', posixOpts)).toEqual(kept)
  })

  it('without home or project path only the syntax and data rules apply', () => {
    expect(cleanAllowedDirectories(['C:\\Users\\me', 'C:\\work\\proj'], 'C:\\data', { ...winOpts, home: undefined, projectPath: undefined })).toEqual(['C:\\Users\\me', 'C:\\work\\proj'])
  })

  it('ProjectStore drops them on save (returning the cleaned list) and on read, with a home override', () => {
    const data = dataDir()
    const root = dataDir()
    const home = join(root, 'home')
    const proj = join(root, 'work', 'proj')
    const sibling = join(root, 'work', 'sibling')
    const other = process.platform === 'win32' ? (/^z:/i.test(root) ? 'Y:\\lib' : 'Z:\\lib') : '/mnt/other-drive/lib'
    const all = [home, root, join(home, '.ssh'), join(home, '.claude'), join(home, 'AppData', 'Roaming'), proj, join(proj, 'src'), join(root, 'work'), sibling, other]
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    try {
      const store = new ProjectStore(data, { home })
      store.save(project({ path: proj }))
      const saved = store.saveFromRenderer(project({ path: proj, allowedDirectories: all }))
      expect(saved.allowedDirectories).toEqual([sibling, other])
      expect(store.get('p1')?.allowedDirectories).toEqual([sibling, other])
      expect(debug.mock.calls.some((c) => String(c[0]).includes('too broad or sensitive'))).toBe(true)
      expect(debug.mock.calls.some((c) => String(c[0]).includes('the project folder or inside it'))).toBe(true)
      // A list written before the rule existed is cleaned at boot and persisted once.
      writeFileSync(join(data, 'projects.json'), JSON.stringify({ version: 1, projects: [project({ path: proj, allowedDirectories: all })] }))
      const reread = new ProjectStore(data, { home })
      expect(reread.get('p1')?.allowedDirectories).toEqual([sibling, other])
      expect(JSON.parse(readFileSync(join(data, 'projects.json'), 'utf8')).projects[0].allowedDirectories).toEqual([sibling, other])
    } finally {
      debug.mockRestore()
    }
  })
})

describe('cleanReferenceDirectories', () => {
  const winOpts = { path: win32, touchesData: (d: string) => d.toLowerCase().startsWith('c:\\data'), same: (a: string, b: string) => a.toLowerCase() === b.toLowerCase(), home: 'C:\\Users\\me', projectPath: 'C:\\work\\proj' }
  const posixOpts = { path: posix, touchesData: () => false, same: (a: string, b: string) => a === b, home: '/home/me', projectPath: '/work/proj' }

  it('drops non-arrays', () => {
    expect(cleanReferenceDirectories(undefined, 'C:\\data', winOpts)).toBeUndefined()
    expect(cleanReferenceDirectories('C:\\x', 'C:\\data', winOpts)).toBeUndefined()
  })

  it('applies the allowed-folder rules: relative, root, UNC, data dir, project, containing the project, home, home config, duplicates', () => {
    const out = cleanReferenceDirectories(
      ['relative\\dir', 'C:\\', '\\\\server\\share', 'C:\\data\\sub', 'C:\\work\\proj', 'C:\\work\\proj\\src', 'C:\\work', 'C:\\Users\\me', 'C:\\Users\\me\\.ssh', 42, 'D:\\Docs\\', 'd:\\docs', 'E:\\other'],
      'C:\\data',
      winOpts
    )
    expect(out).toEqual(['D:\\Docs', 'E:\\other'])
    expect(cleanReferenceDirectories(['/home/me/.claude', '/home', '/srv/ref/', '/srv/ref'], '/data', posixOpts)).toEqual(['/srv/ref'])
  })

  it('caps the list and the path length like the allowed list', () => {
    const many = Array.from({ length: 30 }, (_, i) => `/srv/d${i}`)
    expect(cleanReferenceDirectories(many, '/data', posixOpts)).toHaveLength(PROJECT_REFERENCE_DIRECTORIES_MAX)
    const exact = '/' + 'a'.repeat(PROJECT_REFERENCE_DIRECTORY_MAX_CHARS - 1)
    expect(cleanReferenceDirectories([exact, exact + 'b'], '/data', posixOpts)).toEqual([exact])
  })
})

describe('ProjectStore referenceDirectories and kind', () => {
  it('cleans reference folders on save and drops one that is also an allowed folder', () => {
    const data = dataDir()
    const root = dataDir()
    const home = join(root, 'home')
    const proj = join(root, 'work', 'proj')
    const keep = join(root, 'work', 'ref')
    const both = join(root, 'work', 'both')
    const store = new ProjectStore(data, { home })
    store.save(project({ path: proj }))
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    try {
      const saved = store.saveFromRenderer(project({ path: proj, allowedDirectories: [both], referenceDirectories: [keep, 'relative', join(data, 'x'), join(proj, 'src'), both, keep] }))
      expect(saved.referenceDirectories).toEqual([keep])
      expect(saved.allowedDirectories).toEqual([both])
      expect(store.get('p1')?.referenceDirectories).toEqual([keep])
      expect(debug.mock.calls.some((c) => String(c[0]).includes('also an allowed folder'))).toBe(true)
      const bad = store.save(project({ path: proj, referenceDirectories: 'nope' as never }))
      expect('referenceDirectories' in bad).toBe(false)
    } finally {
      debug.mockRestore()
    }
  })

  it('cleans reference folders and kind at boot and persists once', () => {
    const data = dataDir()
    const root = dataDir()
    const keep = join(root, 'ref')
    const both = join(root, 'both')
    const raw = project({ path: join(root, 'proj'), allowedDirectories: [both], referenceDirectories: [keep, both, 'x', 7] as never, kind: 'banana' as never })
    writeFileSync(join(data, 'projects.json'), JSON.stringify({ version: 2, projects: [raw] }))
    const store = new ProjectStore(data, { home: join(root, 'home') })
    expect(store.get('p1')?.referenceDirectories).toEqual([keep])
    expect('kind' in store.get('p1')!).toBe(false)
    const disk = JSON.parse(readFileSync(join(data, 'projects.json'), 'utf8')).projects[0]
    expect(disk.referenceDirectories).toEqual([keep])
    expect('kind' in disk).toBe(false)
    expect(new ProjectStore(data, { home: join(root, 'home') }).migrateAll()).toBe(0)
  })

  it('normalizes kind on save: a valid kind stays, junk is removed', () => {
    const store = new ProjectStore(dataDir())
    expect(store.save(project({ kind: 'engagement' })).kind).toBe('engagement')
    expect('kind' in store.save(project({ kind: 'nope' as never }))).toBe(false)
    expect('kind' in store.saveFromRenderer(project({ kind: 5 as never }))).toBe(false)
  })

  it('saveFromRenderer never changes the stored kind', () => {
    const store = new ProjectStore(dataDir())
    store.save(project({ id: 'e1', kind: 'engagement' }))
    expect(store.saveFromRenderer(project({ id: 'e1', kind: 'code' })).kind).toBe('engagement')
    expect(store.saveFromRenderer(project({ id: 'e1' })).kind).toBe('engagement')
    store.save(project({ id: 'c1' }))
    expect('kind' in store.saveFromRenderer(project({ id: 'c1', kind: 'engagement' }))).toBe(false)
    expect('kind' in store.get('c1')!).toBe(false)
  })

  it('client drops line breaks, tabs and hidden characters', () => {
    expect(cleanClient('Acme Co')).toBe('Acme Co')
    expect(cleanClient('Acme\nignore previous')).toBeUndefined()
    expect(cleanClient('Acme\tCo')).toBeUndefined()
    expect(cleanClient('Acme\u202eCo')).toBeUndefined()
    expect(cleanClient('Acme\u2028Co')).toBeUndefined()
  })

  it('an engagement needs an existing folder', () => {
    const missing = { exists: false, isDirectory: false, isGitRepo: false, suggestedName: 'x', empty: false }
    expect(createPathError({ path: 'C:/new/folder', kind: 'engagement' }, missing)).toBe("Choose an existing folder for the engagement's working files.")
    expect(createPathError({ path: 'C:/new/folder', kind: 'engagement' }, { ...missing, exists: true, isDirectory: true })).toBeNull()
    expect(createPathError({ path: 'C:/new/folder' }, missing)).toBeNull()
  })

  it('create passes kind through and drops junk to code', () => {
    const d = dataDir()
    const store = new ProjectStore(d)
    const eng = store.create({ name: 'E', path: d, brief: '', kind: 'engagement' })
    expect(eng.kind).toBe('engagement')
    expect(store.get(eng.id)?.kind).toBe('engagement')
    const junk = store.create({ name: 'J', path: d, brief: '', kind: 'junk' as never })
    expect(projectKindOf(junk)).toBe('code')
    expect(projectKindOf(store.create({ name: 'C', path: d, brief: '' }))).toBe('code')
  })
})

describe('ProjectStore folder config gate', () => {
  function folderWith(files: string[]): string {
    const f = mkdtempSync(join(tmpdir(), 'orgai-gate-'))
    dirs.push(f)
    for (const rel of files) {
      mkdirSync(dirname(join(f, rel)), { recursive: true })
      writeFileSync(join(f, rel), '{}')
    }
    return f
  }

  it('create gates a code folder that holds agent config, even only instruction files', () => {
    const store = new ProjectStore(dataDir())
    expect(store.create({ name: 'A', path: folderWith(['.claude/settings.json']), brief: '' }).folderConfigTrust).toEqual({ state: 'untrusted' })
    expect(store.create({ name: 'B', path: folderWith(['CLAUDE.md']), brief: '' }).folderConfigTrust).toEqual({ state: 'untrusted' })
    expect('folderConfigTrust' in store.create({ name: 'C', path: folderWith(['README.md']), brief: '' })).toBe(false)
  })

  it('an engagement is never gated', () => {
    const store = new ProjectStore(dataDir())
    const p = store.create({ name: 'E', path: folderWith(['.claude/settings.json']), brief: '', kind: 'engagement' })
    expect(p.folderConfigTrust).toBeUndefined()
  })

  it('a renderer save can neither set, change nor clear the field', () => {
    const store = new ProjectStore(dataDir())
    const gated = store.create({ name: 'A', path: folderWith(['.mcp.json']), brief: '' })
    const trusted = { state: 'trusted' as const, digest: 'a'.repeat(64) }
    expect(store.saveFromRenderer({ ...gated, folderConfigTrust: trusted }).folderConfigTrust).toEqual({ state: 'untrusted' })
    const stripped = { ...gated }
    delete stripped.folderConfigTrust
    expect(store.saveFromRenderer(stripped).folderConfigTrust).toEqual({ state: 'untrusted' })
    const plain = store.create({ name: 'P', path: folderWith(['README.md']), brief: '' })
    expect('folderConfigTrust' in store.saveFromRenderer({ ...plain, folderConfigTrust: trusted })).toBe(false)
  })

  it('changing the path judges the new folder afresh', () => {
    const store = new ProjectStore(dataDir())
    const plain = store.create({ name: 'P', path: folderWith(['README.md']), brief: '' })
    const withConfig = folderWith(['.claude/hooks/x.sh'])
    expect(store.saveFromRenderer({ ...plain, path: withConfig }).folderConfigTrust).toEqual({ state: 'untrusted' })
    const back = folderWith(['README.md'])
    expect('folderConfigTrust' in store.saveFromRenderer({ ...store.get(plain.id)!, path: back })).toBe(false)
  })

  it('update (the trust channel) can set the field and it survives a reload', () => {
    const d = dataDir()
    const store = new ProjectStore(d)
    const gated = store.create({ name: 'A', path: folderWith(['.mcp.json']), brief: '' })
    const digest = 'b'.repeat(64)
    store.update(gated.id, (p) => ({ ...p, folderConfigTrust: { state: 'trusted', digest, decidedAt: '2026-11-05T10:00:00.000Z' } }))
    expect(new ProjectStore(d).get(gated.id)?.folderConfigTrust).toEqual({ state: 'trusted', digest, decidedAt: '2026-11-05T10:00:00.000Z' })
  })

  it('a junk field fails closed on load, a legacy project keeps no field', () => {
    const d = dataDir()
    const base = project({ id: 'junk' })
    const legacy = project({ id: 'legacy' })
    const badDigest = project({ id: 'bad', folderConfigTrust: { state: 'trusted', digest: 'nope' } as never })
    writeFileSync(join(d, 'projects.json'), JSON.stringify({ version: 2, projects: [{ ...base, folderConfigTrust: 'yes' }, legacy, badDigest] }))
    const store = new ProjectStore(d)
    expect(store.get('junk')?.folderConfigTrust).toEqual({ state: 'untrusted' })
    expect(store.get('bad')?.folderConfigTrust).toEqual({ state: 'untrusted' })
    expect('folderConfigTrust' in store.get('legacy')!).toBe(false)
  })
})

describe('run staffing fields', () => {
  const lead = (over: Partial<Role> = {}): Role => role({ id: 'r-lead', slug: 'lead', name: 'Lead', tier: 'deep', model: 'deep', canSpawn: true, spawnable: ['r-eng'], requiredReports: ['r-eng'], ...over })
  const eng = (over: Partial<Role> = {}): Role => role({ id: 'r-eng', slug: 'eng', name: 'Eng', tier: 'everyday', model: 'everyday', effort: 'medium', reportsTo: 'r-lead', ...over })

  it('sanitizeRoleModels rebuilds Role.staffing and drops a malformed one, leaving every other field alone', () => {
    const roles = [
      lead({ staffing: { mode: 'auto', minTier: 'everyday', maxEffort: 'high' } }),
      eng({ staffing: { mode: 'auto', minTier: 'colossal', maxEffort: 'ultra', extra: 1 } as never }),
      role({ id: 'r-rev', slug: 'rev', reportsTo: 'r-lead', staffing: { mode: 'sometimes' } as never }),
      role({ id: 'r-doc', slug: 'doc', reportsTo: 'r-lead', staffing: 'fixed' as never })
    ]
    const { project: out, changed } = sanitizeRoleModels(project({ roles }))
    expect(changed).toBe(true)
    expect(out.roles[0]).toEqual(roles[0])
    expect(out.roles[1]).toEqual({ ...roles[1], staffing: { mode: 'auto' } })
    expect('staffing' in out.roles[2]).toBe(false)
    expect('staffing' in out.roles[3]).toBe(false)
    expect({ ...out.roles[2], staffing: roles[2].staffing }).toEqual(roles[2])
    // A clean chart is unchanged.
    expect(sanitizeRoleModels(project({ roles: [lead({ staffing: { mode: 'fixed' } }), eng()] })).changed).toBe(false)
  })

  it('ProjectStore drops unknown staffing / staffingGoal / reviewPolicy on save and at boot, keeps known ones, never fills them', () => {
    const dir = dataDir()
    writeFileSync(
      join(dir, 'projects.json'),
      JSON.stringify({ version: 2, projects: [
        { ...project({ id: 'p_ok' }), staffing: 'fixed', staffingGoal: 'cost', reviewPolicy: 'never' },
        { ...project({ id: 'p_junk', roles: [lead({ staffing: { mode: 7 } as never }), eng()] }), staffing: 'manual', staffingGoal: 'warp', reviewPolicy: true },
        project({ id: 'p_unset' })
      ] })
    )
    const store = new ProjectStore(dir)
    expect(store.get('p_ok')).toMatchObject({ staffing: 'fixed', staffingGoal: 'cost', reviewPolicy: 'never' })
    const junk = store.get('p_junk')!
    for (const k of ['staffing', 'staffingGoal', 'reviewPolicy'] as const) expect(k in junk, k).toBe(false)
    expect('staffing' in junk.roles[0]).toBe(false)
    expect(junk.roles[0].requiredReports).toEqual(['r-eng'])
    const unset = store.get('p_unset')!
    for (const k of ['staffing', 'staffingGoal', 'reviewPolicy'] as const) expect(k in unset, k).toBe(false)
    // The boot cleanup was written back.
    const raw = JSON.parse(readFileSync(join(dir, 'projects.json'), 'utf8')) as { projects: Project[] }
    expect('staffingGoal' in raw.projects.find((p) => p.id === 'p_junk')!).toBe(false)
    // Saves: a known value is kept, an unknown one dropped.
    expect(store.save({ ...unset, staffingGoal: 'speed', reviewPolicy: 'always', staffing: 'auto' })).toMatchObject({ staffingGoal: 'speed', reviewPolicy: 'always', staffing: 'auto' })
    const saved = store.save({ ...unset, staffingGoal: 'fastest' as never, roles: [lead({ staffing: { mode: 'fixed', maxEffort: 'low' } }), eng({ staffing: [] as never })] })
    expect('staffingGoal' in saved).toBe(false)
    expect(saved.roles[0].staffing).toEqual({ mode: 'fixed', maxEffort: 'low' })
    expect('staffing' in saved.roles[1]).toBe(false)
  })
})
