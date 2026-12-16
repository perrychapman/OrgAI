/**
 * Test fixture for editDocx.test.ts and docxTemplate.test.ts (not used by the app): a .docx laid out the way Word writes
 * one, built with jszip. It has a styles part with Normal, Body Text, Heading 1-3 (custom fonts and colours), Title,
 * List Paragraph, a Hyperlink character style and a table style; numbering with a bullet, a decimal and a heading
 * numbering definition and nums in use; a header and a footer with text; footnotes and endnotes with separators; a
 * comments part; a picture; a table in the table style; settings, theme, fontTable and a final section with page size,
 * margins and header / footer references.
 */
import JSZip from 'jszip'
import { expect } from 'vitest'
import { EditRefusal, type DocxEditOperation } from './editCommon'
import { editDocx } from './editDocx'
import { previewDocxBuffer } from './preview'
import { documentText } from './readDocument'
import { blocksToMarkdown } from './readText'
import { DOCUMENT_HEAD_BYTES, documentReadPlan } from './sniff'

export const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
export const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml'
const NS = `xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`

export const run = (text: string, rPr = ''): string => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`
export const para = (style: string | null, ...inner: string[]): string => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${inner.join('')}</w:p>`

const styleDef = (type: string, id: string, name: string, extra = '', def = false): string =>
  `<w:style w:type="${type}"${def ? ' w:default="1"' : ''} w:styleId="${id}"><w:name w:val="${name}"/>${extra}</w:style>`

export const STYLES_WORD =
  `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>` +
  styleDef('paragraph', 'Normal', 'Normal', '<w:qFormat/>', true) +
  styleDef('character', 'DefaultParagraphFont', 'Default Paragraph Font', '<w:uiPriority w:val="1"/>', true) +
  styleDef('table', 'TableNormal', 'Normal Table', '', true) +
  styleDef('paragraph', 'BodyText', 'Body Text', '<w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="160"/></w:pPr>') +
  styleDef('paragraph', 'Heading1', 'heading 1', '<w:basedOn w:val="Normal"/><w:next w:val="BodyText"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:color w:val="1F3864"/><w:sz w:val="36"/></w:rPr>') +
  styleDef('paragraph', 'Heading2', 'heading 2', '<w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:color w:val="2F5496"/><w:sz w:val="28"/></w:rPr>') +
  styleDef('paragraph', 'Heading3', 'heading 3', '<w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:color w:val="2F5496"/></w:rPr>') +
  styleDef('paragraph', 'Title', 'Title', '<w:basedOn w:val="Normal"/><w:qFormat/><w:rPr><w:sz w:val="56"/></w:rPr>') +
  styleDef('paragraph', 'Caption', 'caption', '<w:basedOn w:val="Normal"/><w:qFormat/><w:rPr><w:i/></w:rPr>') +
  styleDef('paragraph', 'ListParagraph', 'List Paragraph', '<w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="720"/><w:contextualSpacing/></w:pPr>') +
  styleDef('paragraph', 'Quote', 'Quote', '<w:basedOn w:val="Normal"/><w:qFormat/><w:rPr><w:i/></w:rPr>') +
  styleDef('character', 'Hyperlink', 'Hyperlink', '<w:rPr><w:color w:val="C00000"/><w:u w:val="single"/></w:rPr>') +
  styleDef('character', 'FootnoteReference', 'footnote reference', '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>') +
  styleDef('table', 'ReportTable', 'Report Table', '<w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="8" w:color="1F3864"/></w:tblBorders></w:tblPr>') +
  styleDef('table', 'TableGrid', 'Table Grid', '<w:basedOn w:val="TableNormal"/>') +
  `</w:styles>`

/** A styles part with only Normal (and Heading 1): the fallbacks. */
export const STYLES_MIN = `${HEAD}<w:styles ${NS}>${styleDef('paragraph', 'Normal', 'Normal', '', true)}</w:styles>`

const lvl = (i: number, fmt: string, text: string, extra = ''): string =>
  `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/>${extra}<w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (i + 1)}" w:hanging="360"/></w:pPr></w:lvl>`

export const NUMBERING_WORD =
  `${HEAD}<w:numbering ${NS}>` +
  `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, 'bullet', '▪')}${lvl(1, 'bullet', 'o')}</w:abstractNum>` +
  `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, 'decimal', '%1)')}${lvl(1, 'lowerLetter', '%2)')}</w:abstractNum>` +
  `<w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="multilevel"/>${lvl(0, 'decimal', '%1.', '<w:pStyle w:val="Heading1"/>')}</w:abstractNum>` +
  `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num>` +
  `</w:numbering>`

const listItem = (numId: number, text: string): string =>
  `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr></w:pPr>${run(text)}</w:p>`

export const SECT =
  `<w:sectPr><w:headerReference w:type="default" r:id="rId6"/><w:footerReference w:type="default" r:id="rId7"/>` +
  `<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`

export const BODY_WORD =
  para('Title', run('TPL-TITLE Quarterly report')) +
  para('Heading1', run('Introduction')) +
  para('BodyText', run('TPL-BODY first body paragraph with a note'), `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="2"/></w:r>`) +
  para('BodyText', run('Second body paragraph, see '), `<w:hyperlink r:id="rId12" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr><w:t>the site</w:t></w:r></w:hyperlink>`) +
  listItem(1, 'TPL-BULLET one') +
  listItem(1, 'TPL-BULLET two') +
  listItem(2, 'TPL-NUMBER one') +
  `<w:p><w:commentRangeStart w:id="0"/>${run('TPL-COMMENTED text')}<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>` +
  `<w:tbl><w:tblPr><w:tblStyle w:val="ReportTable"/><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid><w:tr><w:tc>${para('BodyText', run('TPL-CELL'))}</w:tc></w:tr></w:tbl>` +
  para('Heading2', run('Details')) +
  para('BodyText', run('Closing paragraph.')) +
  `<w:p><w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId11"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`

export interface WordFixture {
  styles?: string | null
  numbering?: string | null
  body?: string
  sect?: string
  /** Extra entries (name -> text or bytes) added to the package. */
  extra?: Record<string, string | Buffer>
  /** Extra relationships of the main part (full `<Relationship .../>` text). */
  extraRels?: string
  /** Extra content-type overrides (full `<Override .../>` text). */
  extraTypes?: string
  /** Leave out the footnotes, endnotes, comments, header and footer parts. */
  noAux?: boolean
  settingsExtra?: string
}

export const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082', 'hex')

export async function wordDocx(f: WordFixture = {}): Promise<Buffer> {
  const styles = f.styles === undefined ? STYLES_WORD : f.styles
  const numbering = f.numbering === undefined ? NUMBERING_WORD : f.numbering
  const aux = !f.noAux
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>` +
      `<Override PartName="/word/document.xml" ContentType="${CT}.document.main+xml"/>` +
      (styles !== null ? `<Override PartName="/word/styles.xml" ContentType="${CT}.styles+xml"/>` : '') +
      (numbering !== null ? `<Override PartName="/word/numbering.xml" ContentType="${CT}.numbering+xml"/>` : '') +
      `<Override PartName="/word/settings.xml" ContentType="${CT}.settings+xml"/><Override PartName="/word/fontTable.xml" ContentType="${CT}.fontTable+xml"/><Override PartName="/word/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>` +
      (aux
        ? `<Override PartName="/word/header1.xml" ContentType="${CT}.header+xml"/><Override PartName="/word/footer1.xml" ContentType="${CT}.footer+xml"/><Override PartName="/word/footnotes.xml" ContentType="${CT}.footnotes+xml"/><Override PartName="/word/endnotes.xml" ContentType="${CT}.endnotes+xml"/><Override PartName="/word/comments.xml" ContentType="${CT}.comments+xml"/>`
        : '') +
      `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${f.extraTypes ?? ''}</Types>`
  )
  zip.file(
    '_rels/.rels',
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`
  )
  zip.file(
    'word/_rels/document.xml.rels',
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      (styles !== null ? `<Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/>` : '') +
      (numbering !== null ? `<Relationship Id="rId2" Type="${R}/numbering" Target="numbering.xml"/>` : '') +
      `<Relationship Id="rId3" Type="${R}/settings" Target="settings.xml"/><Relationship Id="rId4" Type="${R}/fontTable" Target="fontTable.xml"/><Relationship Id="rId5" Type="${R}/theme" Target="theme/theme1.xml"/>` +
      (aux
        ? `<Relationship Id="rId6" Type="${R}/header" Target="header1.xml"/><Relationship Id="rId7" Type="${R}/footer" Target="footer1.xml"/><Relationship Id="rId8" Type="${R}/footnotes" Target="footnotes.xml"/><Relationship Id="rId9" Type="${R}/endnotes" Target="endnotes.xml"/><Relationship Id="rId10" Type="${R}/comments" Target="comments.xml"/>`
        : '') +
      `<Relationship Id="rId11" Type="${R}/image" Target="media/image1.png"/><Relationship Id="rId12" Type="${R}/hyperlink" Target="https://old.example/page" TargetMode="External"/>${f.extraRels ?? ''}</Relationships>`
  )
  zip.file('word/document.xml', `${HEAD}<w:document ${NS}><w:body>${f.body ?? BODY_WORD}${f.sect ?? SECT}</w:body></w:document>`)
  if (styles !== null) zip.file('word/styles.xml', styles)
  if (numbering !== null) zip.file('word/numbering.xml', numbering)
  zip.file('word/settings.xml', `${HEAD}<w:settings ${NS}><w:zoom w:percent="100"/>${f.settingsExtra ?? ''}<w:defaultTabStop w:val="720"/></w:settings>`)
  zip.file('word/fontTable.xml', `${HEAD}<w:fonts ${NS}><w:font w:name="Georgia"/><w:font w:name="Calibri"/></w:fonts>`)
  zip.file('word/theme/theme1.xml', `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements/></a:theme>`)
  if (aux) {
    zip.file('word/header1.xml', `${HEAD}<w:hdr ${NS}>${para(null, run('HDR-TEXT Acme Corp confidential'))}</w:hdr>`)
    zip.file('word/footer1.xml', `${HEAD}<w:ftr ${NS}>${para(null, run('FTR-TEXT page '), '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>')}</w:ftr>`)
    zip.file(
      'word/footnotes.xml',
      `${HEAD}<w:footnotes ${NS}><w:footnote w:type="separator" w:id="0"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="1"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>` +
        `<w:footnote w:id="2">${para(null, '<w:r><w:footnoteRef/></w:r>', run(' FN-TEXT the footnote words'))}</w:footnote></w:footnotes>`
    )
    zip.file(
      'word/endnotes.xml',
      `${HEAD}<w:endnotes ${NS}><w:endnote w:type="separator" w:id="0"><w:p><w:r><w:separator/></w:r></w:p></w:endnote><w:endnote w:type="continuationSeparator" w:id="1"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:endnote>` +
        `<w:endnote w:id="2">${para(null, '<w:r><w:endnoteRef/></w:r>', run(' EN-TEXT the endnote words'))}</w:endnote></w:endnotes>`
    )
    zip.file('word/comments.xml', `${HEAD}<w:comments ${NS}><w:comment w:id="0" w:author="A" w:initials="A">${para(null, run('CMT-TEXT reviewer remark'))}</w:comment></w:comments>`)
  }
  zip.file('word/media/image1.png', PNG)
  zip.file('docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"/>`)
  for (const [n, d] of Object.entries(f.extra ?? {})) zip.file(n, d)
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

// ---------- helpers shared by the docx tests ----------

export async function entries(buf: Buffer): Promise<{ order: string[]; bytes: Map<string, Buffer> }> {
  const zip = await JSZip.loadAsync(buf)
  const order = Object.keys(zip.files)
  const bytes = new Map<string, Buffer>()
  for (const n of order) if (!zip.files[n].dir) bytes.set(n, await zip.files[n].async('nodebuffer'))
  return { order, bytes }
}

export async function part(buf: Buffer, name: string): Promise<string> {
  const b = (await entries(buf)).bytes.get(name)
  if (!b) throw new Error(`no part ${name}`)
  return b.toString('utf8')
}

/** Entries not listed in `changed` are byte-identical and in the same order; `added` come after, nothing else. */
export async function expectOnlyChanged(before: Buffer, after: Buffer, changed: string[], added: string[] = []): Promise<void> {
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

export async function readBack(buf: Buffer): Promise<string> {
  const pv = await previewDocxBuffer(buf)
  if (pv.kind !== 'document') throw new Error(`no preview: ${pv.kind === 'none' ? pv.reason : pv.kind}`)
  return blocksToMarkdown(pv.blocks)
}

export async function viaReadDocument(buf: Buffer): Promise<string> {
  const plan = documentReadPlan(buf.subarray(0, DOCUMENT_HEAD_BYTES), buf.length)
  if ('refused' in plan) throw new Error(plan.refused)
  const r2 = await documentText(buf.subarray(0, plan.maxBytes), plan, {}, buf.length)
  if ('refused' in r2) throw new Error(r2.refused)
  return r2.text
}

export async function refusal(buf: Buffer, ops: DocxEditOperation[]): Promise<EditRefusal> {
  try {
    await editDocx(buf, ops)
  } catch (e) {
    expect(e).toBeInstanceOf(EditRefusal)
    return e as EditRefusal
  }
  throw new Error('expected a refusal')
}

/** Every text part of a package concatenated (for "this text is nowhere in the file" checks). */
export async function allText(buf: Buffer): Promise<string> {
  const e = await entries(buf)
  return [...e.bytes]
    .filter(([n]) => /\.(xml|rels)$/.test(n))
    .map(([n, b]) => `${n}${String.fromCharCode(10)}${b.toString('utf8')}`)
    .join(String.fromCharCode(10))
}
