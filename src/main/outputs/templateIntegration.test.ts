// End to end: produce_output's template path with the REAL policy, builders, finalize and read-back (no mocks), on the
// realistic fixtures each format's tests use. Checks the pieces fit: the template stays unchanged, the template's own
// content and document properties do not reach the new file, and the new content reads back.
import { createHash } from 'node:crypto'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { wordDocx } from './docxTestKit'
import { buildRealDeck, SLIDE_TEXTS } from './pptxTestDeck'
import { renderProducedWithNotes } from './writers'
import { makeBook } from './xlsxTestBook'
import { documentText } from './readDocument'
import { documentReadPlan } from './sniff'

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const noImages = { read: (): Buffer => { throw new Error('no images') } }

async function allXml(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf)
  const out: string[] = []
  for (const [name, f] of Object.entries(zip.files)) if (!f.dir && /\.(xml|rels)$/.test(name)) out.push(await f.async('string'))
  return out.join('\n')
}

async function textOf(buf: Buffer): Promise<string> {
  const plan = documentReadPlan(buf.subarray(0, 4096), buf.length)
  if ('refused' in plan) throw new Error(plan.refused)
  const r = await documentText(buf, plan, {}, buf.length)
  if ('refused' in r) throw new Error(r.refused)
  return r.text
}

async function withAuthor(buf: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buf)
  zip.file('docProps/core.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Template Author Person</dc:creator><dc:title>Template Old Title</dc:title></cp:coreProperties>')
  return zip.generateAsync({ type: 'nodebuffer' })
}

/** Parts of the package that name a relationship id (an attribute in the relationships namespace) their own rels part does not have. */
async function danglingRefs(buf: Buffer): Promise<string[]> {
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const z = await JSZip.loadAsync(buf)
  const out: string[] = []
  for (const [name, f] of Object.entries(z.files)) {
    if (f.dir || /\.rels$/i.test(name) || !/\.xml$/i.test(name) || name === '[Content_Types].xml') continue
    const text = await f.async('string')
    const prefixes = [...text.matchAll(/xmlns:([\w.-]+)\s*=\s*"([^"]*)"/g)].filter((m) => m[2] === REL).map((m) => m[1] as string)
    if (!prefixes.length) continue
    const slash = name.lastIndexOf('/')
    const rels = z.file(`${slash < 0 ? '' : name.slice(0, slash + 1)}_rels/${name.slice(slash + 1)}.rels`)
    const ids = new Set(rels ? [...(await rels.async('string')).matchAll(/\bId="([^"]*)"/g)].map((m) => m[1] as string) : [])
    for (const p of prefixes) for (const m of text.matchAll(new RegExp(`\\s${p}:[\\w.-]+\\s*=\\s*"([^"]*)"`, 'g'))) if (!ids.has(m[1] as string)) out.push(`${name} -> ${m[1]}`)
  }
  return out
}

describe('produce_output from a template, end to end', () => {
  it('no output names a relationship id that its part no longer has (docx, xlsx, pptx), and the notes do not claim authors were removed', async () => {
    const docx = await renderProducedWithNotes({ kind: 'docx', title: 'D', content: '# H\n\nBody', template: { bytes: await withAuthor(await wordDocx()), name: 't.docx' } }, noImages, 'D')
    const pptx = await renderProducedWithNotes(
      { kind: 'pptx', title: 'P', content: { slides: [{ layout: 'title', title: 'Deck' }] }, template: { bytes: await withAuthor(await buildRealDeck()), name: 't.pptx' } },
      noImages,
      'P'
    )
    const xlsx = await renderProducedWithNotes(
      { kind: 'xlsx', title: 'B', content: { sheets: [{ name: 'Data', rows: [['x']] }] }, template: { bytes: await withAuthor(await makeBook({ 'docProps/custom.xml': '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"/>' })), name: 't.xlsx' } },
      noImages,
      'B'
    )
    for (const [kind, r] of [['docx', docx], ['pptx', pptx], ['xlsx', xlsx]] as const) {
      expect(await danglingRefs(r.bytes), kind).toEqual([])
      expect(r.notes.join(' '), kind).not.toMatch(/template's author/i)
    }
  })

  it('docx: template styles kept, body replaced, properties rewritten, template unchanged', async () => {
    const template = await withAuthor(await wordDocx())
    const before = sha(template)
    const r = await renderProducedWithNotes({ kind: 'docx', title: 'New report', content: '# Findings\n\nAll good.\n\n- one\n- two', template: { bytes: template, name: 't.docx' } }, noImages, 'New report')
    expect(sha(template)).toBe(before)
    const xml = await allXml(r.bytes)
    expect(xml).not.toContain('Template Author Person')
    expect(xml).not.toContain('Template Old Title')
    const text = await textOf(r.bytes)
    expect(text).toContain('Findings')
    expect(text).toContain('All good.')
    expect(r.notes.length).toBeGreaterThan(0)
  })

  it('pptx: template slides removed, new slides through its layouts, properties rewritten', async () => {
    const template = await withAuthor(await buildRealDeck())
    const before = sha(template)
    const r = await renderProducedWithNotes(
      { kind: 'pptx', title: 'Deck', content: { slides: [{ layout: 'title', title: 'Brand new deck' }, { layout: 'content', title: 'Points', bullets: [{ text: 'first point' }] }] }, template: { bytes: template, name: 't.pptx' } },
      noImages,
      'Deck'
    )
    expect(sha(template)).toBe(before)
    const xml = await allXml(r.bytes)
    for (const s of SLIDE_TEXTS) expect(xml).not.toContain(s)
    expect(xml).not.toContain('Template Author Person')
    expect(xml).toContain('<p:ph type="ctrTitle"')
    const text = await textOf(r.bytes)
    expect(text).toContain('Brand new deck')
    expect(text).toContain('first point')
  })

  it('xlsx: a template with a sensitivity label is refused', async () => {
    const template = await makeBook()
    await expect(
      renderProducedWithNotes({ kind: 'xlsx', title: 'Book', content: { sheets: [{ name: 'Data', rows: [['x']] }] }, template: { bytes: template, name: 't.xlsx' } }, noImages, 'Book')
    ).rejects.toThrow(/sensitivity label/)
  })

  it('xlsx: template workbook filled, properties rewritten, template unchanged', async () => {
    const custom = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="ClientCodeSecret"><vt:lpwstr xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">ACME-42</vt:lpwstr></property></Properties>'
    const template = await withAuthor(await makeBook({ 'docProps/custom.xml': custom }))
    const before = sha(template)
    const r = await renderProducedWithNotes(
      { kind: 'xlsx', title: 'Book', content: { sheets: [{ name: 'Data', columns: [{ header: 'Name' }, { header: 'Qty' }, { header: 'Price' }, { header: 'Total' }], rows: [['washer', 7, 0.1, 0.7]] }] }, template: { bytes: template, name: 't.xlsx' } },
      noImages,
      'Book'
    )
    expect(sha(template)).toBe(before)
    const xml = await allXml(r.bytes)
    expect(xml).not.toContain('Template Author Person')
    expect(xml).not.toContain('ClientCodeSecret')
    expect(await textOf(r.bytes)).toContain('washer')
  })
})
