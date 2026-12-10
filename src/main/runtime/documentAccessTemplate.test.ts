import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Role } from '@shared/types'
import { renderDeck } from '../outputs/formats'
import { renderProduced } from '../outputs/writers'
import { readDocumentForAgent, readTemplateForAgent, TEMPLATE_SENTENCES, templateFormatOf, type ReadDocumentCaller, type ReadDocumentDeps, type TemplateFile } from './documentAccess'
import { fakeCtx, orgChart, project, role, runSummary } from './testHelpers'
import { ROOT_AGENT_ID, type RuntimeContext } from './types'

let base: string
let proj: string
let outside: string
let home: string
let settings: string

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'orgai-template-'))
  proj = join(base, 'proj')
  outside = join(base, 'outside')
  home = join(base, 'home')
  for (const d of [proj, outside, home, join(proj, '.claude')]) mkdirSync(d, { recursive: true })
  settings = join(proj, '.claude', 'settings.json')
})
afterEach(() => {
  rmSync(base, { recursive: true, force: true })
})

function ctxFor(over: Partial<RuntimeContext> = {}): RuntimeContext {
  return fakeCtx({ project: project({ path: proj }), controlProtectedPaths: () => [join(base, 'data', 'run'), join(base, 'data', 'secrets.json')], ...over })
}
const deps = (over: ReadDocumentDeps = {}): ReadDocumentDeps => ({ settingsFiles: [settings], managedSettings: join(base, 'managed-settings.json'), home, ...over })
const tpl = (ctx: RuntimeContext, path: unknown, caller: ReadDocumentCaller = { agentId: ROOT_AGENT_ID }, over: ReadDocumentDeps = {}): TemplateFile | { refused: string } => readTemplateForAgent(ctx, caller, path, deps(over))
const refusedOf = (r: TemplateFile | { refused: string }): string => {
  if (!('refused' in r)) throw new Error('expected a refusal')
  return r.refused
}

function link(target: string, at: string, type?: 'junction'): boolean {
  try {
    symlinkSync(target, at, type)
    return true
  } catch {
    return false
  }
}

const docx = (): Promise<Buffer> => renderProduced({ kind: 'docx', title: 't', content: '# Plan\n\nBody' })
const noImages = { read: (): Buffer => { throw new Error('none') } }

describe('readTemplateForAgent: the template is readable exactly where read_document reads', () => {
  it('reads a docx, an xlsx and a pptx by relative and absolute path: the bytes, the format and the base name', async () => {
    const d = await docx()
    const x = await renderProduced({ kind: 'xlsx', title: 't', content: { sheets: [{ name: 'S', rows: [['a']] }] } })
    const p = await renderDeck({ slides: [{ layout: 'title', title: 'T' }] }, noImages)
    writeFileSync(join(proj, 'memo.docx'), d)
    mkdirSync(join(proj, 'sub'))
    writeFileSync(join(proj, 'sub', 'Book.XLSX'), x)
    writeFileSync(join(proj, 'deck.pptx'), p)
    const a = tpl(ctxFor(), 'memo.docx')
    expect(a).toMatchObject({ format: 'docx', name: 'memo.docx' })
    expect((a as TemplateFile).bytes.equals(d)).toBe(true)
    expect(tpl(ctxFor(), join(proj, 'sub', 'Book.XLSX'))).toMatchObject({ format: 'xlsx', name: 'Book.XLSX' })
    expect(tpl(ctxFor(), 'deck.pptx')).toMatchObject({ format: 'pptx' })
  })

  it('reads allowed and reference folders, and refuses outside them the same way whether the file exists or not', async () => {
    const allowed = join(base, 'allowed')
    const ref = join(base, 'ref')
    mkdirSync(allowed)
    mkdirSync(ref)
    const d = await docx()
    writeFileSync(join(allowed, 'a.docx'), d)
    writeFileSync(join(ref, 'brand.docx'), d)
    writeFileSync(join(outside, 'secret.docx'), d)
    const ctx = ctxFor({ allowedDirectories: () => [allowed], referenceDirectories: () => [ref] })
    expect(tpl(ctx, join(allowed, 'a.docx'))).toMatchObject({ format: 'docx' })
    expect(tpl(ctx, join(ref, 'brand.docx'))).toMatchObject({ format: 'docx', name: 'brand.docx' })
    expect(refusedOf(tpl(ctxFor(), join(outside, 'secret.docx')))).toContain('is outside the folders this run may read')
    expect(refusedOf(tpl(ctxFor(), join(outside, 'missing.docx')))).toContain('is outside the folders this run may read')
    expect(refusedOf(tpl(ctxFor(), '../outside/secret.docx'))).toContain('outside the folders')
    expect(refusedOf(tpl(ctxFor(), 'missing.docx'))).toContain('There is no file at')
  })

  it('refuses a directory junction or symlink that leads outside, and a file link to an outside file', async () => {
    writeFileSync(join(outside, 'secret.docx'), await docx())
    if (link(outside, join(proj, 'jx'), 'junction')) expect(refusedOf(tpl(ctxFor(), 'jx/secret.docx'))).toContain('outside the folders')
    if (link(join(outside, 'secret.docx'), join(proj, 'alias.docx'))) expect(refusedOf(tpl(ctxFor(), 'alias.docx'))).toContain('outside the folders')
  })

  it("refuses OrgAI's control files and a folder, and everything when the protected paths are unavailable", async () => {
    const data = join(proj, 'data')
    mkdirSync(join(data, 'run'), { recursive: true })
    writeFileSync(join(data, 'secrets.docx'), await docx())
    writeFileSync(join(proj, 'ok.docx'), await docx())
    expect(refusedOf(tpl(ctxFor({ controlProtectedPaths: () => [join(data, 'run'), join(data, 'secrets.docx')] }), 'data/secrets.docx'))).toContain("OrgAI's control or secret files")
    mkdirSync(join(proj, 'folder.docx'))
    expect(refusedOf(tpl(ctxFor(), 'folder.docx'))).toContain('is not a regular file')
    expect(refusedOf(tpl(ctxFor({ controlProtectedPaths: () => [] }), 'ok.docx'))).toContain('could not check the file against its control files')
  })

  it('refuses paths with a control character, an alternate data stream, a device name or a network prefix', () => {
    expect(refusedOf(tpl(ctxFor(), 'a\u0000.docx'))).toContain('control or hidden character')
    expect(refusedOf(readTemplateForAgent(ctxFor(), { agentId: ROOT_AGENT_ID }, 'a.docx:hidden', { ...deps(), platform: 'win32' }))).toContain('Alternate data streams')
    expect(refusedOf(readTemplateForAgent(ctxFor(), { agentId: ROOT_AGENT_ID }, 'CON.docx', { ...deps(), platform: 'win32' }))).toContain('device names')
    expect(refusedOf(readTemplateForAgent(ctxFor(), { agentId: ROOT_AGENT_ID }, '\\\\server\\share\\a.docx', { ...deps(), platform: 'win32' }))).toContain('Network and device paths')
    expect(refusedOf(tpl(ctxFor(), ''))).toBe('The template needs a file path.')
    expect(refusedOf(tpl(ctxFor(), 42))).toBe('The template needs a file path.')
  })

  it('applies the caller: a role without Read, an unresolved report, setup-like runs and build sessions', async () => {
    writeFileSync(join(proj, 'a.docx'), await docx())
    const noRead = [role({ id: 'r-lead', slug: 'lead' }), role({ id: 'r-web', slug: 'web', tools: ['WebSearch'], reportsTo: 'r-lead' })] as Role[]
    const ctx = ctxFor({ roles: noRead })
    expect(refusedOf(tpl(ctx, 'a.docx', { agentId: 'a1', roleId: 'r-web' }))).toBe('Your role has no Read tool, so it cannot use a template file.')
    expect(refusedOf(tpl(ctx, 'a.docx', { agentId: 'a1' }))).toContain('could not tell which agent')
    expect(tpl(ctx, 'a.docx', { agentId: 'a1', roleId: 'r-lead' })).toMatchObject({ format: 'docx' })
    expect(refusedOf(tpl(ctxFor({ run: runSummary({ kind: 'setup' }) }), 'a.docx'))).toContain('cannot be used in this run')
    expect(refusedOf(tpl(ctxFor({ run: runSummary({ buildWorkspace: proj }) }), 'a.docx'))).toContain('cannot be used in this run')
    expect(tpl(ctxFor({ roles: orgChart() }), 'a.docx', { agentId: 'a2', roleId: 'r-eng' })).toMatchObject({ format: 'docx' })
  })

  it('resolves a relative path against the caller cwd (a worktree) and ignores a cwd outside the roots', async () => {
    const wt = join(proj, '.claude', 'worktrees', 'agent-x')
    mkdirSync(wt, { recursive: true })
    const wtBytes = await renderProduced({ kind: 'docx', title: 't', content: 'worktree copy' })
    writeFileSync(join(wt, 'f.docx'), wtBytes)
    writeFileSync(join(proj, 'f.docx'), await docx())
    writeFileSync(join(outside, 'f.docx'), await renderProduced({ kind: 'docx', title: 't', content: 'outside copy' }))
    const caller = { agentId: 'a1', roleId: 'r-eng' }
    expect((tpl(ctxFor(), 'f.docx', { ...caller, cwd: wt }) as TemplateFile).bytes.equals(wtBytes)).toBe(true)
    expect((tpl(ctxFor(), 'f.docx', { ...caller, cwd: outside }) as TemplateFile).bytes.equals(readFileSync(join(proj, 'f.docx')))).toBe(true)
  })
})

describe('readTemplateForAgent: Claude Read rules', () => {
  it('refuses on a deny or ask rule for the path as written and for its real path, with its own sentence', async () => {
    mkdirSync(join(proj, 'secret'))
    writeFileSync(join(proj, 'secret', 'a.docx'), await docx())
    writeFileSync(join(proj, 'open.docx'), await docx())
    writeFileSync(settings, JSON.stringify({ permissions: { deny: ['Read(./secret/**)'] } }))
    const denied = refusedOf(tpl(ctxFor(), 'secret/a.docx'))
    expect(denied).toContain('covers this template file')
    expect(denied).not.toContain('read_document')
    expect(tpl(ctxFor(), 'open.docx')).toMatchObject({ format: 'docx' })
    writeFileSync(settings, JSON.stringify({ permissions: { ask: ['Read(*.docx)'] } }))
    expect(refusedOf(tpl(ctxFor(), 'open.docx'))).toContain('covers this template file')
    if (link(join(proj, 'secret', 'a.docx'), join(proj, 'alias.docx'))) {
      writeFileSync(settings, JSON.stringify({ permissions: { deny: ['Read(./secret/**)'] } }))
      expect(refusedOf(tpl(ctxFor(), 'alias.docx'))).toContain('covers this template file')
    }
  })

  it('fails closed on an unparseable pattern, an unreadable settings file and the managed settings', async () => {
    writeFileSync(join(proj, 'open.docx'), await docx())
    writeFileSync(settings, JSON.stringify({ permissions: { deny: ['Read(src/[ab].docx)'] } }))
    expect(refusedOf(tpl(ctxFor(), 'open.docx'))).toContain('cannot check')
    writeFileSync(settings, '{ not json')
    expect(refusedOf(tpl(ctxFor(), 'open.docx'))).toContain('could not read a Claude settings file')
    writeFileSync(settings, '{}')
    const managed = join(base, 'managed.json')
    writeFileSync(managed, JSON.stringify({ permissions: { deny: ['Read'] } }))
    expect(refusedOf(tpl(ctxFor(), 'open.docx', { agentId: ROOT_AGENT_ID }, { managedSettings: managed }))).toContain('covers this template file')
  })

  it('agrees with read_document on every path above: a template is refused exactly where read_document refuses', async () => {
    const d = await docx()
    mkdirSync(join(proj, 'secret'))
    writeFileSync(join(proj, 'secret', 'a.docx'), d)
    writeFileSync(join(proj, 'ok.docx'), d)
    writeFileSync(join(outside, 'o.docx'), d)
    writeFileSync(settings, JSON.stringify({ permissions: { deny: ['Read(./secret/**)'] } }))
    for (const p of ['secret/a.docx', 'ok.docx', join(outside, 'o.docx'), 'missing.docx', '../outside/o.docx', 'a\u0000.docx']) {
      const asRead = await readDocumentForAgent(ctxFor(), { agentId: ROOT_AGENT_ID }, { path: p }, deps())
      expect('refused' in tpl(ctxFor(), p), p).toBe(asRead.startsWith('REFUSED:'))
    }
  })
})

describe('readTemplateForAgent: names, size and bytes', () => {
  it('names the format by extension and refuses Office template names with the "save as a normal file" sentence', () => {
    expect(templateFormatOf('a.DOCX')).toBe('docx')
    expect(templateFormatOf('a.xlsx')).toBe('xlsx')
    expect(templateFormatOf('a.pptx')).toBe('pptx')
    for (const n of ['a.dotx', 'a.xltx', 'a.potx']) expect(templateFormatOf(n)).toEqual({ refused: 'Office template files (.dotx, .xltx, .potx) are not supported; ask the user to save the template as a normal .docx, .xlsx or .pptx and use that.' })
    for (const n of ['a.xlsm', 'a.docm', 'a.pptm', 'a.dotm', 'a.xlsb']) expect(templateFormatOf(n)).toEqual({ refused: TEMPLATE_SENTENCES.macroName })
    for (const n of ['a.xls', 'a.doc', 'a.ppt']) expect(templateFormatOf(n)).toEqual({ refused: TEMPLATE_SENTENCES.legacyName })
    for (const n of ['a.txt', 'a', 'a.pdf', 'a.docx.exe', 'a.csv']) expect(templateFormatOf(n)).toEqual({ refused: TEMPLATE_SENTENCES.otherName })
  })

  it('refuses a template-named, macro-named, legacy-named or other file after the access rules', async () => {
    const d = await docx()
    for (const [name, sentence] of [['t.dotx', 'Office template files'], ['t.xlsm', 'macro-enabled'], ['t.doc', 'legacy binary'], ['t.txt', 'must be a .docx']] as const) {
      writeFileSync(join(proj, name), d)
      expect(refusedOf(tpl(ctxFor(), name)), name).toContain(sentence)
    }
    // A template name outside the roots is still "outside": the access rules come first.
    expect(refusedOf(tpl(ctxFor(), join(outside, 't.dotx')))).toContain('outside the folders')
  })

  it('refuses an empty file, a file over 40 MB, an OLE container, a PNG and text named .docx by their bytes', () => {
    writeFileSync(join(proj, 'empty.docx'), '')
    expect(refusedOf(tpl(ctxFor(), 'empty.docx'))).toBe(TEMPLATE_SENTENCES.empty)
    writeFileSync(join(proj, 'huge.docx'), Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40 * 1024 * 1024)]))
    expect(refusedOf(tpl(ctxFor(), 'huge.docx'))).toBe(TEMPLATE_SENTENCES.tooLarge)
    writeFileSync(join(proj, 'ole.docx'), Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(600)]))
    expect(refusedOf(tpl(ctxFor(), 'ole.docx'))).toBe(TEMPLATE_SENTENCES.ole)
    writeFileSync(join(proj, 'pic.docx'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))
    expect(refusedOf(tpl(ctxFor(), 'pic.docx'))).toBe(TEMPLATE_SENTENCES.notZip)
    writeFileSync(join(proj, 'text.docx'), 'just words')
    expect(refusedOf(tpl(ctxFor(), 'text.docx'))).toBe(TEMPLATE_SENTENCES.notZip)
  })

  it('only reads: the template file is byte for byte and time for time what it was', async () => {
    const d = await docx()
    const file = join(proj, 'keep.docx')
    writeFileSync(file, d)
    const before = statSync(file)
    expect(tpl(ctxFor(), 'keep.docx')).toMatchObject({ format: 'docx' })
    const after = statSync(file)
    expect(readFileSync(file).equals(d)).toBe(true)
    expect(after.mtimeMs).toBe(before.mtimeMs)
    expect(after.size).toBe(before.size)
  })
})
