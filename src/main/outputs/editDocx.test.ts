import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { EDIT_DOCUMENT_MARKDOWN_MAX_BYTES, EDIT_DOCUMENT_REPLACEMENTS_MAX, EDIT_DOCUMENT_TEXT_MAX_CHARS } from '@shared/types'
import { EditRefusal, type DocxEditOperation } from './editCommon'
import { editDocx } from './editDocx'
import { markdownToDocx } from './markdownDoc'
import { DOCX_PREVIEW_MAX_XML_BYTES, previewDocxBuffer } from './preview'
import { documentText } from './readDocument'
import { blocksToMarkdown } from './readText'
import { DOCUMENT_HEAD_BYTES, documentReadPlan } from './sniff'
import { parseXml } from './xmlLite'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
const DOC_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
const STYLES_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml'
const NUMBERING_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

// ---------- fixtures ----------

const r = (text: string, rPr = ''): string => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
const p = (...inner: string[]): string => `<w:p>${inner.join('')}</w:p>`
const heading = (text: string, level = 1): string => p(`<w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr>`, r(text))

const STYLES_PLAIN = `${HEAD}<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`
const STYLES_H1 = `${HEAD}<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/></w:style></w:styles>`

interface Fixture {
  body: string
  styles?: string | null
  numbering?: string | null
  main?: string
  absoluteTarget?: boolean
  withDocRels?: boolean
  withRelsDefault?: boolean
  rootExtra?: string
  decoy?: boolean
}

async function build(f: Fixture): Promise<Buffer> {
  const main = f.main ?? 'word/document.xml'
  const base = main.slice(main.lastIndexOf('/') + 1)
  const styles = f.styles === undefined ? STYLES_H1 : f.styles
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      (f.withRelsDefault === false ? '' : '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>') +
      `<Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/octet-stream"/>` +
      `<Override PartName="/${main}" ContentType="${DOC_CT}"/>` +
      (styles !== null ? `<Override PartName="/word/styles.xml" ContentType="${STYLES_CT}"/>` : '') +
      (f.numbering ? `<Override PartName="/word/numbering.xml" ContentType="${NUMBERING_CT}"/>` : '') +
      `</Types>`
  )
  zip.file('_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="${f.absoluteTarget ? '/' : ''}${main}"/></Relationships>`)
  zip.file(
    main,
    `${HEAD}<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:mc="${MC}"${f.rootExtra ?? ''}><w:body>${f.body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>`
  )
  if (f.withDocRels !== false) {
    zip.file(
      `${main.slice(0, main.lastIndexOf('/') + 1)}_rels/${base}.rels`,
      `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        (styles !== null ? `<Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/>` : '') +
        (f.numbering ? `<Relationship Id="rId2" Type="${R}/numbering" Target="numbering.xml"/>` : '') +
        `<Relationship Id="rId9" Type="${R}/hyperlink" Target="https://old.example/" TargetMode="External"/></Relationships>`
    )
  }
  if (styles !== null) zip.file('word/styles.xml', styles)
  if (f.numbering) zip.file('word/numbering.xml', f.numbering)
  if (f.decoy) zip.file('word/document.xml', `${HEAD}<w:document xmlns:w="${W}"><w:body>${p(r('decoy text'))}</w:body></w:document>`)
  zip.file('word/media/blob.bin', Buffer.from([0, 1, 2, 3, 250, 251, 252, 253, 0, 0, 7]))
  zip.file('docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"/>`)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

// ---------- helpers ----------

async function entries(buf: Buffer): Promise<{ order: string[]; bytes: Map<string, Buffer> }> {
  const zip = await JSZip.loadAsync(buf)
  const order = Object.keys(zip.files)
  const bytes = new Map<string, Buffer>()
  for (const n of order) if (!zip.files[n].dir) bytes.set(n, await zip.files[n].async('nodebuffer'))
  return { order, bytes }
}

const part = async (buf: Buffer, name: string): Promise<string> => {
  const e = await entries(buf)
  const b = e.bytes.get(name)
  if (!b) throw new Error(`no part ${name}`)
  return b.toString('utf8')
}

/** Entries not listed in `changed` are byte-identical and in the same order; `added` come after, nothing else. */
async function expectOnlyChanged(before: Buffer, after: Buffer, changed: string[], added: string[] = []): Promise<void> {
  const a = await entries(before)
  const b = await entries(after)
  expect(b.order.slice(0, a.order.length)).toEqual(a.order)
  expect(b.order.slice(a.order.length).sort()).toEqual([...added].sort())
  for (const [n, data] of a.bytes) {
    const now = b.bytes.get(n)
    expect(now, n).toBeDefined()
    if (changed.includes(n)) expect(now!.equals(data), `${n} should differ`).toBe(false)
    else expect(now!.equals(data), `${n} should be byte-identical`).toBe(true)
  }
}

async function readBack(buf: Buffer): Promise<string> {
  const pv = await previewDocxBuffer(buf)
  if (pv.kind !== 'document') throw new Error(`no preview: ${pv.kind === 'none' ? pv.reason : pv.kind}`)
  return blocksToMarkdown(pv.blocks)
}

async function previewJson(buf: Buffer): Promise<string> {
  const pv = await previewDocxBuffer(buf)
  if (pv.kind !== 'document') throw new Error('no preview')
  return JSON.stringify(pv.blocks)
}

async function viaReadDocument(buf: Buffer): Promise<string> {
  const plan = documentReadPlan(buf.subarray(0, DOCUMENT_HEAD_BYTES), buf.length)
  if ('refused' in plan) throw new Error(plan.refused)
  const r2 = await documentText(buf.subarray(0, plan.maxBytes), plan, {}, buf.length)
  if ('refused' in r2) throw new Error(r2.refused)
  return r2.text
}

async function refusal(buf: Buffer, ops: DocxEditOperation[]): Promise<EditRefusal> {
  try {
    await editDocx(buf, ops)
  } catch (e) {
    expect(e).toBeInstanceOf(EditRefusal)
    return e as EditRefusal
  }
  throw new Error('expected a refusal')
}

const rep = (find: string, replace: string, expectCount?: number): DocxEditOperation => ({ op: 'replace_text', find, replace, ...(expectCount !== undefined ? { expectCount } : {}) })
const app = (markdown: string): DocxEditOperation => ({ op: 'append_markdown', markdown })
const ins = (headingText: string, markdown: string, occurrence?: number): DocxEditOperation => ({ op: 'insert_markdown_after_heading', heading: headingText, markdown, ...(occurrence !== undefined ? { occurrence } : {}) })

/** Every part the edit changed must parse with the safe tokenizer. */
async function expectWellFormed(buf: Buffer): Promise<void> {
  const e = await entries(buf)
  for (const [n, data] of e.bytes) if (/\.(xml|rels)$/.test(n)) parseXml(data.toString('utf8'))
}

// ---------- replace_text ----------

describe('replace_text', () => {
  it('replaces text made by markdownToDocx and changes nothing else in the package', async () => {
    const src = await markdownToDocx('# Title\n\nHello world, hello again.\n\n- one\n- two\n')
    const res = await editDocx(src, [rep('world', 'planet')])
    expect(res.summary).toEqual(['Replaced 1 match.'])
    expect(res.notes.join(' ')).toMatch(/searched the document body, its tables and text boxes, headers, footers, footnotes and endnotes\. Comments and document properties were not changed/)
    await expectOnlyChanged(src, res.buffer, ['word/document.xml'])
    const before = await part(src, 'word/document.xml')
    expect(await part(res.buffer, 'word/document.xml')).toBe(before.replace('Hello world', 'Hello planet'))
    expect(await readBack(res.buffer)).toContain('Hello planet, hello again.')
    expect(await viaReadDocument(res.buffer)).toContain('Hello planet, hello again.')
  })

  it('is case sensitive and counts every match, in several paragraphs', async () => {
    const src = await build({ body: p(r('Hello hello HELLO')) + p(r('say hello')) })
    const res = await editDocx(src, [rep('hello', 'bye')])
    expect(res.summary).toEqual(['Replaced 2 matches.'])
    expect(await readBack(res.buffer)).toBe('Hello bye HELLO\n\nsay bye')
  })

  it('rewrites split runs: the replacement takes the first affected run, later runs only lose the match', async () => {
    const body = p(r('Hel', '<w:b/>'), r('lo wor', '<w:i/>'), r('ld and more', '<w:u w:val="single"/>'))
    const src = await build({ body })
    const res = await editDocx(src, [rep('Hello world', 'Goodbye')])
    const xml = await part(res.buffer, 'word/document.xml')
    expect(xml).toContain('<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Goodbye</w:t></w:r>')
    expect(xml).toContain('<w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve"> and more</w:t></w:r>')
    expect(xml).not.toContain('Hello')
    // the middle run keeps its properties and has no text left
    expect(xml).toContain('<w:r><w:rPr><w:i/></w:rPr></w:r>')
    expect(await readBack(res.buffer)).toBe('Goodbye and more')
    expect(await previewJson(res.buffer)).toContain('{"text":"Goodbye","bold":true}')
  })

  it('handles a match inside one run with text on both sides, and several matches in one run', async () => {
    const src = await build({ body: p(r('a-b-c', '<w:b/>'), r('-d')) })
    const res = await editDocx(src, [rep('-', '+')])
    expect(res.summary).toEqual(['Replaced 3 matches.'])
    expect(await part(res.buffer, 'word/document.xml')).toContain('<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">a+b+c</w:t>')
    expect(await readBack(res.buffer)).toBe('a+b+c+d')
    expect(await previewJson(res.buffer)).toContain('{"text":"a+b+c","bold":true}')
  })

  it('deleting with an empty replacement leaves an empty run with its properties', async () => {
    const src = await build({ body: p(r('keep '), r('drop', '<w:b/>'), r(' keep')) })
    const res = await editDocx(src, [rep('drop', '')])
    expect(await readBack(res.buffer)).toBe('keep keep')
    await expectWellFormed(res.buffer)
  })

  it('matches and writes tabs and line breaks as w:tab and w:br', async () => {
    const src = await build({ body: p('<w:r><w:t>Name</w:t><w:tab/><w:t>Value</w:t></w:r>') })
    const res = await editDocx(src, [rep('Name\tValue', 'A\tB\nC\r\nD')])
    const xml = await part(res.buffer, 'word/document.xml')
    expect(xml).toContain('<w:t xml:space="preserve">A</w:t><w:tab/><w:t xml:space="preserve">B</w:t><w:br/><w:t xml:space="preserve">C</w:t><w:br/><w:t xml:space="preserve">D</w:t>')
    await expectWellFormed(res.buffer)
  })

  it('never matches across paragraphs, line breaks, pictures or fields', async () => {
    const src = await build({ body: p(r('foo')) + p(r('bar')) + p('<w:r><w:t>one</w:t><w:br/><w:t>two</w:t></w:r>') + p(r('pic'), '<w:r><w:drawing/></w:r>', r('ture')) })
    expect((await refusal(src, [rep('foobar', 'x')])).message).toBe('operation 1 (replace_text): The text to find was not found; nothing was changed.')
    await refusal(src, [rep('onetwo', 'x')])
    await refusal(src, [rep('picture', 'x')])
    await refusal(src, [rep('pic\uFFFCture', 'x')])
  })

  it('refuses zero matches, a wrong expectCount (with the real count) and too many matches', async () => {
    const src = await build({ body: p(r('a b a b a')) })
    expect((await refusal(src, [rep('zzz', 'x')])).message).toContain('The text to find was not found; nothing was changed.')
    expect((await refusal(src, [rep('a', 'x', 2)])).message).toBe('operation 1 (replace_text): The text to find appears 3 times, not 2; nothing was changed.')
    expect((await refusal(src, [rep('b', 'x', 3)])).message).toContain('appears 2 times, not 3')
    const ok = await editDocx(src, [rep('a', 'x', 3)])
    expect(ok.summary).toEqual(['Replaced 3 matches.'])
    const many = await build({ body: p(r('a'.repeat(EDIT_DOCUMENT_REPLACEMENTS_MAX + 1))) })
    expect((await refusal(many, [rep('a', 'b')])).message).toMatch(/more than 10000 times/)
    const exactly = await build({ body: p(r('a'.repeat(EDIT_DOCUMENT_REPLACEMENTS_MAX))) })
    const done = await editDocx(exactly, [rep('a', 'b')])
    expect(done.summary).toEqual(['Replaced 10000 matches.'])
  })

  it('leaves field codes, field results and deleted text alone', async () => {
    const field =
      r('Page ') +
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
      r('7') +
      '<w:r><w:fldChar w:fldCharType="end"/></w:r>' +
      r(' of 9') +
      '<w:del w:id="3" w:author="x"><w:r><w:delText>secret</w:delText></w:r></w:del>'
    const src = await build({ body: p(field) })
    for (const find of ['PAGE', '7', 'secret', 'Page 7 of 9', 'Page 7']) {
      expect((await refusal(src, [rep(find, 'x')])).message, find).toContain('not found')
    }
    const res = await editDocx(src, [rep('Page ', 'Seite '), rep(' of 9', ' von 9')])
    const xml = await part(res.buffer, 'word/document.xml')
    expect(xml).toContain('<w:instrText xml:space="preserve"> PAGE </w:instrText>')
    expect(xml).toContain('<w:fldChar w:fldCharType="begin"/>')
    expect(xml).toContain('<w:delText>secret</w:delText>')
    expect(xml).toContain(r('7'))
    expect(await readBack(res.buffer)).toContain('Seite')
  })

  it('treats a field that spans paragraphs as opaque in between', async () => {
    const body =
      p(r('before '), '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>TOC</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>') +
      p(r('entry text')) +
      p('<w:r><w:fldChar w:fldCharType="end"/></w:r>', r(' after'))
    const src = await build({ body })
    expect((await refusal(src, [rep('entry', 'x')])).message).toContain('not found')
    const res = await editDocx(src, [rep('after', 'later'), rep('before', 'prior')])
    expect(await part(res.buffer, 'word/document.xml')).toContain('entry text')
  })

  it('refuses a match inside tracked changes, but not a paragraph that merely contains some', async () => {
    const body =
      p(r('plain words '), '<w:ins w:id="1" w:author="a" w:date="2025-01-01T00:00:00Z"><w:r><w:t>inserted words</w:t></w:r></w:ins>') +
      p(r('foo'), '<w:del w:id="2" w:author="a"><w:r><w:delText>gone</w:delText></w:r></w:del>', r('bar'))
    const src = await build({ body })
    expect((await refusal(src, [rep('inserted', 'x')])).message).toContain('inside tracked changes')
    expect((await refusal(src, [rep('foobar', 'x')])).message).toContain('runs across tracked changes')
    const res = await editDocx(src, [rep('plain', 'simple')])
    const xml = await part(res.buffer, 'word/document.xml')
    expect(xml).toContain('simple words ')
    expect(xml).toContain('<w:ins w:id="1" w:author="a" w:date="2025-01-01T00:00:00Z"><w:r><w:t>inserted words</w:t></w:r></w:ins>')
  })

  it('refuses a match that overlaps a comment range', async () => {
    const body =
      p(r('free '), '<w:commentRangeStart w:id="0"/>', r('commented words'), '<w:commentRangeEnd w:id="0"/>', r(' free')) +
      p(r('foo'), '<w:commentRangeStart w:id="1"/><w:commentRangeEnd w:id="1"/>', r('bar')) +
      p('<w:commentRangeStart w:id="2"/>', r('first')) +
      p(r('second'), '<w:commentRangeEnd w:id="2"/>', r(' tail'))
    const src = await build({ body })
    expect((await refusal(src, [rep('commented', 'x')])).message).toContain('a comment is attached to')
    expect((await refusal(src, [rep('foobar', 'x')])).message).toContain("runs across a comment's range")
    expect((await refusal(src, [rep('second', 'x')])).message).toContain('a comment is attached to')
    const res = await editDocx(src, [rep('free', 'open'), rep('tail', 'end')])
    expect(await readBack(res.buffer)).toContain('open commented words open')
  })

  it('refuses a match inside a content control', async () => {
    const body =
      p(r('outside '), '<w:sdt><w:sdtPr><w:alias w:val="x"/></w:sdtPr><w:sdtContent>', r('inline control'), '</w:sdtContent></w:sdt>') +
      '<w:sdt><w:sdtPr/><w:sdtContent>' +
      p(r('block control')) +
      '</w:sdtContent></w:sdt>'
    const src = await build({ body })
    expect((await refusal(src, [rep('inline', 'x')])).message).toContain('inside a content control')
    expect((await refusal(src, [rep('block', 'x')])).message).toContain('inside a content control')
    const res = await editDocx(src, [rep('outside', 'inside')])
    expect(await readBack(res.buffer)).toContain('inside inline control')
  })

  it('writes hostile replacement text as literal text', async () => {
    const src = await build({ body: p(r('A &amp; B and C')) + p(r('marker')) })
    const evil = '</w:t><w:t>x]]> &amp; <b>&lt;'
    const res = await editDocx(src, [rep('&', '&amp;'), rep('marker', evil)])
    const xml = await part(res.buffer, 'word/document.xml')
    expect(xml).toContain('&lt;/w:t&gt;&lt;w:t&gt;x]]&gt; &amp;amp; &lt;b&gt;&amp;lt;')
    expect(xml).not.toContain('<w:t>x]]>')
    await expectWellFormed(res.buffer)
    const text = await readBack(res.buffer)
    expect(text).toContain('A &amp; B and C')
    expect(text).toContain(evil)
  })

  it('finds text in table cells and in a text box, leaving the Fallback copy of the box alone', async () => {
    const table = `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid><w:tr><w:tc>${p(r('cell Box value'))}</w:tc></w:tr></w:tbl>`
    const box =
      p(
        '<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><w:txbxContent>' +
          p(r('Box inside')) +
          '</w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent>' +
          p(r('Box inside')) +
          '</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r>'
      ) + p(r('trailing'))
    const src = await build({ body: table + p() + box })
    const res = await editDocx(src, [rep('Box', 'Crate')])
    expect(res.summary).toEqual(['Replaced 2 matches.'])
    const xml = await part(res.buffer, 'word/document.xml')
    expect(xml).toContain('cell Crate value')
    expect(xml).toContain('Crate inside')
    expect(xml).toContain('<mc:Fallback><w:pict><w:txbxContent><w:p><w:r><w:t xml:space="preserve">Box inside</w:t>')
  })

  it('finds the main part through _rels/.rels, whatever its name or target style', async () => {
    for (const absoluteTarget of [false, true]) {
      const src = await build({ body: p(r('real text')), main: 'word/main-body.xml', absoluteTarget, decoy: true })
      const res = await editDocx(src, [rep('real', 'edited')])
      await expectOnlyChanged(src, res.buffer, ['word/main-body.xml'])
      expect(await readBack(res.buffer)).toBe('edited text')
      expect(await part(res.buffer, 'word/document.xml')).toContain('decoy text')
    }
  })

  it('applies operations in order on one copy and is all or nothing', async () => {
    const src = await build({ body: p(r('Hello world')) })
    const copy = Buffer.from(src)
    const res = await editDocx(src, [rep('Hello', 'Howdy'), rep('Howdy world', 'Done')])
    expect(await readBack(res.buffer)).toBe('Done')
    const e = await refusal(src, [rep('Hello', 'Howdy'), rep('nothing like this', 'x')])
    expect(e.message).toMatch(/^operation 2 \(replace_text\): /)
    expect(src.equals(copy)).toBe(true)
  })

  it('checks its inputs', async () => {
    const src = await build({ body: p(r('text')) })
    expect((await refusal(src, [rep('', 'x')])).message).toContain('1 to 32768 characters')
    expect((await refusal(src, [rep('a'.repeat(EDIT_DOCUMENT_TEXT_MAX_CHARS + 1), 'x')])).message).toContain('1 to 32768 characters')
    expect((await refusal(src, [rep('te\u0001xt', 'x')])).message).toContain('control characters')
    expect((await refusal(src, [rep('te\nxt', 'x')])).message).toContain('control characters')
    expect((await refusal(src, [rep('text', 'a\u0000b')])).message).toContain('control characters')
    expect((await refusal(src, [rep('text', 'a'.repeat(EDIT_DOCUMENT_TEXT_MAX_CHARS + 1))])).message).toContain('at most 32768')
    expect((await refusal(src, [rep('text', 'x', 0)])).message).toContain('expectCount')
    expect((await refusal(src, [{ op: 'replace_text', find: 'text', replace: 'x', slide: 1 }])).message).toContain('slide')
    expect((await refusal(src, [])).message).toContain('no operations')
    expect((await refusal(src, [{ op: 'set_notes', slide: 1, notes: 'x' } as unknown as DocxEditOperation])).message).toContain('does not apply to Word documents')
  })

  it('works on documents whose Word namespace is the default one', async () => {
    const zip = await JSZip.loadAsync(await build({ body: '' }))
    zip.file('word/document.xml', `${HEAD}<document xmlns="${W}"><body><p><r><t>plain default namespace</t></r></p></body></document>`)
    const src = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    const res = await editDocx(src, [rep('default', 'unprefixed')])
    expect(await part(res.buffer, 'word/document.xml')).toContain('<t xml:space="preserve">plain unprefixed namespace</t>')
    expect((await refusal(src, [app('x')])).message).toContain('without a namespace prefix')
  })

  it('stays fast and exact on a large body', async () => {
    const paras = Array.from({ length: 9_000 }, (_, i) => p(r(`paragraph ${i} `, '<w:b/>'), r('has a token')))
    const src = await build({ body: paras.join('') })
    const t0 = Date.now()
    const res = await editDocx(src, [rep('token', 'word')])
    expect(res.summary).toEqual(['Replaced 9000 matches.'])
    expect(Date.now() - t0).toBeLessThan(15_000)
  })
})

// ---------- refusals about the package ----------

describe('package refusals', () => {
  it('refuses altChunk documents, strict or foreign main parts, DOCTYPE, other encodings and oversized parts', async () => {
    const alt = await build({ body: p(r('x')) + '<w:altChunk r:id="rId9"/>' })
    expect((await refusal(alt, [rep('x', 'y')])).message).toContain('altChunk')
    const altRel = await JSZip.loadAsync(await build({ body: p(r('x')) }))
    altRel.file('word/_rels/document.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="${R}/aFChunk" Target="afchunk.html"/></Relationships>`)
    expect((await refusal(await altRel.generateAsync({ type: 'nodebuffer' }), [rep('x', 'y')])).message).toContain('altChunk')

    const strict = await JSZip.loadAsync(await build({ body: p(r('x')) }))
    strict.file('word/document.xml', `${HEAD}<w:document xmlns:w="http://purl.oclc.org/ooxml/wordprocessingml/main"><w:body/></w:document>`)
    expect((await refusal(await strict.generateAsync({ type: 'nodebuffer' }), [rep('x', 'y')])).message).toContain('not laid out like a Word document')

    const dtd = await JSZip.loadAsync(await build({ body: p(r('x')) }))
    dtd.file('word/document.xml', `${HEAD}<!DOCTYPE d [<!ENTITY e "boom">]><w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>&e;</w:t></w:r></w:p></w:body></w:document>`)
    expect((await refusal(await dtd.generateAsync({ type: 'nodebuffer' }), [rep('x', 'y')])).message).toContain('DOCTYPE')

    const utf16 = await JSZip.loadAsync(await build({ body: p(r('x')) }))
    utf16.file('word/document.xml', Buffer.from(`\ufeff${HEAD}<w:document xmlns:w="${W}"><w:body/></w:document>`, 'utf16le'))
    await refusal(await utf16.generateAsync({ type: 'nodebuffer' }), [rep('x', 'y')])

    const badBytes = await JSZip.loadAsync(await build({ body: p(r('x')) }))
    badBytes.file('word/document.xml', Buffer.from([0x3c, 0xc3, 0x28, 0x3e]))
    expect((await refusal(await badBytes.generateAsync({ type: 'nodebuffer' }), [rep('x', 'y')])).message).toContain('not UTF-8')

    const big = await build({ body: p(r('x'.repeat(DOCX_PREVIEW_MAX_XML_BYTES + 100))) })
    expect((await refusal(big, [rep('x', 'y')])).message).toContain('too large')
  })

  it('refuses signed packages and documents with track changes on, and allows tracking switched off', async () => {
    const withExtra = async (fn: (z: JSZip) => void): Promise<Buffer> => {
      const z = await JSZip.loadAsync(await build({ body: p(r('x')) }))
      fn(z)
      return z.generateAsync({ type: 'nodebuffer' })
    }
    const SIGNED = 'This document is digitally signed; editing it would break the signature. Ask the user to remove the signature or edit it in Word.'
    const signedPart = await withExtra((z) => z.file('_xmlsignatures/sig1.xml', '<Signature/>'))
    expect((await refusal(signedPart, [rep('x', 'y')])).message).toBe(SIGNED)
    const signedRel = await withExtra((z) =>
      z.file('_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin" Target="_xmlsignatures/origin.sigs"/></Relationships>`)
    )
    expect((await refusal(signedRel, [rep('x', 'y')])).message).toBe(SIGNED)

    const settings = (inner: string): ((z: JSZip) => void) => (z) => {
      z.file('word/settings.xml', `${HEAD}<w:settings xmlns:w="${W}">${inner}</w:settings>`)
      z.file(
        'word/_rels/document.xml.rels',
        `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId7" Type="${R}/settings" Target="settings.xml"/></Relationships>`
      )
    }
    const TRACK = "Track changes is on in this document, and OrgAI's edits would not be tracked. Ask the user to accept the changes and turn tracking off, or to edit it in Word."
    for (const inner of ['<w:trackRevisions/>', '<w:trackRevisions w:val="true"/>', '<w:trackRevisions w:val="1"/>']) {
      expect((await refusal(await withExtra(settings(inner)), [rep('x', 'y')])).message).toBe(TRACK)
    }
    for (const inner of ['<w:trackRevisions w:val="false"/>', '<w:trackRevisions w:val="0"/>', '<w:trackRevisions w:val="off"/>', '<w:zoom w:percent="100"/>']) {
      const out = await editDocx(await withExtra(settings(inner)), [rep('x', 'y')])
      expect(await readBack(out.buffer)).toContain('y')
    }
  })

  it('refuses a result the preview would no longer read', async () => {
    const src = await build({ body: p(r('x'.repeat(DOCX_PREVIEW_MAX_XML_BYTES - 1000))) + p(r('y')) })
    const e = await refusal(src, [rep('y', 'z'.repeat(5000))])
    expect(e.message).toContain('too large')
  })
})

// ---------- append_markdown ----------

describe('append_markdown', () => {
  const MD =
    '## Added section\n\nSome **bold**, *italic*, `code` and ~~strike~~ text with a [link](https://example.com/a?b=1&c=2).\n\n' +
    '- first\n- second\n  - nested\n\n1. one\n2. two\n\n| Name | Qty |\n|:--|--:|\n| bolt | 3 |\n\n```\nlet x = 1\n\tindented\n```\n\n---\n\nEnd.'

  it('appends every block kind before the final sectPr and keeps untouched parts byte-identical', async () => {
    const src = await markdownToDocx('# Doc\n\nFirst paragraph.\n\n- a\n- b\n')
    const res = await editDocx(src, [app(MD)])
    await expectOnlyChanged(src, res.buffer, ['word/document.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels'])
    await expectWellFormed(res.buffer)
    const xml = await part(res.buffer, 'word/document.xml')
    expect(xml.indexOf('Added section')).toBeLessThan(xml.lastIndexOf('<w:sectPr'))
    expect(xml.endsWith('</w:sectPr></w:body></w:document>')).toBe(true)
    expect(xml.indexOf('First paragraph.')).toBeLessThan(xml.indexOf('Added section'))
    const text = await readBack(res.buffer)
    expect(text).toContain('First paragraph.')
    expect(text).toContain('## Added section')
    const json = await previewJson(res.buffer)
    expect(json).toContain('{"text":"bold","bold":true}')
    expect(json).toContain('{"text":"italic","italic":true}')
    expect(json).toContain('"strike":true')
    expect(text).toContain('first')
    expect(text).toContain('| bolt | 3 |')
    expect(text).toContain('let x = 1')
    expect(text).toContain('End.')
    const pv = await previewDocxBuffer(res.buffer)
    expect(pv.kind).toBe('document')
    const flat = JSON.stringify(pv)
    expect(flat).toContain('"href":"https://example.com/a?b=1&c=2"')
    expect(res.summary).toHaveLength(1)
    expect(res.summary[0]).toMatch(/^Added \d+ blocks at the end of the document\.$/)
    expect(await viaReadDocument(res.buffer)).toContain('Added section')
  })

  it('writes the link as an external relationship with an escaped target and reuses ids', async () => {
    const src = await build({ body: p(r('start')), styles: STYLES_H1 })
    const res = await editDocx(src, [app('[a](https://e.com/?a="1"&b=<x>) and [a](https://e.com/?a="1"&b=<x>) and [m](mailto:me@example.com)')])
    const relsXml = await part(res.buffer, 'word/_rels/document.xml.rels')
    const rels = parseXml(relsXml).children
    const links = rels.filter((c) => c.attrs.Type?.endsWith('/hyperlink') && c.attrs.TargetMode === 'External')
    expect(links.map((l) => l.attrs.Target)).toEqual(['https://old.example/', 'https://e.com/?a="1"&b=<x>', 'mailto:me@example.com'])
    expect(new Set(rels.map((c) => c.attrs.Id)).size).toBe(rels.length)
    expect(relsXml).toContain('&quot;1&quot;&amp;b=&lt;x&gt;')
    const xml = await part(res.buffer, 'word/document.xml')
    expect((xml.match(/<w:hyperlink /g) ?? []).length).toBe(3)
    expect(xml).not.toContain('orgai_r')
  })

  it('declares a relationship prefix locally when the root has none, and only writes safe URLs as links', async () => {
    const src = await build({ body: p(r('start')) })
    const zip = await JSZip.loadAsync(src)
    const doc = await zip.file('word/document.xml')!.async('string')
    zip.file('word/document.xml', doc.replace(` xmlns:r="${R}"`, ''))
    const noR = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    const res = await editDocx(noR, [app('[ok](https://e.com/x) [bad](javascript:alert(1)) [file](file:///c:/secret) [ftp](ftp://x/y) plain')])
    const xml = await part(res.buffer, 'word/document.xml')
    expect(xml).toContain(`<w:hyperlink orgai_r:id="rId10" w:history="1" xmlns:orgai_r="${R}">`)
    expect((xml.match(/<w:hyperlink /g) ?? []).length).toBe(1)
    const rels = await part(res.buffer, 'word/_rels/document.xml.rels')
    expect(rels).not.toContain('javascript')
    expect(rels).not.toContain('file:')
    expect(rels).not.toContain('ftp:')
    const text = await readBack(res.buffer)
    expect(text).toContain('bad')
    expect(text).toContain('plain')
    await expectWellFormed(res.buffer)
  })

  it('creates the styles, numbering and relationship parts a bare document lacks', async () => {
    const src = await build({ body: p(r('start')), styles: null, numbering: null, withDocRels: false, withRelsDefault: false })
    const res = await editDocx(src, [app('# Title\n\n- one\n- two\n\n1. first\n\n[x](https://e.com)')])
    await expectWellFormed(res.buffer)
    const before = await entries(src)
    const after = await entries(res.buffer)
    const added = [...after.bytes.keys()].filter((n) => !before.bytes.has(n))
    expect(added.sort()).toEqual(['word/_rels/document.xml.rels', 'word/numbering.xml', 'word/styles.xml'])
    expect(after.order.slice(0, before.order.length)).toEqual(before.order)
    const ct = await part(res.buffer, '[Content_Types].xml')
    expect(ct).toContain(`<Override PartName="/word/numbering.xml" ContentType="${NUMBERING_CT}"/>`)
    expect(ct).toContain(`<Override PartName="/word/styles.xml" ContentType="${STYLES_CT}"/>`)
    expect(ct).toContain('Extension="rels"')
    const rels = await part(res.buffer, 'word/_rels/document.xml.rels')
    expect(rels).toContain(`Type="${R}/numbering" Target="numbering.xml"`)
    expect(rels).toContain(`Type="${R}/styles" Target="styles.xml"`)
    const styles = await part(res.buffer, 'word/styles.xml')
    expect(styles).toContain('w:styleId="Heading1"')
    expect(styles).not.toContain('w:basedOn')
    expect(res.notes.join('\n')).toContain('Added the style "heading 1"')
    expect(res.notes.join('\n')).toContain('Added a numbering definition')
    const text = await readBack(res.buffer)
    expect(text).toContain('# Title')
    expect(text).toContain('- one')
    expect(text).toContain('1. first')
  })

  it('does not add the rels default or overrides again when they exist, and adds heading styles to an existing styles part', async () => {
    const src = await build({ body: p(r('start')), styles: STYLES_PLAIN })
    const res = await editDocx(src, [app('# One\n\n## Two\n\n### Three')])
    const styles = await part(res.buffer, 'word/styles.xml')
    for (const n of [1, 2, 3]) expect(styles).toContain(`w:styleId="Heading${n}"`)
    expect(styles).toContain('<w:basedOn w:val="Normal"/>')
    expect(styles.startsWith(STYLES_PLAIN.slice(0, STYLES_PLAIN.indexOf('</w:styles>')))).toBe(true)
    await expectOnlyChanged(src, res.buffer, ['word/document.xml', 'word/styles.xml'])
    const ct = await part(res.buffer, '[Content_Types].xml')
    expect(ct).toBe(await part(src, '[Content_Types].xml'))
    const text = await readBack(res.buffer)
    expect(text).toContain('# One')
    expect(text).toContain('## Two')
    expect(text).toContain('### Three')
  })

  it('reuses a heading style found by name under another id, and works around an id taken by another style', async () => {
    const styles =
      `${HEAD}<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:styleId="Titre1"><w:name w:val="Heading 1"/></w:style>` +
      `<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="Something else"/></w:style></w:styles>`
    const src = await build({ body: p(r('start')), styles })
    const res = await editDocx(src, [app('# A\n\n## B')])
    const xml = await part(res.buffer, 'word/document.xml')
    expect(xml).toContain('<w:pStyle w:val="Titre1"/>')
    expect(xml).toContain('<w:pStyle w:val="OrgAIHeading2"/>')
    const out = await part(res.buffer, 'word/styles.xml')
    expect(out.match(/w:styleId="Titre1"/g)).toHaveLength(1)
    expect(out).toContain('w:styleId="OrgAIHeading2"')
    expect(out).toContain('w:name w:val="heading 2"')
  })

  it('adds numbering definitions in schema order, with fresh ids, to an existing numbering part', async () => {
    const numbering =
      `${HEAD}<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="4"><w:multiLevelType w:val="hybridMultilevel"/></w:abstractNum>` +
      `<w:num w:numId="7"><w:abstractNumId w:val="4"/></w:num></w:numbering>`
    const src = await build({ body: p(r('start')), numbering })
    const res = await editDocx(src, [app('- a\n- b\n\n1. x\n\n1. y\n  1. z'), app('- later')])
    const xml = await part(res.buffer, 'word/numbering.xml')
    const root = parseXml(xml)
    const names = root.children.map((c) => c.name)
    expect(names.lastIndexOf('abstractNum')).toBeLessThan(names.indexOf('num'))
    const abs = root.children.filter((c) => c.name === 'abstractNum').map((c) => c.attrs['w:abstractNumId'])
    expect(abs).toEqual(['4', '5', '6'])
    const nums = root.children.filter((c) => c.name === 'num').map((c) => c.attrs['w:numId'])
    expect(new Set(nums).size).toBe(nums.length)
    expect(nums[0]).toBe('7')
    expect(Math.min(...nums.slice(1).map(Number))).toBeGreaterThan(7)
    // each numbered list restarts at 1
    expect(xml.match(/startOverride/g)?.length).toBeGreaterThanOrEqual(3)
    const doc = await part(res.buffer, 'word/document.xml')
    // the second append reuses the bullet numId of the first
    const bulletIds = [...doc.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1])
    expect(bulletIds.filter((id) => id === bulletIds[0]).length).toBeGreaterThanOrEqual(3)
    await expectWellFormed(res.buffer)
  })

  it('puts a paragraph before a new table that would touch the last table', async () => {
    const table = `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid><w:tr><w:tc>${p(r('old'))}</w:tc></w:tr></w:tbl>`
    const src = await build({ body: table })
    const res = await editDocx(src, [app('| a | b |\n|---|---|\n| 1 | 2 |')])
    const xml = await part(res.buffer, 'word/document.xml')
    expect(xml).toContain('</w:tbl><w:p/><w:tbl>')
    // a table is followed by a paragraph so Word does not merge it with what comes next
    expect(xml).toMatch(/<\/w:tbl><w:p><\/w:p><w:sectPr>/)
    expect(await readBack(res.buffer)).toContain('| 1 | 2 |')
  })

  it('writes hostile Markdown as literal text', async () => {
    const evil = 'a ]]> & </w:t><w:t>x</w:t></w:r></w:p><w:p> end'
    const md = `# ${evil}\n\n${evil}\n\n| ${evil} | b |\n|---|---|\n| c | ${evil} |\n\n\`\`\`\n${evil}\n\`\`\`\n\n- ${evil}`
    const src = await build({ body: p(r('start')) })
    const res = await editDocx(src, [app(md)])
    await expectWellFormed(res.buffer)
    const xml = await part(res.buffer, 'word/document.xml')
    expect(xml).not.toContain('</w:t><w:t>x</w:t></w:r></w:p><w:p>')
    expect((xml.match(/&lt;\/w:t&gt;&lt;w:t&gt;x/g) ?? []).length).toBeGreaterThanOrEqual(6)
    const text = await readBack(res.buffer)
    expect(text.split(evil).length - 1).toBeGreaterThanOrEqual(6)
  })

  it('refuses empty, oversized and malformed input without changing anything', async () => {
    const src = await build({ body: p(r('start')) })
    expect((await refusal(src, [app('   \n\n ')])).message).toContain('no content to add')
    expect((await refusal(src, [app('x'.repeat(EDIT_DOCUMENT_MARKDOWN_MAX_BYTES + 1))])).message).toContain('larger than 256 KB')
    expect((await refusal(src, [{ op: 'append_markdown', markdown: 5 } as unknown as DocxEditOperation])).message).toContain('must be text')
    const e = await refusal(src, [app('fine'), rep('absent', 'x')])
    expect(e.message).toMatch(/^operation 2/)
  })

  it('adds a page break as a break paragraph and keeps long Markdown within the preview cap', async () => {
    const src = await build({ body: p(r('start')) })
    const res = await editDocx(src, [app('before\n\n\\pagebreak\n\nafter')])
    expect(await part(res.buffer, 'word/document.xml')).toContain('<w:br w:type="page"/>')
    const many = await editDocx(src, [app(Array.from({ length: 2000 }, (_, i) => `Paragraph ${i} with **bold** words.`).join('\n\n'))])
    expect((await readBack(many.buffer)).split('Paragraph ').length - 1).toBe(2000)
  })
})

// ---------- insert_markdown_after_heading ----------

describe('insert_markdown_after_heading', () => {
  const doc = (): Promise<Buffer> =>
    build({
      body: heading('Intro') + p(r('intro text')) + heading('Details') + p(r('first details')) + heading('Details') + p(r('second details')) + heading('End', 2) + p(r('the end')),
      styles: STYLES_H1
    })

  it('inserts right after the chosen heading and leaves everything else alone', async () => {
    const src = await doc()
    const res = await editDocx(src, [ins('Intro', 'Inserted text.\n\n- point')])
    // the list makes the numbering part (new, last), its override and its relationship
    await expectOnlyChanged(src, res.buffer, ['word/document.xml', 'word/_rels/document.xml.rels', '[Content_Types].xml'], ['word/numbering.xml'])
    const text = await readBack(res.buffer)
    expect(text.indexOf('# Intro')).toBeLessThan(text.indexOf('Inserted text.'))
    expect(text.indexOf('Inserted text.')).toBeLessThan(text.indexOf('intro text'))
    expect(res.summary[0]).toBe('Added 2 blocks after the heading "Intro".')
    await expectWellFormed(res.buffer)
  })

  it('without a list only document.xml changes', async () => {
    const src = await doc()
    const res = await editDocx(src, [ins('Intro', 'Inserted text.')])
    await expectOnlyChanged(src, res.buffer, ['word/document.xml'])
    const before = await part(src, 'word/document.xml')
    const after = await part(res.buffer, 'word/document.xml')
    const at = before.indexOf('intro text')
    expect(after.startsWith(before.slice(0, before.indexOf('</w:p>', before.indexOf('>Intro<')) + 6))).toBe(true)
    expect(at).toBeGreaterThan(0)
    expect(after.length).toBeGreaterThan(before.length)
  })

  it('needs an occurrence when several headings match, and refuses one past the count', async () => {
    const src = await doc()
    const e = await refusal(src, [ins('Details', 'x')])
    expect(e.message).toBe('operation 1 (insert_markdown_after_heading): 2 headings have that text; give occurrence (1 to 2) to choose one; nothing was changed.')
    const res = await editDocx(src, [ins('Details', 'Second only.', 2)])
    const text = await readBack(res.buffer)
    expect(text.indexOf('first details')).toBeLessThan(text.indexOf('Second only.'))
    expect(text.indexOf('Second only.')).toBeLessThan(text.indexOf('second details'))
    expect(res.summary[0]).toContain('(occurrence 2)')
    expect((await refusal(src, [ins('Details', 'x', 3)])).message).toContain('no occurrence 3')
    expect((await refusal(src, [ins('Details', 'x', 0)])).message).toContain('occurrence must be')
    const first = await editDocx(src, [ins('Intro', 'x', 1)])
    expect(first.summary[0]).not.toContain('occurrence')
  })

  it('names up to 20 headings as data when the heading is not found', async () => {
    const body = Array.from({ length: 25 }, (_, i) => heading(`Heading number ${i}`)).join('')
    const src = await build({ body })
    const e = await refusal(src, [ins('Nope', 'x')])
    expect(e.message).toContain('No heading has that text')
    expect(e.message).not.toContain('Heading number')
    expect(e.data).toHaveLength(20)
    expect(e.data[0]).toBe('Heading number 0')
    const none = await build({ body: p(r('only text')) })
    const e2 = await refusal(none, [ins('Nope', 'x')])
    expect(e2.message).toContain('no headings')
    expect(e2.data).toEqual([])
  })

  it('finds headings by outlineLvl, by a style named heading N through basedOn, in split runs and in tables, ignoring text boxes', async () => {
    const styles =
      `${HEAD}<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:styleId="Normal" w:default="1"><w:name w:val="Normal"/></w:style>` +
      `<w:style w:type="paragraph" w:styleId="Kopf"><w:name w:val="heading 2"/></w:style>` +
      `<w:style w:type="paragraph" w:styleId="Sub"><w:name w:val="My sub"/><w:basedOn w:val="Kopf"/></w:style>` +
      `<w:style w:type="paragraph" w:styleId="Body"><w:name w:val="Body"/></w:style></w:styles>`
    const body =
      p('<w:pPr><w:outlineLvl w:val="1"/></w:pPr>', r('By outline')) +
      p('<w:pPr><w:pStyle w:val="Sub"/></w:pPr>', r('Split '), r('across'), r(' runs')) +
      p('<w:pPr><w:pStyle w:val="Body"/><w:outlineLvl w:val="9"/></w:pPr>', r('Not a heading')) +
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid><w:tr><w:tc>${heading('In a table')}</w:tc></w:tr></w:tbl>` +
      p('<w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:drawing><w:txbxContent>', heading('Boxed'), '</w:txbxContent></w:drawing></w:r>')
    const src = await build({ body, styles })
    for (const h of ['By outline', '  Split across runs  ', 'In a table']) {
      const res = await editDocx(src, [ins(h, 'NEW')])
      expect(await part(res.buffer, 'word/document.xml')).toContain('NEW')
    }
    await refusal(src, [ins('Not a heading', 'NEW')])
    await refusal(src, [ins('Boxed', 'NEW')])
  })

  it('sees headings an earlier operation added, and keeps a table out of the previous block', async () => {
    const src = await build({ body: p(r('start')), styles: STYLES_H1 })
    const res = await editDocx(src, [app('# New part\n\ntext'), ins('New part', '| a | b |\n|---|---|\n| 1 | 2 |')])
    const text = await readBack(res.buffer)
    expect(text.indexOf('# New part')).toBeLessThan(text.indexOf('| 1 | 2 |'))
    expect(text.indexOf('| 1 | 2 |')).toBeLessThan(text.indexOf('text', text.indexOf('| 1 | 2 |')))
    await expectWellFormed(res.buffer)
  })
})
