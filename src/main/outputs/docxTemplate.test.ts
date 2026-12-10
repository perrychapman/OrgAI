import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { EDIT_DOCUMENT_MARKDOWN_MAX_BYTES } from '@shared/types'
import { BODY_WORD, HEAD, PNG, R, SECT, STYLES_MIN, W, allText, entries, para, part, readBack, run, viaReadDocument, wordDocx } from './docxTestKit'
import { docxFromTemplate } from './docxTemplate'
import { EditRefusal } from './editCommon'
import { editDocx } from './editDocx'
import { previewDocxBuffer } from './preview'
import { parseXml } from './xmlLite'

const MD = '# Report title\n\nFirst paragraph with a [link](https://new.example/x) and `code`.\n\n- point one\n- point two\n\n1. step one\n2. step two\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```\ncode line\n```\n'

async function refused(tpl: Buffer, md: string): Promise<EditRefusal> {
  try {
    await docxFromTemplate(tpl, md)
  } catch (e) {
    expect(e).toBeInstanceOf(EditRefusal)
    return e as EditRefusal
  }
  throw new Error('expected a refusal')
}

/** A template that also holds things only its body used, plus data the output must not carry. */
async function busyTemplate(): Promise<Buffer> {
  const body =
    BODY_WORD +
    `<w:p><w:r><w:drawing><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:blip r:embed="rId21"/></a:graphic></w:drawing></w:r></w:p>` +
    `<w:p><w:r><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId22"/></w:r></w:p>` +
    `<w:altChunk r:id="rId23"/>` +
    `<w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rId24"/><w:pgSz w:w="1000" w:h="2000"/></w:sectPr></w:pPr>${run('TPL-SECTION-BREAK')}</w:p>` +
    `<w:p><w:ins w:id="9" w:author="x"><w:r><w:t>TPL-INSERTED</w:t></w:r></w:ins><w:del w:id="10" w:author="x"><w:r><w:delText>TPL-DELETED</w:delText></w:r></w:del></w:p>`
  const R_ = (id: string, type: string, target: string, ext = ''): string => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${ext}/>`
  return wordDocx({
    body,
    extraRels:
      R_('rId21', 'image', 'media/image2.png') +
      R_('rId22', 'chart', 'charts/chart1.xml') +
      R_('rId23', 'aFChunk', 'afchunk.docx') +
      R_('rId24', 'header', 'header2.xml') +
      R_('rId25', 'glossaryDocument', 'glossary/document.xml') +
      R_('rId26', 'customXml', '../customXml/item1.xml') +
      `<Relationship Id="rId27" Type="http://schemas.microsoft.com/office/2011/relationships/commentsExtended" Target="commentsExtended.xml"/>` +
      `<Relationship Id="rId28" Type="http://schemas.microsoft.com/office/2011/relationships/people" Target="people.xml"/>`,
    extraTypes:
      `<Override PartName="/word/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>` +
      `<Override PartName="/word/header2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>` +
      `<Override PartName="/word/glossary/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.glossary+xml"/>` +
      `<Override PartName="/word/commentsExtended.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml"/>` +
      `<Override PartName="/word/people.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.people+xml"/>` +
      `<Override PartName="/customXml/item1.xml" ContentType="application/xml"/>`,
    settingsExtra: '<w:trackRevisions/><w:docVars><w:docVar w:name="secret" w:val="TPL-DOCVAR"/></w:docVars>',
    extra: {
      'word/media/image2.png': PNG,
      'word/media/orphan.png': PNG,
      'word/charts/chart1.xml': `${HEAD}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:v>TPL-CHART</c:v></c:chartSpace>`,
      'word/charts/_rels/chart1.xml.rels': `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/package" Target="../embeddings/sheet1.xlsx"/></Relationships>`,
      'word/embeddings/sheet1.xlsx': Buffer.from('PK-fake-embedded-workbook TPL-EMBED'),
      'word/afchunk.docx': Buffer.from('PK-fake TPL-ALTCHUNK'),
      'word/header2.xml': `${HEAD}<w:hdr xmlns:w="${W}"><w:p><w:r><w:t>TPL-HEADER-TWO</w:t></w:r></w:p></w:hdr>`,
      'word/glossary/document.xml': `${HEAD}<w:glossaryDocument xmlns:w="${W}"><w:docParts><w:t>TPL-GLOSSARY</w:t></w:docParts></w:glossaryDocument>`,
      'customXml/item1.xml': `${HEAD}<root>TPL-CUSTOMXML</root>`,
      'word/commentsExtended.xml': `${HEAD}<w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"/>`,
      'word/people.xml': `${HEAD}<w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:person w15:author="TPL-PERSON"/></w15:people>`,
      // the header keeps its own logo
      'word/_rels/header1.xml.rels': `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/image" Target="media/logo.png"/></Relationships>`,
      'word/media/logo.png': PNG
    }
  })
}

const SENTINELS = ['TPL-', 'CMT-TEXT', 'FN-TEXT', 'EN-TEXT', 'Quarterly report', 'old.example', 'TPL-PERSON', 'secret']

describe('docxFromTemplate', () => {
  it('replaces the body with the Markdown in the template styles and keeps the final section, header and footer', async () => {
    const tpl = await wordDocx()
    const before = Buffer.from(tpl)
    const res = await docxFromTemplate(tpl, MD)
    expect(tpl.equals(before)).toBe(true)
    const doc = await part(res.buffer, 'word/document.xml')
    expect(doc.endsWith(`${SECT}</w:body></w:document>`)).toBe(true)
    expect(doc).toContain('<w:pStyle w:val="Heading1"/>')
    expect(doc).toContain('<w:pStyle w:val="ListParagraph"/>')
    expect(doc).toContain('<w:tblStyle w:val="ReportTable"/>')
    expect(doc).toContain('<w:rStyle w:val="Hyperlink"/>')
    // body text copies what most of the template's own body text used
    expect(doc).toContain('<w:pPr><w:pStyle w:val="BodyText"/></w:pPr><w:r><w:t xml:space="preserve">First paragraph')
    const text = await readBack(res.buffer)
    expect(text).toContain('# Report title')
    expect(text).toContain('- point one')
    expect(text).toContain('| 1 | 2 |')
    expect(await viaReadDocument(res.buffer)).toContain('First paragraph')
    const all = await allText(res.buffer)
    for (const s of SENTINELS) expect(all, s).not.toContain(s)
    expect(all).toContain('HDR-TEXT')
    expect(all).toContain('FTR-TEXT')
    expect(all).toContain('new.example')
    for (const n of ['word/styles.xml', 'word/settings.xml', 'word/fontTable.xml', 'word/theme/theme1.xml', 'word/header1.xml', 'word/footer1.xml', 'docProps/core.xml']) {
      expect((await entries(res.buffer)).bytes.get(n)?.equals((await entries(tpl)).bytes.get(n) as Buffer), n).toBe(true)
    }
    for (const [n, data] of (await entries(res.buffer)).bytes) if (/\.(xml|rels)$/.test(n)) parseXml(data.toString('utf8'))
  })

  it('validates a relationship part with xmlLite before pruning it (a DOCTYPE or entity in one refuses, nothing is spliced)', async () => {
    const rels = (head: string): string =>
      `${HEAD}${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/hyperlink" Target="https://old.example/n" TargetMode="External"/></Relationships>`
    const ok = await docxFromTemplate(await wordDocx({ extra: { 'word/_rels/footnotes.xml.rels': rels('') } }), 'Plain text.')
    expect(ok.buffer.length).toBeGreaterThan(0)
    const bad = await refused(await wordDocx({ extra: { 'word/_rels/footnotes.xml.rels': rels('<!DOCTYPE r [<!ENTITY x "y">]>') } }), 'Plain text.')
    expect(bad.message).toMatch(/could not be read safely/)
    expect(bad.message).not.toContain('old.example')
  })

  it('says what was kept, which styles were used and what was removed', async () => {
    const res = await docxFromTemplate(await wordDocx(), MD)
    const notes = res.notes.join('\n')
    expect(notes).toContain("Kept the template's own styles (")
    expect(notes).toContain('page 8.27 x 11.69 inches')
    expect(notes).toContain('margins top 0.98, right 0.79, bottom 0.79, left 0.79 inches')
    expect(notes).toContain('1 header and 1 footer')
    expect(notes).toContain("Inserted text uses the document's own styles:")
    expect(notes).toContain('headings: "heading 1"')
    expect(notes).toContain('tables: "Report Table"')
    expect(notes).toContain('links: "Hyperlink"')
    expect(notes).toContain("Removed the template's own content:")
    expect(notes).toContain('Removed 1 footnote and 1 endnote (the separators were kept).')
    expect(notes).toContain("Removed the template's comments (1 comment part).")
    expect(notes).toContain('Document properties were not touched here')
  })

  it('resets footnotes and endnotes to their separators and drops the comments part with its override and relationship', async () => {
    const tpl = await wordDocx()
    const res = await docxFromTemplate(tpl, 'Plain text.')
    const e = await entries(res.buffer)
    const fn = parseXml(e.bytes.get('word/footnotes.xml')!.toString('utf8'))
    expect(fn.children.map((c) => c.attrs['w:type'])).toEqual(['separator', 'continuationSeparator'])
    const en = parseXml(e.bytes.get('word/endnotes.xml')!.toString('utf8'))
    expect(en.children.map((c) => c.attrs['w:type'])).toEqual(['separator', 'continuationSeparator'])
    expect(e.bytes.has('word/comments.xml')).toBe(false)
    expect(e.bytes.has('word/media/image1.png')).toBe(false)
    const ct = e.bytes.get('[Content_Types].xml')!.toString('utf8')
    expect(ct).not.toContain('comments.xml')
    expect(ct).toContain('/word/footnotes.xml')
    expect(ct).toContain('Extension="png"')
    const rels = e.bytes.get('word/_rels/document.xml.rels')!.toString('utf8')
    expect(rels).not.toMatch(/comments|image1|old\.example/)
    expect(rels).toContain('header1.xml')
    expect(rels).toContain('footnotes.xml')
    // nothing in the plain output needs a numbering or style change: those parts are the template's bytes
    await expect(previewDocxBuffer(res.buffer)).resolves.toMatchObject({ kind: 'document' })
  })

  it('drops everything only the old body used, keeps what headers use, and removes glossary, custom data, docVars and people', async () => {
    const tpl = await busyTemplate()
    const before = Buffer.from(tpl)
    const res = await docxFromTemplate(tpl, MD)
    expect(tpl.equals(before)).toBe(true)
    const e = await entries(res.buffer)
    for (const gone of [
      'word/media/image1.png',
      'word/media/image2.png',
      'word/media/orphan.png',
      'word/charts/chart1.xml',
      'word/charts/_rels/chart1.xml.rels',
      'word/embeddings/sheet1.xlsx',
      'word/afchunk.docx',
      'word/header2.xml',
      'word/glossary/document.xml',
      'customXml/item1.xml',
      'word/commentsExtended.xml',
      'word/people.xml',
      'word/comments.xml'
    ]) {
      expect(e.bytes.has(gone), gone).toBe(false)
    }
    for (const kept of ['word/media/logo.png', 'word/_rels/header1.xml.rels', 'word/header1.xml', 'word/footer1.xml', 'word/theme/theme1.xml', 'word/styles.xml']) expect(e.bytes.has(kept), kept).toBe(true)
    const all = await allText(res.buffer)
    for (const s of [...SENTINELS, 'TPL-DOCVAR', 'TPL-CHART', 'TPL-HEADER-TWO', 'TPL-GLOSSARY', 'TPL-CUSTOMXML']) expect(all, s).not.toContain(s)
    for (const [n, b] of e.bytes) expect(b.toString('latin1'), n).not.toMatch(/TPL-EMBED|TPL-ALTCHUNK/)
    const ct = e.bytes.get('[Content_Types].xml')!.toString('utf8')
    for (const s of ['chart1', 'header2', 'glossary', 'commentsExtended', 'people', 'item1']) expect(ct, s).not.toContain(s)
    const rels = e.bytes.get('word/_rels/document.xml.rels')!.toString('utf8')
    for (const s of ['image2', 'chart', 'afchunk', 'header2', 'glossary', 'customXml', 'people', 'old.example']) expect(rels, s).not.toContain(s)
    expect(rels).toContain('new.example')
    const settings = e.bytes.get('word/settings.xml')!.toString('utf8')
    expect(settings).not.toContain('docVars')
    expect(settings).toContain('trackRevisions')
    const notes = res.notes.join('\n')
    expect(notes).toContain('Removed the glossary document')
    expect(notes).toContain('Removed 1 custom XML data part.')
    expect(notes).toContain('Removed the document variables')
    expect(notes).toContain("only the template's content used")
    await expect(previewDocxBuffer(res.buffer)).resolves.toMatchObject({ kind: 'document' })
  })

  it('uses the final section of the template, not the inner section break', async () => {
    const res = await docxFromTemplate(await busyTemplate(), 'Text.')
    const doc = await part(res.buffer, 'word/document.xml')
    expect(doc.match(/<w:sectPr>/g)).toHaveLength(1)
    expect(doc).toContain('w:w="11906"')
    expect(doc).not.toContain('w:w="1000"')
    expect(doc).toContain('r:id="rId6"')
  })

  it('falls back to OrgAI formatting and adds styles when the template has none, and still keeps its page setup', async () => {
    const tpl = await wordDocx({ styles: STYLES_MIN, numbering: null, noAux: true, sect: '<w:sectPr><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/></w:sectPr>' })
    const res = await docxFromTemplate(tpl, MD)
    const doc = await part(res.buffer, 'word/document.xml')
    expect(doc).toContain('<w:tblBorders>')
    expect(doc).toContain('0563C1')
    expect(doc).toContain('w:orient="landscape"')
    const notes = res.notes.join('\n')
    expect(notes).toContain('Added the style "heading 1"')
    expect(notes).toContain('no matching style for')
    expect(notes).toContain('(landscape)')
    expect(await readBack(res.buffer)).toContain('# Report title')
  })

  it('works on an empty body, a body without a section, and the result can be edited again', async () => {
    const empty = await wordDocx({ body: '', sect: '' })
    const zip = await JSZip.loadAsync(empty)
    const d = await zip.file('word/document.xml')!.async('string')
    zip.file('word/document.xml', d.replace('<w:body></w:body>', '<w:body/>'))
    const res = await docxFromTemplate(await zip.generateAsync({ type: 'nodebuffer' }), 'Hello **world**')
    expect(res.notes.join('\n')).toContain('no final section settings')
    expect(await readBack(res.buffer)).toContain('Hello')
    const edited = await editDocx(res.buffer, [{ op: 'replace_text', find: 'Hello', replace: 'Bye' }])
    expect(await readBack(edited.buffer)).toContain('Bye')
    const again = await docxFromTemplate(res.buffer, 'Second generation')
    expect(await readBack(again.buffer)).toContain('Second generation')
    expect(await readBack(again.buffer)).not.toContain('Hello')
  })

  it('refuses Markdown it cannot render, a signed or foreign file and a namespace without a prefix, in its own words', async () => {
    const tpl = await wordDocx()
    expect((await refused(tpl, '   \n ')).message).toBe('The Markdown has no content to put in the document; no file was made.')
    expect((await refused(tpl, 'x'.repeat(EDIT_DOCUMENT_MARKDOWN_MAX_BYTES + 1))).message).toBe('The Markdown is larger than 256 KB; no file was made.')
    expect((await refused(tpl, 5 as unknown as string)).message).toBe('The Markdown must be text; no file was made.')
    expect((await refused(Buffer.from('not a zip'), 'x')).message).toContain('could not be opened as a Word package; no file was made.')
    const signed = await wordDocx({ extra: { '_xmlsignatures/sig1.xml': '<x/>' } })
    expect((await refused(signed, 'x')).message).toContain('digitally signed')
    const zip = await JSZip.loadAsync(tpl)
    const doc = await zip.file('word/document.xml')!.async('string')
    zip.file('word/document.xml', doc.replace('xmlns:w=', 'xmlns=').replace(/<(\/?)w:/g, '<$1').replace(/ w:/g, ' '))
    expect((await refused(await zip.generateAsync({ type: 'nodebuffer' }), 'x')).message).toBe(
      'This template writes its Word elements without a namespace prefix, which OrgAI does not extend; no file was made.'
    )
    const wrong = await JSZip.loadAsync(tpl)
    wrong.file('word/document.xml', `${HEAD}<w:document xmlns:w="${W}"><w:body>${para(null, run('x'))}</w:body></w:document>`.replace('<w:body>', '<w:other>').replace('</w:body>', '</w:other>'))
    expect((await refused(await wrong.generateAsync({ type: 'nodebuffer' }), 'x')).message).toContain('not laid out like a Word template')
  })

  it('does not copy hostile Markdown into markup', async () => {
    const evil = 'a ]]> & </w:t><w:t>x</w:t></w:r></w:p><w:p> end'
    const res = await docxFromTemplate(await wordDocx(), `# ${evil}\n\n${evil}\n\n| ${evil} | b |\n|---|---|\n| c | d |`)
    for (const [n, b] of (await entries(res.buffer)).bytes) if (/\.(xml|rels)$/.test(n)) parseXml(b.toString('utf8'))
    expect(await readBack(res.buffer)).toContain(evil)
  })
})
