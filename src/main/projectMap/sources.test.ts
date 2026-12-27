import { createHash } from 'node:crypto'
import { linkSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeCtx, project, runSummary } from '../runtime/testHelpers'
import type { RuntimeContext } from '../runtime/types'
import { openCodeSources } from './sources'

let base: string
let root: string
let outside: string

vi.mock('../runtime/documentAccess', async (importOriginal) => {
  const original = await importOriginal<typeof import('../runtime/documentAccess')>()
  return {
    ...original,
    prepareReadGlobCheck: (sources: Parameters<typeof original.prepareReadGlobCheck>[0]) =>
      original.prepareReadGlobCheck({ ...sources, home: join(base, 'home'), managedFile: join(base, 'managed.json') })
  }
})

beforeEach(() => {
  base = mkdtempSync(join(realpathSync.native(tmpdir()), 'orgai-project-map-'))
  root = join(base, 'repo')
  outside = join(base, 'outside')
  mkdirSync(root)
  mkdirSync(outside)
})

afterEach(() => rmSync(base, { recursive: true, force: true }))

function put(rel: string, text: string | Buffer = 'const example = 1\n', folder = root): string {
  const abs = join(folder, rel)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, text)
  return abs
}

function context(over: Partial<RuntimeContext> = {}): RuntimeContext {
  return fakeCtx({ project: project({ path: root }), allowedDirectories: () => [outside], referenceDirectories: () => [outside], ...over })
}

function linkDirectory(target: string, at: string): void {
  symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir')
}

describe('project symbol map source access', () => {
  it('lists sorted project code and docs with nested ignore rules and reads an exact path directly', async () => {
    put('.gitignore', '/ignored.md\n**/*.scratch.ts\n!src/keep.scratch.ts\nignoredFolder/\n')
    put('src/.gitignore', 'private-docs/\n*.blocked.ts\n!keep.blocked.ts\n')
    for (const name of ['Guide.rst', 'Readme.mdx', 'docs/ignored.md', 'src/one.py', 'src/keep.scratch.ts', 'src/keep.blocked.ts',
      'ignored.md', 'src/no.scratch.ts', 'src/no.blocked.ts', 'ignoredFolder/file.md', 'src/private-docs/read.md']) put(name)
    const access = (await openCodeSources(context(), () => true))!
    const file = await access.read('src/one.py')
    expect(file).toEqual({ text: 'const example = 1\n', revision: createHash('sha256').update('const example = 1\n').digest('hex') })
    const result = await access.list()
    expect(result.files).toEqual(['Guide.rst', 'Readme.mdx', 'docs/ignored.md', 'src/keep.blocked.ts', 'src/keep.scratch.ts', 'src/one.py'])
    expect(result.partial).toBe(false)
    expect(result.stamps?.get('src/one.py')).toBe(await access.stamp('src/one.py'))
    for (const rel of ['ignored.md', 'src/no.scratch.ts', 'src/no.blocked.ts', 'src/private-docs/read.md']) {
      expect(await access.read(rel)).toBeUndefined()
      expect(await access.stamp(rel)).toBeUndefined()
    }
  })

  it('separates source modules from artifacts, sensitive files and generated code', async () => {
    const allowed = ['packages/app/src/data/index.go','src/ui/outputs/Preview.tsx']
    const hidden = ['outputs/src/main.ts','data/index.go','src/ui/outputs/report.md','src/data/export.sql',
      'src/ui/outputs/secretKey.ts','src/ui/outputs/app.generated.ts','src/ui/outputs/node_modules/index.ts']
    for (const name of [...allowed,...hidden]) put(name)
    const source = (await openCodeSources(context(),()=>true))!
    expect((await source.list()).files).toEqual(allowed)
    for (const name of allowed) expect(await source.read(name)).toBeDefined()
    for (const name of hidden) expect(await source.read(name)).toBeUndefined()
  })

  it('skips links, private names, build artifacts, non-source data and oversized files', async () => {
    put('kept.ts')
    const external = put('external.ts', 'external source content', outside)
    linkDirectory(outside, join(root, 'linked'))
    linkDirectory(root, join(root, 'alias'))
    linkSync(external, join(root, 'hard.ts'))
    for (const name of ['node_modules/index.js', '.worktrees/other.ts', '.hidden/file.md', '.env.ts', 'out/src.ts',
      'vendor/code.c', 'data/local.py', 'credentials.ts', 'src/privateKey.ts', 'style.min.js', 'deploy.generated.ts',
      'snapshot.json', 'raw.txt']) put(name)
    put('too-big.ts', Buffer.alloc(768 * 1024 + 1, 97))
    const access = (await openCodeSources(context(), () => true))!
    expect((await access.list()).files).toEqual(['kept.ts'])
    for (const rel of ['hard.ts', 'linked/external.ts', 'alias/kept.ts', 'too-big.ts', 'vendor/code.c', 'src/privateKey.ts',
      'src\\x.ts', './kept.ts', '../outside/external.ts', '//server/share/code.ts', external, 'kept.ts:stream']) {
      expect(await access.read(rel)).toBeUndefined()
      expect(await access.stamp(rel)).toBeUndefined()
    }
    const linkedRoot = join(base, 'alias-root')
    linkDirectory(root, linkedRoot)
    expect(await openCodeSources(context({ project: project({ path: linkedRoot }) }), () => true)).toBeUndefined()
  })

  it('enforces configured Read, Glob and Grep asks and denies plus dynamic control paths', async () => {
    const blocked = ['read.ts', 'glob.ts', 'grep-ask.ts', 'managed.ts', 'home.ts', 'guarded.ts',
      'denied/file.ts', 'restricted/private.ts', 'grep-deny/file.ts']
    for (const rel of ['ok.ts', ...blocked]) put(rel)
    put('.claude/settings.json', JSON.stringify({ permissions: { deny: ['Read(read.ts)', 'Glob(./denied/**)', 'Grep(./grep-deny/**)'] } }))
    put('.claude/settings.local.json', JSON.stringify({ permissions: { ask: ['Glob(glob.ts)', 'Grep(grep-ask.ts)'] } }))
    put('home/.claude/settings.json', JSON.stringify({ permissions: { ask: ['Read(home.ts)'] } }), base)
    put('managed.json', JSON.stringify({ permissions: { deny: ['Read(managed.ts)'] } }), base)
    const access = (await openCodeSources(context({ controlProtectedPaths: () => [join(root, 'guarded.ts'), join(root, 'restricted')] }), () => true))!
    expect((await access.list()).files).toEqual(['ok.ts'])
    for (const rel of blocked) {
      expect(await access.read(rel)).toBeUndefined()
      expect(await access.stamp(rel)).toBeUndefined()
    }
    expect(await openCodeSources(context({ controlProtectedPaths: () => [] }), () => true)).toBeUndefined()
    put('.claude/settings.json', JSON.stringify({ permissions: { deny: ['Grep(src/[abc].ts)'] } }))
    expect(await openCodeSources(context(), () => true)).toBeUndefined()
    put('.claude/settings.json', JSON.stringify({ permissions: { ask: ['Grep'] } }))
    expect(await openCodeSources(context(), () => true)).toBeUndefined()
  })

  it('revokes listed access after a policy change even when the original settings file is restored', async () => {
    put('ok.ts')
    const settings = put('.claude/settings.json', '{}')
    const moved = join(base, 'saved-settings.json')
    const access = (await openCodeSources(context(), () => true))!
    expect((await access.list()).files).toEqual(['ok.ts'])
    renameSync(settings, moved)
    put('.claude/settings.json', JSON.stringify({ permissions: { deny: ['Grep(ok.ts)'] } }))
    expect(await access.read('ok.ts')).toBeUndefined()
    rmSync(settings)
    renameSync(moved, settings)
    expect(await access.stamp('ok.ts')).toBeUndefined()
    expect((await access.list()).files).toEqual([])
    const fresh = (await openCodeSources(context(), () => true))!
    expect(await fresh.read('ok.ts')).toBeDefined()
  })

  it('revokes access if a deny rule acquires a new canonical spelling', async () => {
    put('source/ok.ts')
    put('.claude/settings.json', JSON.stringify({ permissions: { deny: ['Read(./alias/**)'] } }))
    const access = (await openCodeSources(context(), () => true))!
    expect((await access.list()).files).toEqual(['source/ok.ts'])
    linkDirectory(join(root, 'source'), join(root, 'alias'))
    expect(await access.read('source/ok.ts')).toBeUndefined()
    expect(await openCodeSources(context(), () => true)).toBeUndefined()
    rmSync(join(root, 'alias'))
    expect(await access.read('source/ok.ts')).toBeUndefined()
  })

  it('rechecks protected paths after listing and revokes access when they change', async () => {
    const file = put('ok.ts')
    let paths = [join(base, 'control')]
    const access = (await openCodeSources(context({ controlProtectedPaths: () => paths }), () => true))!
    expect((await access.list()).files).toEqual(['ok.ts'])
    const previous = paths
    paths = [file]
    expect(await access.stamp('ok.ts')).toBeUndefined()
    paths = previous
    expect(await access.read('ok.ts')).toBeUndefined()
  })

  it('revokes a source when its physical project root is replaced', async () => {
    put('ok.ts')
    const access = (await openCodeSources(context(), () => true))!
    expect((await access.list()).files).toEqual(['ok.ts'])
    const previous = join(base, 'original-repo')
    const replacement = join(base, 'replacement-repo')
    renameSync(root, previous)
    put('ok.ts')
    expect(await access.read('ok.ts')).toBeUndefined()
    renameSync(root, replacement)
    renameSync(previous, root)
    expect(await access.read('ok.ts')).toBeUndefined()
    const fresh = (await openCodeSources(context(), () => true))!
    expect(await fresh.read('ok.ts')).toBeDefined()
  })

  it('checks ancestor ignore changes and physical directory identity before reusing a listing', async () => {
    put('src/nested/one.ts')
    put('other/two.ts')
    const access = (await openCodeSources(context(), () => true))!
    expect((await access.list()).files).toEqual(['other/two.ts', 'src/nested/one.ts'])
    put('src/.gitignore', 'nested/\n')
    expect(await access.read('src/nested/one.ts')).toBeUndefined()
    renameSync(join(root, 'other'), join(base, 'previous-directory'))
    put('other/two.ts')
    if (process.platform === 'win32') expect(await access.read('OTHER/two.ts')).toBeUndefined()
    expect(await access.read('other/two.ts')).toBeUndefined()
    renameSync(join(root, 'other'), join(base, 'replacement-directory'))
    renameSync(join(base, 'previous-directory'), join(root, 'other'))
    expect(await access.read('other/two.ts')).toBeUndefined()
    const fresh = (await openCodeSources(context(), () => true))!
    expect(await fresh.read('src/nested/one.ts')).toBeUndefined()
    expect(await fresh.read('other/two.ts')).toBeDefined()
  })

  it('rechecks the protected graph for direct reads and refuses a linked ignore file', async () => {
    put('one.ts')
    const other = put('two.ts')
    let paths = [join(base, 'control')]
    const direct = (await openCodeSources(context({ controlProtectedPaths: () => paths }), () => true))!
    expect(await direct.read('two.ts')).toBeDefined()
    paths = [other]
    expect(await direct.read('two.ts')).toBeUndefined()
    const ignore = put('policy.data', 'two.ts\n', outside)
    linkSync(ignore, join(root, '.gitignore'))
    const access = (await openCodeSources(context(), () => true))!
    expect(await access.list()).toEqual({ files: [], partial: true, stamps: new Map() })
    expect(await access.read('one.ts')).toBeUndefined()
  })

  it('refuses unavailable run scopes and checks liveness at a pending async boundary', async () => {
    for (const over of [
      { run: runSummary({ kind: 'setup' }) }, { run: runSummary({ buildWorkspace: root }) },
      { run: runSummary({ projectId: 'other' }) }, { project: project({ path: root, kind: 'engagement' }) },
      { project: project({ path: root, folderConfigTrust: { state: 'untrusted' } }) },
      { project: project({ path: '//server/share' }) }
    ]) expect(await openCodeSources(context(over), () => true)).toBeUndefined()
    let current = true
    const preparing = openCodeSources(context(), () => current)
    current = false
    expect(await preparing).toBeUndefined()
    current = true
    put('ok.ts')
    const access = (await openCodeSources(context(), () => current))!
    const reading = access.read('ok.ts')
    current = false
    expect(await reading).toBeUndefined()
    expect(await access.list()).toEqual({ files: [], partial: true })
  })

  it('rechecks a listed path after edits, linked replacements and permission or ignore changes', async () => {
    put('src/open.ts', 'export const old = 1')
    put('open.ts', 'export const external = true', outside)
    const access = (await openCodeSources(context(), () => true))!
    const old = await access.read('src/open.ts')
    const list = await access.list()
    expect(list.files).toEqual(['src/open.ts'])
    put('src/open.ts', 'export const newName = 2')
    expect(await access.stamp('src/open.ts')).not.toBe(list.stamps?.get('src/open.ts'))
    expect((await access.read('src/open.ts'))?.revision).not.toBe(old?.revision)
    put('src/.gitignore', 'open.ts\n')
    expect(await access.read('src/open.ts')).toBeUndefined()
    rmSync(join(root, 'src', '.gitignore'))
    renameSync(join(root, 'src'), join(base, 'moved'))
    linkDirectory(outside, join(root, 'src'))
    expect(await access.read('src/open.ts')).toBeUndefined()
    put('policy-target.ts')
    expect(await access.read('policy-target.ts')).toBeDefined()
    put('.claude/settings.json', JSON.stringify({ permissions: { deny: ['Read(policy-target.ts)'] } }))
    expect(await access.read('policy-target.ts')).toBeUndefined()
    expect((await access.list()).files).toEqual([])
  })

  it('returns a partial listing on the time limit and still permits an exact authorized read',async()=>{
    put('src/direct.ts')
    const access=(await openCodeSources(context(),()=>true))!
    let elapsed=0
    const clock=vi.spyOn(performance,'now').mockImplementation(()=>elapsed+=8_001)
    try {
      const result=await access.list()
      expect(result.partial).toBe(true)
      expect(result.files).toEqual([])
    } finally {
      clock.mockRestore()
    }
    expect(await access.read('src/direct.ts')).toBeDefined()
  })

  it('caps listing and still allows exact reads in the same admitted project', async () => {
    mkdirSync(join(root,'src'))
    for (let i = 0; i < 4_002; i++)
      writeFileSync(join(root,'src',`file-${String(i).padStart(4, '0')}.ts`),'const example = 1\n')
    const access = (await openCodeSources(context(), () => true))!
    // The deadline and file limit are independent. Keep real filesystem
    // checks and cooperative yields but isolate the file limit from I/O load.
    let elapsed=0
    const clock=vi.spyOn(performance,'now').mockImplementation(()=>elapsed+=0.01)
    const result = await access.list().finally(()=>clock.mockRestore())
    expect(result.partial).toBe(true)
    expect(result.files).toHaveLength(4_000)
    expect(result.files.at(-1)).toBe('src/file-3999.ts')
    expect(await access.read('src/file-4001.ts')).toBeDefined()
  }, 30_000)

  it('caps visited directories and refuses excessively deep pinned paths', async () => {
    for (let i = 0; i < 1_501; i++) mkdirSync(join(root, `folder-${String(i).padStart(4, '0')}`))
    put('folder-1500/final.ts')
    const deep = `${Array.from({ length: 24 }, () => 'sub').join('/')}/deep.ts`
    put(deep)
    const access = (await openCodeSources(context(), () => true))!
    expect(await access.list()).toEqual({ files: [], partial: true, stamps: new Map() })
    expect(await access.read(deep)).toBeUndefined()
    expect(await access.read('folder-1500/final.ts')).toBeDefined()
  }, 30_000)
})
