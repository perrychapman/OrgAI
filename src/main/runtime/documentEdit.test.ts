import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { z } from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EDIT_DOCUMENT_TOOL, type Role } from '@shared/types'
import { renderDeck } from '../outputs/formats'
import { createOutputsService } from '../outputs/service'
import type { OutputScope, OutputsServiceApi } from '../outputs/api'
import { renderProduced } from '../outputs/writers'
import { EDIT_SENTENCES } from '../outputs/editDocument'
import { readDocumentForAgent } from './documentAccess'
import { EDIT_SENTENCES_ACCESS, editDocumentForAgent, type EditDocumentDeps } from './documentEdit'
import { harnessToolsFor } from './harnessTools'
import { fakeCtx, project, role, runSummary } from './testHelpers'
import { ROOT_AGENT_ID, type RuntimeContext } from './types'

vi.mock('../log', () => ({ log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } }))

let base: string
let proj: string
let outside: string
let refDir: string
let home: string
let data: string
let settings: string
let service: OutputsServiceApi

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'orgai-editdoc-'))
  proj = join(base, 'proj')
  outside = join(base, 'outside')
  refDir = join(proj, 'ref')
  home = join(base, 'home')
  data = join(base, 'data')
  for (const d of [proj, outside, refDir, home, data, join(proj, '.claude')]) mkdirSync(d, { recursive: true })
  settings = join(proj, '.claude', 'settings.json')
  service = createOutputsService(data)
})
afterEach(() => {
  rmSync(base, { recursive: true, force: true })
})

const writer: Role[] = [role({ id: 'r-lead', slug: 'lead', tools: ['Read', 'Edit', 'Write'] }), role({ id: 'r-ro', slug: 'ro', tools: ['Read'], reportsTo: 'r-lead' }), role({ id: 'r-w', slug: 'w', tools: ['Write'], reportsTo: 'r-lead' })]

const scope = (): OutputScope => ({ projectId: 'p1', projectPath: proj, allowedDirectories: [], referenceDirectories: [refDir] })

function ctxFor(over: Partial<RuntimeContext> = {}): RuntimeContext {
  return fakeCtx({
    project: project({ id: 'p1', path: proj }),
    roles: writer,
    referenceDirectories: () => [refDir],
    controlProtectedPaths: () => [join(data, 'run'), join(data, 'secrets.json')],
    outputs: {
      produce: async () => {
        throw new Error('unused')
      },
      register: async () => {
        throw new Error('unused')
      },
      read: async () => {
        throw new Error('unused')
      },
      edit: (input, _caller) => service.editFile(scope(), input, { runId: 'run_1', agentId: ROOT_AGENT_ID })
    },
    ...over
  })
}
const deps = (over: EditDocumentDeps = {}): EditDocumentDeps => ({ settingsFiles: [settings], managedSettings: join(base, 'managed-settings.json'), home, ...over })
const edit = (ctx: RuntimeContext, path: string, operations: unknown, caller = { agentId: ROOT_AGENT_ID } as { agentId?: string; roleId?: string; cwd?: string }, over: EditDocumentDeps = {}): Promise<string> =>
  editDocumentForAgent(ctx, caller, { path, operations }, deps(over))
const readBack = (path: string, sheet?: string): Promise<string> => readDocumentForAgent(ctxFor(), { agentId: ROOT_AGENT_ID }, { path, ...(sheet ? { sheet } : {}) }, deps())

const workbook = (): Promise<Buffer> => renderProduced({ kind: 'xlsx', title: 't', content: { sheets: [{ name: 'Data', rows: [['Item', 'Qty'], ['Pens', 3]] }] } })
const docx = (): Promise<Buffer> => renderProduced({ kind: 'docx', title: 'm', content: '# Plan\n\nShip it on Friday.' })
const deck = (): Promise<Buffer> => renderDeck({ slides: [{ layout: 'content', title: 'Q3', bullets: [{ text: 'Sales rose', level: 0 }] }] }, { read: () => { throw new Error('none') } })

function link(target: string, at: string, type?: 'junction'): boolean {
  try {
    symlinkSync(target, at, type)
    return true
  } catch {
    return false
  }
}

describe('edit_document: formats end to end', () => {
  it('edits an xlsx by relative path, all ops in order, and reads back through read_document', async () => {
    writeFileSync(join(proj, 'book.xlsx'), await workbook())
    const text = await edit(ctxFor(), 'book.xlsx', [
      { op: 'append_rows', sheet: 'Data', rows: [['Ink', 7]] },
      { op: 'add_sheet', name: 'Totals' },
      { op: 'set_cells', sheet: 'Totals', start: 'A1', values: [['Sum', { formula: 'SUM(Data!B2:B3)' }], ['=cmd|calc', null]] }
    ])
    expect(text).toContain('Edited "book.xlsx" (xlsx). It is not in the Outputs panel')
    expect(text).toMatch(/<<<[\s\S]*>>>/)
    expect(await readBack('book.xlsx')).toContain('Ink\t7')
    const totals = await readBack('book.xlsx', 'Totals')
    expect(totals).toContain('=cmd|calc')
  })

  it('edits a docx and a pptx', async () => {
    writeFileSync(join(proj, 'memo.docx'), await docx())
    expect(await edit(ctxFor(), 'memo.docx', [{ op: 'replace_text', find: 'Friday', replace: 'Monday' }, { op: 'append_markdown', markdown: '## Risks\n\nNone.' }])).toContain('Edited "memo.docx"')
    const memo = await readBack('memo.docx')
    expect(memo).toContain('Ship it on Monday.')
    expect(memo).toContain('Risks')
    writeFileSync(join(proj, 'deck.pptx'), await deck())
    expect(await edit(ctxFor(), join(proj, 'deck.pptx'), [{ op: 'replace_text', find: 'Sales rose', replace: 'Sales fell' }])).toContain('Edited')
    expect(await readBack('deck.pptx')).toContain('Sales fell')
  })

  it('an indexed output gets a version (source agent) and the result names it', async () => {
    writeFileSync(join(proj, 'memo.docx'), await docx())
    const reg = await service.register(scope(), { path: join(proj, 'memo.docx'), title: 'Memo' }, { runId: 'run_0' })
    const text = await edit(ctxFor(), 'memo.docx', [{ op: 'append_markdown', markdown: 'More.' }])
    expect(text).toContain('Edited "memo.docx": version 2 of this output.')
    const versions = service.versions('p1', reg.output.id)
    expect(versions.map((v) => [v.n, v.source, v.runId]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([
      [1, 'agent', 'run_0'],
      [2, 'agent', 'run_1']
    ])
  })

  it('a refused operation writes nothing (all or nothing), and a formula reaching outside is refused', async () => {
    const buf = await workbook()
    writeFileSync(join(proj, 'book.xlsx'), buf)
    const text = await edit(ctxFor(), 'book.xlsx', [
      { op: 'append_rows', sheet: 'Data', rows: [['Ink', 7]] },
      { op: 'set_cells', sheet: 'Data', start: 'C1', values: [[{ formula: 'WEBSERVICE(A1)' }]] }
    ])
    expect(text).toMatch(/^REFUSED: /)
    expect(text).toContain('WEBSERVICE')
    const url = await edit(ctxFor(), 'book.xlsx', [{ op: 'set_cells', sheet: 'Data', start: 'C1', values: [[{ formula: 'HYPERLINK("http://example.com")' }]] }])
    expect(url).toMatch(/^REFUSED: .*web address or file path/)
    expect(readFileSync(join(proj, 'book.xlsx')).equals(buf)).toBe(true)
    expect(await edit(ctxFor(), 'book.xlsx', [{ op: 'append_markdown', markdown: 'x' }])).toContain('does not apply to an Excel workbook')
    expect(await edit(ctxFor(), 'book.xlsx', [])).toContain('needs at least one operation')
  })
})

describe('edit_document: who and where', () => {
  it('needs Edit or Write; an unresolved report is refused', async () => {
    writeFileSync(join(proj, 'memo.docx'), await docx())
    const ops = [{ op: 'append_markdown', markdown: 'x' }]
    expect(await edit(ctxFor(), 'memo.docx', ops, { agentId: 'a1', roleId: 'r-ro' })).toBe(`REFUSED: ${EDIT_SENTENCES_ACCESS.noWrite}`)
    expect(await edit(ctxFor(), 'memo.docx', ops, { agentId: 'a1' })).toBe(`REFUSED: ${EDIT_SENTENCES_ACCESS.unknownCaller}`)
    expect(await edit(ctxFor(), 'memo.docx', ops, { agentId: 'a1', roleId: 'r-w' })).toContain('Edited')
  })

  it('refuses plan mode, setup-like runs, build sessions and runs without the outputs binding', async () => {
    writeFileSync(join(proj, 'memo.docx'), await docx())
    const ops = [{ op: 'append_markdown', markdown: 'x' }]
    expect(await edit(ctxFor({ project: project({ id: 'p1', path: proj, permissionMode: 'plan' }) }), 'memo.docx', ops)).toBe(`REFUSED: ${EDIT_SENTENCES_ACCESS.planMode}`)
    expect(await edit(ctxFor({ run: runSummary({ kind: 'setup' }) }), 'memo.docx', ops)).toBe(`REFUSED: ${EDIT_SENTENCES_ACCESS.notHere}`)
    expect(await edit(ctxFor({ run: runSummary({ buildWorkspace: proj }) }), 'memo.docx', ops)).toBe(`REFUSED: ${EDIT_SENTENCES_ACCESS.notHere}`)
    expect(await edit(ctxFor({ outputs: undefined }), 'memo.docx', ops)).toBe(`REFUSED: ${EDIT_SENTENCES_ACCESS.notHere}`)
  })

  it('permission mode (H1): default asks with a card (deny writes nothing), acceptEdits and allow rules write, dontAsk refuses, a session grant covers later calls', async () => {
    const buf = await docx()
    writeFileSync(join(proj, 'memo.docx'), buf)
    const ops = [{ op: 'append_markdown', markdown: 'x' }, { op: 'replace_text', find: 'Ship', replace: 'Send' }]
    const deny = vi.fn(async () => ({ behavior: 'deny' as const, message: 'no' }))
    expect(await edit(ctxFor({ requestPermission: deny }), 'memo.docx', ops)).toBe(`REFUSED: ${EDIT_SENTENCES_ACCESS.denied}`)
    expect(deny).toHaveBeenCalledWith({ agentId: ROOT_AGENT_ID, toolName: 'mcp__orgai__edit_document', input: { path: 'memo.docx', operations: ['append_markdown', 'replace_text'] }, summary: 'Change memo.docx in place (2 operations: append_markdown, replace_text)' })
    expect(readFileSync(join(proj, 'memo.docx')).equals(buf)).toBe(true)
    const never = vi.fn(async () => ({ behavior: 'deny' as const, message: 'no' }))
    for (const permissionMode of ['acceptEdits', 'bypassPermissions'] as const) {
      expect(await edit(ctxFor({ project: project({ id: 'p1', path: proj, permissionMode }), requestPermission: never }), 'memo.docx', [{ op: 'append_markdown', markdown: 'y' }])).toContain('Edited')
    }
    for (const rule of ['Edit', 'Write', 'mcp__orgai__edit_document']) {
      expect(await edit(ctxFor({ allowedRules: () => [rule], requestPermission: never }), 'memo.docx', [{ op: 'append_markdown', markdown: 'z' }])).toContain('Edited')
    }
    expect(never).not.toHaveBeenCalled()
    expect(await edit(ctxFor({ project: project({ id: 'p1', path: proj, permissionMode: 'dontAsk' }), requestPermission: never }), 'memo.docx', ops)).toBe(`REFUSED: ${EDIT_SENTENCES_ACCESS.dontAsk}`)
    expect(await edit(ctxFor({ allowedRules: () => ['Edit(memo.docx)'], requestPermission: deny }), 'memo.docx', ops)).toBe(`REFUSED: ${EDIT_SENTENCES_ACCESS.denied}`)
    const session = vi.fn(async () => ({ behavior: 'allow' as const, scope: 'session' as const }))
    const ctx = ctxFor({ requestPermission: session })
    expect(await edit(ctx, 'memo.docx', [{ op: 'append_markdown', markdown: 'a' }])).toContain('Edited')
    expect(await edit(ctx, 'memo.docx', [{ op: 'append_markdown', markdown: 'b' }])).toContain('Edited')
    expect(session).toHaveBeenCalledTimes(1)
    const once = vi.fn(async () => ({ behavior: 'allow' as const, scope: 'once' as const }))
    const ctx2 = ctxFor({ requestPermission: once })
    await edit(ctx2, 'memo.docx', [{ op: 'append_markdown', markdown: 'c' }])
    await edit(ctx2, 'memo.docx', [{ op: 'append_markdown', markdown: 'd' }])
    expect(once).toHaveBeenCalledTimes(2)
  })

  it('a file that is not an output keeps a copy of its previous bytes (M1), newest 20 kept', async () => {
    const buf = await docx()
    writeFileSync(join(proj, 'memo.docx'), buf)
    expect(await edit(ctxFor(), 'memo.docx', [{ op: 'append_markdown', markdown: 'x' }])).toContain('OrgAI kept a copy of the previous file')
    const root = join(data, 'projects', 'p1', 'edit-backups')
    const dirs = readdirSync(root)
    expect(dirs).toHaveLength(1)
    expect(readFileSync(join(root, dirs[0]!, 'memo.docx')).equals(buf)).toBe(true)
    for (let i = 0; i < 22; i++) await edit(ctxFor(), 'memo.docx', [{ op: 'append_markdown', markdown: `n${i}` }])
    expect(readdirSync(root)).toHaveLength(20)
  })

  it('refuses outside the project, reference folders, .git, control files and missing files', async () => {
    const ops = [{ op: 'append_markdown', markdown: 'x' }]
    writeFileSync(join(outside, 'o.docx'), await docx())
    expect(await edit(ctxFor(), join(outside, 'o.docx'), ops)).toContain('is outside the folders this run may change')
    writeFileSync(join(refDir, 'r.docx'), await docx())
    expect(await edit(ctxFor(), 'ref/r.docx', ops)).toMatch(/^REFUSED: .*reference/)
    mkdirSync(join(proj, '.git'))
    writeFileSync(join(proj, '.git', 'g.docx'), await docx())
    expect(await edit(ctxFor(), '.git/g.docx', ops)).toContain('.git')
    expect(await edit(ctxFor(), 'nope.docx', ops)).toContain('There is no file at "nope.docx"')
    const ctl = join(proj, 'secret.docx')
    writeFileSync(ctl, await docx())
    expect(await edit(ctxFor({ controlProtectedPaths: () => [ctl] }), 'secret.docx', ops)).toBe(`REFUSED: ${EDIT_SENTENCES_ACCESS.control}`)
    expect(await edit(ctxFor(), '..\\outside\\o.docx', ops)).toMatch(/^REFUSED/)
  })

  it('a junction (or symlink) that leaves the project is refused', async () => {
    writeFileSync(join(outside, 'o.docx'), await docx())
    if (!link(outside, join(proj, 'jx'), process.platform === 'win32' ? 'junction' : undefined)) return
    const before = readFileSync(join(outside, 'o.docx'))
    expect(await edit(ctxFor(), 'jx/o.docx', [{ op: 'append_markdown', markdown: 'x' }])).toContain('is outside the folders this run may change')
    expect(readFileSync(join(outside, 'o.docx')).equals(before)).toBe(true)
  })

  it('Claude Edit / Write deny and ask rules refuse; a Read rule does not; an unreadable settings file or pattern fails closed', async () => {
    writeFileSync(join(proj, 'memo.docx'), await docx())
    const ops = [{ op: 'append_markdown', markdown: 'x' }]
    writeFileSync(settings, JSON.stringify({ permissions: { deny: ['Read(memo.docx)'] } }))
    expect(await edit(ctxFor(), 'memo.docx', ops)).toContain('Edited')
    writeFileSync(settings, JSON.stringify({ permissions: { deny: ['Edit(memo.docx)'] } }))
    expect(await edit(ctxFor(), 'memo.docx', ops)).toMatch(/^REFUSED: An Edit or Write deny or ask rule/)
    writeFileSync(settings, JSON.stringify({ permissions: { ask: ['Write(**)'] } }))
    expect(await edit(ctxFor(), 'memo.docx', ops)).toMatch(/^REFUSED: An Edit or Write deny or ask rule/)
    writeFileSync(settings, JSON.stringify({ permissions: { deny: ['MultiEdit'] } }))
    expect(await edit(ctxFor(), 'memo.docx', ops)).toMatch(/^REFUSED: An Edit or Write deny or ask rule/)
    writeFileSync(settings, JSON.stringify({ permissions: { deny: ['Edit(docs/[ab].docx)'] } }))
    expect(await edit(ctxFor(), 'memo.docx', ops)).toMatch(/^REFUSED: An Edit or Write rule .* cannot check/)
    writeFileSync(settings, '{ not json')
    expect(await edit(ctxFor(), 'memo.docx', ops)).toMatch(/^REFUSED: OrgAI could not read a Claude settings file/)
  })
})

describe('edit_document: package refusals', () => {
  const ops = [{ op: 'append_markdown', markdown: 'x' }]
  it('refuses macro and legacy names, OLE bytes, non-zip bytes and a format mismatch', async () => {
    writeFileSync(join(proj, 'm.docm'), await docx())
    expect(await edit(ctxFor(), 'm.docm', ops)).toBe(`REFUSED: ${EDIT_SENTENCES.macroName}`)
    writeFileSync(join(proj, 'old.doc'), 'x')
    expect(await edit(ctxFor(), 'old.doc', ops)).toBe(`REFUSED: ${EDIT_SENTENCES.legacyName}`)
    writeFileSync(join(proj, 'n.txt'), 'x')
    expect(await edit(ctxFor(), 'n.txt', ops)).toBe(`REFUSED: ${EDIT_SENTENCES.otherName}`)
    writeFileSync(join(proj, 'enc.docx'), Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(600)]))
    expect(await edit(ctxFor(), 'enc.docx', ops)).toBe(`REFUSED: ${EDIT_SENTENCES.ole}`)
    writeFileSync(join(proj, 'plain.docx'), 'hello')
    expect(await edit(ctxFor(), 'plain.docx', ops)).toContain('is not one inside')
    writeFileSync(join(proj, 'wb.docx'), await workbook())
    expect(await edit(ctxFor(), 'wb.docx', ops)).toContain('This file is not a Word document that OrgAI can edit')
  })

  it('refuses a document carrying VBA, and a macro-enabled content type', async () => {
    const z1 = await JSZip.loadAsync(await docx())
    z1.file('word/vbaProject.bin', Buffer.from('macro'))
    writeFileSync(join(proj, 'vba.docx'), await z1.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
    expect(await edit(ctxFor(), 'vba.docx', ops)).toBe(`REFUSED: ${EDIT_SENTENCES.macros}`)
    const z2 = await JSZip.loadAsync(await docx())
    const ct = (await z2.file('[Content_Types].xml')!.async('string')).replace('</Types>', '<Override PartName="/x" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>')
    z2.file('[Content_Types].xml', ct)
    writeFileSync(join(proj, 'mct.docx'), await z2.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
    expect(await edit(ctxFor(), 'mct.docx', ops)).toBe(`REFUSED: ${EDIT_SENTENCES.macros}`)
  })

  it('refuses a zip bomb before anything unzips it', async () => {
    const z = await JSZip.loadAsync(await docx())
    z.file('word/media/bomb.bin', Buffer.alloc(40 * 1024 * 1024))
    const buf = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    writeFileSync(join(proj, 'bomb.docx'), buf)
    const text = await edit(ctxFor(), 'bomb.docx', ops)
    expect(text).toMatch(/^REFUSED: This file failed OrgAI's archive safety check/)
    expect(readFileSync(join(proj, 'bomb.docx')).equals(buf)).toBe(true)
  })
})

describe('edit_document: listing and schema', () => {
  it('is listed like the output tools: root on a code project, every role on an engagement, single runs; never Chat or setup-like runs', () => {
    const has = (over: Partial<RuntimeContext>) => harnessToolsFor(ctxFor(over)).find((t) => t.name === EDIT_DOCUMENT_TOOL)
    expect(has({})?.audience).toBe('root')
    expect(has({ project: project({ id: 'p1', path: proj, kind: 'engagement' } as never) })?.audience).toBe('all')
    expect(has({ run: runSummary({ team: 'single' }) })).toBeDefined()
    for (const kind of ['setup', 'mcp-assist', 'skill-assist'] as const) expect(has({ run: runSummary({ kind }) })).toBeUndefined()
    expect(has({ run: runSummary({ quick: { folder: proj } as never }) })).toBeUndefined()
  })

  it('has a small flat JSON schema: path and an array of loose operation objects with a string op (no anyOf), and keeps extra fields', () => {
    const tool = harnessToolsFor(ctxFor()).find((t) => t.name === EDIT_DOCUMENT_TOOL)!
    const schema = z.toJSONSchema(tool.inputSchema as z.ZodType, { io: 'input' }) as unknown as { required: string[]; properties: { path: { type: string }; operations: { type: string; items: { type: string; required: string[]; properties: { op: { type: string } }; additionalProperties: unknown } } } }
    expect(schema.required).toEqual(['path', 'operations'])
    expect(schema.properties.path.type).toBe('string')
    expect(schema.properties.operations.type).toBe('array')
    const item = schema.properties.operations.items
    expect(item).toMatchObject({ type: 'object', required: ['op'], properties: { op: { type: 'string' } } })
    expect(item.additionalProperties).toEqual({})
    expect(JSON.stringify(schema)).not.toContain('anyOf')
    const parsed = (tool.inputSchema as z.ZodType).parse({ path: 'a.xlsx', operations: [{ op: 'set_cells', sheet: 'S', start: 'A1', values: [[1, { formula: 'SUM(A1)' }]] }] }) as { operations: Record<string, unknown>[] }
    expect(parsed.operations[0]).toEqual({ op: 'set_cells', sheet: 'S', start: 'A1', values: [[1, { formula: 'SUM(A1)' }]] })
    expect(() => (tool.inputSchema as z.ZodType).parse({ path: 'a.xlsx', operations: [{ sheet: 'S' }] })).toThrow()
  })

  it('the bound tool runs through the handler', async () => {
    writeFileSync(join(proj, 'memo.docx'), await docx())
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
    process.env.HOME = home
    process.env.USERPROFILE = home
    try {
      const tool = harnessToolsFor(ctxFor()).find((t) => t.name === EDIT_DOCUMENT_TOOL)!
      expect(await tool.call({ path: 'memo.docx', operations: [{ op: 'append_markdown', markdown: 'Bound.' }] }, { agentId: ROOT_AGENT_ID })).toContain('Edited')
      expect(await tool.call({ path: 'memo.docx', operations: [] }, { agentId: ROOT_AGENT_ID })).toContain('xlsx ops:')
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })
})
