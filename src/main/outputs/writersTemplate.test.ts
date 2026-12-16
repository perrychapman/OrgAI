import { createHash } from 'node:crypto'
import JSZip from 'jszip'
import { describe, expect, it, vi } from 'vitest'
import type { OutputProduceInput } from '@shared/types'
import { EditRefusal, type TemplateResult } from './editCommon'
import { PREVIEW_QUEUE_MAX, queuedHeavy } from './heavyQueue'
import { renderProduced, renderProducedWithNotes, type TemplateRenderDeps } from './writers'

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex')
const noImages = { read: (): Buffer => { throw new Error('no images') } }

/** A real docx with the template's identity added to its properties. */
async function templateDocx(): Promise<Buffer> {
  const z = await JSZip.loadAsync(await renderProduced({ kind: 'docx', title: 'Template', content: '# Heading\n\nTemplate body' }))
  z.file('docProps/core.xml', '<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Jane Template</dc:creator><dc:title>Secret title</dc:title></cp:coreProperties>')
  z.file('docProps/custom.xml', '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"><property name="ProjectCodename"/></Properties>')
  let ct = await z.file('[Content_Types].xml')!.async('string')
  if (!ct.includes('/docProps/custom.xml')) ct = ct.replace('</Types>', '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>')
  z.file('[Content_Types].xml', ct)
  let rels = await z.file('_rels/.rels')!.async('string')
  rels = rels.replace('</Relationships>', '<Relationship Id="rIdC" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>')
  z.file('_rels/.rels', rels)
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

const asInput = (kind: OutputProduceInput['kind'], content: OutputProduceInput['content'], template?: Buffer): OutputProduceInput => ({
  kind,
  title: 'New report',
  content,
  ...(template ? { template: { bytes: new Uint8Array(template.buffer, template.byteOffset, template.byteLength), name: 'brand.docx' } } : {})
})

describe('renderProducedWithNotes: no template', () => {
  it('is renderProduced with no notes (nothing changes without a template)', async () => {
    const input = asInput('docx', '# Plan\n\nBody')
    const a = await renderProducedWithNotes(input, undefined, 'Plan')
    expect(a.notes).toEqual([])
    expect(a.bytes.length).toBeGreaterThan(100)
    const j = await renderProducedWithNotes({ kind: 'json', title: 't', content: '{"a":1}' })
    expect(j.bytes.toString('utf8')).toBe('{"a":1}')
    await expect(renderProducedWithNotes({ kind: 'exe' as never, title: 't', content: 'x' })).rejects.toThrow('That kind of file cannot be produced.')
  })
})

describe('renderProducedWithNotes: with a template', () => {
  it('checks the package, calls the format builder with the template and the content, then removes the template identity and reads the result back', async () => {
    const tpl = await templateDocx()
    const before = sha(tpl)
    const docx = vi.fn(async (template: Buffer, markdown: string): Promise<TemplateResult> => {
      expect(sha(template)).toBe(before)
      expect(markdown).toBe('# New\n\nBody')
      return { buffer: template, notes: ['Used the template styles "Heading 1" and "Normal".'] }
    })
    const r = await renderProducedWithNotes(asInput('docx', '# New\n\nBody', tpl), undefined, 'New report', { docx })
    expect(docx).toHaveBeenCalledTimes(1)
    expect(sha(tpl)).toBe(before)
    expect(r.notes[0]).toBe('Used the template styles "Heading 1" and "Normal".')
    expect(r.notes.join(' ')).toContain('Removed from the template copy: custom properties')
    const out = await JSZip.loadAsync(r.bytes)
    expect(out.file('docProps/custom.xml')).toBeNull()
    const props = await out.file('docProps/core.xml')!.async('string')
    expect(props).toContain('<dc:title>New report</dc:title>')
    expect(props).toContain('<dc:creator>OrgAI</dc:creator>')
    for (const leaked of ['Jane Template', 'Secret title', 'ProjectCodename']) expect(JSON.stringify(await Promise.all(Object.values(out.files).filter((f) => !f.dir).map((f) => f.async('string'))))).not.toContain(leaked)
  })

  it('hands an xlsx workbook and a pptx deck with the deck images to their builders', async () => {
    const x = vi.fn(async (): Promise<TemplateResult> => ({ buffer: await renderProduced({ kind: 'xlsx', title: 't', content: { sheets: [{ name: 'S', rows: [['a']] }] } }), notes: [] }))
    const xlsxTemplate = await renderProduced({ kind: 'xlsx', title: 't', content: { sheets: [{ name: 'T', rows: [['x']] }] } })
    const workbook = { sheets: [{ name: 'Data', rows: [['a', 1]] }] }
    const rx = await renderProducedWithNotes(asInput('xlsx', workbook, xlsxTemplate), undefined, 'Book', { xlsx: x })
    expect(x).toHaveBeenCalledWith(expect.any(Buffer), workbook)
    expect(rx.bytes.length).toBeGreaterThan(100)

    const { renderDeck } = await import('./formats')
    const deck = { slides: [{ layout: 'title' as const, title: 'T' }] }
    const pptxTemplate = await renderDeck(deck, noImages)
    const p = vi.fn(async (): Promise<TemplateResult> => ({ buffer: await renderDeck(deck, noImages), notes: ['kept layouts'] }))
    const rp = await renderProducedWithNotes(asInput('pptx', deck, pptxTemplate), noImages, 'Deck', { pptx: p })
    expect(p).toHaveBeenCalledWith(expect.any(Buffer), deck, noImages)
    expect(rp.notes[0]).toBe('kept layouts')
  })

  it('refuses before opening the template when the content is bad (a workbook, text too large, a deck with no image reader)', async () => {
    const tpl = await templateDocx()
    const never = vi.fn()
    const deps: TemplateRenderDeps = { docx: never, xlsx: never, pptx: never }
    await expect(renderProducedWithNotes(asInput('xlsx', { sheets: [] }, tpl), undefined, 'T', deps)).rejects.toThrow('at least one sheet')
    await expect(renderProducedWithNotes(asInput('docx', 'x'.repeat(2 * 1024 * 1024), tpl), undefined, 'T', deps)).rejects.toThrow('larger than')
    await expect(renderProducedWithNotes(asInput('pptx', { slides: [] }, tpl), undefined, 'T', deps)).rejects.toThrow('project folder')
    expect(never).not.toHaveBeenCalled()
  })

  it('refuses a template for other kinds, an empty or malformed template, and a package the policy refuses (file text only as quoted data)', async () => {
    const tpl = await templateDocx()
    await expect(renderProducedWithNotes(asInput('json', '{}', tpl))).rejects.toThrow('A template is only for docx, xlsx and pptx files.')
    await expect(renderProducedWithNotes({ ...asInput('docx', 'x'), template: { bytes: new Uint8Array(0), name: 'a.docx' } })).rejects.toThrow('The template is not valid.')
    await expect(renderProducedWithNotes({ ...asInput('docx', 'x'), template: { bytes: 'nope' as never, name: 'a.docx' } })).rejects.toThrow('The template is not valid.')
    // A docx template used for an xlsx output: the format's main content type does not match.
    await expect(renderProducedWithNotes(asInput('xlsx', { sheets: [{ name: 'S', rows: [] }] }, tpl))).rejects.toThrow(/not an Excel workbook that OrgAI can edit/)
    // An embedded object: refused with the sentence, the part name quoted after it as data.
    const z = await JSZip.loadAsync(tpl)
    z.file('word/embeddings/oleObject1.bin', 'x')
    const bad = await z.generateAsync({ type: 'nodebuffer' })
    const never = vi.fn()
    await expect(renderProducedWithNotes(asInput('docx', 'x', bad), undefined, 'T', { docx: never })).rejects.toThrow(/embedded or linked objects[\s\S]*Details from the file, as data: "Part: word\/embeddings\/oleObject1\.bin"/)
    expect(never).not.toHaveBeenCalled()
  })

  it('passes a builder refusal on as one sentence and hides any other error behind a generic one', async () => {
    const tpl = await templateDocx()
    await expect(renderProducedWithNotes(asInput('docx', 'x', tpl), undefined, 'T', { docx: async () => { throw new EditRefusal('This template has no "Body Text" style.', ['Styles: "Normal", "Title"']) } })).rejects.toThrow(
      /^This template has no "Body Text" style\. Details from the file, as data: "Styles: "Normal", "Title""\.$/
    )
    const e = await renderProducedWithNotes(asInput('docx', 'x', tpl), undefined, 'T', { docx: async () => { throw new Error('C:\\Users\\jane\\secret.docx exploded at line 9') } }).catch((x: Error) => x)
    expect((e as Error).message).toBe('OrgAI could not build the file from the template. Try again without the template, or tell the user.')
  })

  it('refuses a result that does not read back or is not a package', async () => {
    const tpl = await templateDocx()
    await expect(renderProducedWithNotes(asInput('docx', 'x', tpl), undefined, 'T', { docx: async (t) => ({ buffer: t, notes: [] }), readsBack: async () => false })).rejects.toThrow('did not read back cleanly')
    // A builder that returns something that is not a package at all fails in finalize, not in the file system.
    await expect(renderProducedWithNotes(asInput('docx', 'x', tpl), undefined, 'T', { docx: async () => ({ buffer: Buffer.from('not a zip'), notes: [] }) })).rejects.toThrow('OrgAI could not build the file from the template.')
  })

  it('runs through the shared heavy queue: a full queue answers "try again" and the builder is not called', async () => {
    const tpl = await templateDocx()
    const gates: Array<() => void> = []
    const held = Array.from({ length: PREVIEW_QUEUE_MAX }, () => queuedHeavy(() => new Promise<number>((res) => gates.push(() => res(1))), 0))
    const docx = vi.fn(async (t: Buffer) => ({ buffer: t, notes: [] }))
    await expect(renderProducedWithNotes(asInput('docx', 'x', tpl), undefined, 'T', { docx })).rejects.toThrow('Too many documents are being processed.')
    expect(docx).not.toHaveBeenCalled()
    // Release the queue one at a time (each waits for the previous one).
    for (let i = 0; i < PREVIEW_QUEUE_MAX; i++) {
      await vi.waitFor(() => expect(gates.length).toBeGreaterThan(i))
      gates[i]!()
    }
    await Promise.all(held)
    const ok = await renderProducedWithNotes(asInput('docx', 'x', tpl), undefined, 'T', { docx })
    expect(ok.bytes.length).toBeGreaterThan(100)
  })
})
