import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { OutputProduceInput } from '@shared/types'
import type { OutputScope, OutputsServiceApi } from './api'
import type { TemplateResult } from './editCommon'
import { createOutputsService } from './service'
import { renderProduced } from './writers'

// The docx builder belongs to the docx engineer; here it only records what the service gave it.
const built = vi.hoisted(() => ({ calls: [] as Array<{ template: Buffer; markdown: string }>, notes: ['Used the template\'s "Heading 1" style.'] }))
vi.mock('./docxTemplate', () => ({
  docxFromTemplate: async (template: Buffer, markdown: string): Promise<TemplateResult> => {
    built.calls.push({ template, markdown })
    // The content shows in the bytes, so a changed text is a changed file.
    const z = await (await import('jszip')).default.loadAsync(template)
    z.file('word/content-marker.txt', markdown)
    return { buffer: await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), notes: built.notes }
  }
}))

let root: string
let project: string
let svc: OutputsServiceApi
let scope: OutputScope
const src = { runId: 'run_a', agentId: 'agent_1', role: 'Analyst' }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orgai-outtpl-'))
  project = join(root, 'proj')
  const data = join(root, 'data')
  mkdirSync(project)
  mkdirSync(data)
  svc = createOutputsService(data)
  scope = { projectId: 'p1', projectPath: project, allowedDirectories: [], referenceDirectories: [] }
  built.calls.length = 0
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

async function templateInput(over: Partial<OutputProduceInput> = {}): Promise<{ input: OutputProduceInput; bytes: Buffer }> {
  const bytes = await renderProduced({ kind: 'docx', title: 'Brand', content: '# Brand\n\nStyled' })
  return { bytes, input: { kind: 'docx', title: 'Q3 report', content: '# Q3\n\nText', template: { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), name: 'brand.docx' }, ...over } }
}

describe('produce with a template', () => {
  it('writes the template-built file and returns the builder and policy notes on the result', async () => {
    const { input, bytes } = await templateInput({ fileName: 'q3' })
    const r = await svc.produce(scope, input, src)
    expect(r.created).toBe(true)
    expect(built.calls).toHaveLength(1)
    expect(built.calls[0]!.markdown).toBe('# Q3\n\nText')
    expect(built.calls[0]!.template.equals(bytes)).toBe(true)
    expect(r.notes?.[0]).toBe('Used the template\'s "Heading 1" style.')
    expect(r.notes?.join(' ')).toContain('were not copied')
    const file = join(project, 'outputs', 'q3.docx')
    expect(existsSync(file)).toBe(true)
    const out = await JSZip.loadAsync(readFileSync(file))
    expect(await out.file('docProps/core.xml')!.async('string')).toContain('<dc:title>Q3 report</dc:title>')
    // Only the produced file was written: the template's bytes are in memory, never a file of its own.
    expect(readdirSync(join(project, 'outputs'))).toEqual(['q3.docx'])
  })

  it('keeps the notes on a new version and on an unchanged result, and adds none without a template', async () => {
    // The document properties carry the build time (to the second): a fixed clock keeps "the same content" the same bytes.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'))
    onTestFinished(() => { vi.useRealTimers() })
    const a = await templateInput({ fileName: 'q3' })
    const first = await svc.produce(scope, a.input, src)
    const again = await svc.produce(scope, a.input, src)
    expect(again).toMatchObject({ created: false, versioned: false })
    expect(again.notes?.length).toBeGreaterThan(0)
    const changed = await svc.produce(scope, { ...a.input, content: '# Q3\n\nChanged', overwrite: true }, src)
    expect(changed).toMatchObject({ created: false, versioned: true })
    expect(changed.notes?.length).toBeGreaterThan(0)
    expect(changed.output.id).toBe(first.output.id)
    const plain = await svc.produce(scope, { kind: 'markdown', title: 'Plain', content: '# Plain' }, src)
    expect(plain.notes).toBeUndefined()
  })

  it('refuses a template the policy refuses and writes nothing', async () => {
    const { input } = await templateInput({ fileName: 'q3' })
    const z = await JSZip.loadAsync(Buffer.from(input.template!.bytes))
    z.file('word/embeddings/oleObject1.bin', 'x')
    const bad = await z.generateAsync({ type: 'nodebuffer' })
    await expect(svc.produce(scope, { ...input, template: { bytes: new Uint8Array(bad), name: 'x.docx' } }, src)).rejects.toThrow(/embedded or linked objects/)
    expect(existsSync(join(project, 'outputs', 'q3.docx'))).toBe(false)
    expect(svc.list('p1')).toEqual([])
    expect(built.calls).toHaveLength(0)
  })
})
