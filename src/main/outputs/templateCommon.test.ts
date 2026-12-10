import { createHash, randomBytes } from 'node:crypto'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { EditRefusal } from './editCommon'
import { MAIN_CONTENT_TYPES, type EditFormat } from './editDocument'
import { checkTemplatePackage, finalizeTemplateOutput, TEMPLATE_REFUSALS } from './templateCommon'

const MAIN_PART: Record<EditFormat, string> = { docx: 'word/document.xml', xlsx: 'xl/workbook.xml', pptx: 'ppt/presentation.xml' }
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

const core = `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Secret Q3 plan</dc:title><dc:creator>Jane Template</dc:creator><dc:subject>Budget</dc:subject><cp:keywords>confidential</cp:keywords><dc:description>Notes from Jane</dc:description><cp:lastModifiedBy>Bob Reviewer</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">2020-01-01T00:00:00Z</dcterms:created></cp:coreProperties>`
const app = `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Office Word</Application><Company>Acme Secret Corp</Company><Manager>Carol Boss</Manager><Pages>7</Pages></Properties>`
const customProps = `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="ProjectCodename"><vt:lpwstr xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">Bluebird</vt:lpwstr></property></Properties>`

interface Spec {
  /** Extra parts (name -> text or bytes). */
  files?: Record<string, string | Buffer>
  /** Extra relationships of the package's own `_rels/.rels`, as raw XML. */
  rootRels?: string
  /** Extra Override / Default elements of the content types. */
  types?: string
  /** Extra relationships of the main part's rels, as raw XML. */
  mainRels?: string
  /** Skip the standard properties and thumbnail. */
  bare?: boolean
}

async function make(format: EditFormat, spec: Spec = {}): Promise<Buffer> {
  const z = new JSZip()
  const main = MAIN_PART[format]
  const dir = main.slice(0, main.lastIndexOf('/'))
  const base = main.slice(main.lastIndexOf('/') + 1)
  z.file(
    '[Content_Types].xml',
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/${main}" ContentType="${MAIN_CONTENT_TYPES[format]}"/>${spec.bare ? '' : '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/><Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/>'}${spec.types ?? ''}</Types>`
  )
  z.file(
    '_rels/.rels',
    `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="${main}"/>${spec.bare ? '' : `<Relationship Id="rId2" Type="${PKG_REL}/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/><Relationship Id="rId4" Type="${REL}/custom-properties" Target="docProps/custom.xml"/><Relationship Id="rId5" Type="${PKG_REL}/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/>`}${spec.rootRels ?? ''}</Relationships>`
  )
  z.file(main, `${XML}<root><body>template body ${format}</body></root>`)
  z.file(`${dir}/_rels/${base}.rels`, `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId9" Type="${REL}/hyperlink" Target="https://example.com/a" TargetMode="External"/>${spec.mainRels ?? ''}</Relationships>`)
  if (!spec.bare) {
    z.file('docProps/core.xml', core)
    z.file('docProps/app.xml', app)
    z.file('docProps/custom.xml', customProps)
    z.file('docProps/thumbnail.jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]))
  }
  for (const [name, content] of Object.entries(spec.files ?? {})) z.file(name, content)
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

async function refusal(buf: Buffer, format: EditFormat): Promise<EditRefusal> {
  try {
    await checkTemplatePackage(buf, format)
  } catch (e) {
    expect(e).toBeInstanceOf(EditRefusal)
    return e as EditRefusal
  }
  throw new Error('expected a refusal')
}

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

async function entries(buf: Buffer): Promise<Record<string, string>> {
  const z = await JSZip.loadAsync(buf)
  const out: Record<string, string> = {}
  for (const [name, f] of Object.entries(z.files)) if (!f.dir) out[name] = await f.async('string')
  return out
}

describe('checkTemplatePackage: what a template may be', () => {
  it('accepts a clean package of each format, with an ordinary external hyperlink and Word\'s attached template', async () => {
    for (const f of ['docx', 'xlsx', 'pptx'] as const) await expect(checkTemplatePackage(await make(f), f)).resolves.toBeUndefined()
    const attached = await make('docx', { files: { 'word/_rels/settings.xml.rels': `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/attachedTemplate" Target="file:///C:/Users/jane/Normal.dotm" TargetMode="External"/></Relationships>`, 'word/settings.xml': '<w:settings/>' } })
    await expect(checkTemplatePackage(attached, 'docx')).resolves.toBeUndefined()
  })

  it('refuses everything checkEditablePackage refuses: wrong format, macros, encryption, not a zip, empty', async () => {
    expect((await refusal(await make('docx'), 'xlsx')).message).toMatch(/not an Excel workbook/)
    expect((await refusal(await make('docx', { files: { 'word/vbaProject.bin': 'x' } }), 'docx')).message).toMatch(/macros/)
    expect((await refusal(Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(64)]), 'docx')).message).toMatch(/password-protected/)
    expect((await refusal(Buffer.from('plain text'), 'pptx')).message).toMatch(/not one inside/)
    expect((await refusal(Buffer.alloc(0), 'xlsx')).message).toMatch(/empty/)
  })

  it('refuses a template main part (.dotx style content type) by its content type', async () => {
    const z = await JSZip.loadAsync(await make('docx'))
    z.file('[Content_Types].xml', (await z.file('[Content_Types].xml')!.async('string')).replace(MAIN_CONTENT_TYPES.docx, 'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml'))
    const buf = await z.generateAsync({ type: 'nodebuffer' })
    expect((await refusal(buf, 'docx')).message).toMatch(/not a Word document that OrgAI can edit/)
  })

  it('refuses external workbook links by part name and by relationship type', async () => {
    const byName = await refusal(await make('xlsx', { files: { 'xl/externalLinks/externalLink1.xml': '<externalLink/>' } }), 'xlsx')
    expect(byName.message).toBe(TEMPLATE_REFUSALS.externalLinks)
    expect(byName.data).toEqual(['Part: xl/externalLinks/externalLink1.xml'])
    const byRel = await refusal(await make('xlsx', { mainRels: `<Relationship Id="rId20" Type="${REL}/externalLink" Target="externalLinks/externalLink1.xml"/>` }), 'xlsx')
    expect(byRel.message).toBe(TEMPLATE_REFUSALS.activeRel)
  })

  it('refuses OLE and embedded objects, ActiveX and form controls (names, relationship types, content types)', async () => {
    for (const name of ['word/embeddings/oleObject1.bin', 'xl/embeddings/Microsoft_Excel_Worksheet.xlsx', 'ppt/embeddings/oleObject2.bin', 'word/activeX/activeX1.xml', 'xl/ctrlProps/ctrlProp1.xml', 'word/oleObject9.bin']) {
      const f = name.startsWith('xl') ? 'xlsx' : name.startsWith('ppt') ? 'pptx' : 'docx'
      expect((await refusal(await make(f, { files: { [name]: 'x' } }), f)).message, name).toBe(TEMPLATE_REFUSALS.embedded)
    }
    for (const type of ['oleObject', 'package', 'control', 'activeXControlBinary', 'ctrlProp']) {
      expect((await refusal(await make('docx', { mainRels: `<Relationship Id="rId30" Type="${REL}/${type}" Target="media/other.bin"/>` }), 'docx')).message, type).toBe(TEMPLATE_REFUSALS.activeRel)
    }
    const ct = await refusal(await make('docx', { types: '<Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/>' }), 'docx')
    expect(ct.message).toBe(TEMPLATE_REFUSALS.embedded)
    expect(ct.data[0]).toContain('oleObject')
  })

  it('refuses data connections, query tables, pivot caches and tables, macro sheets', async () => {
    for (const name of ['xl/connections.xml', 'xl/queryTables/queryTable1.xml', 'xl/pivotCache/pivotCacheDefinition1.xml', 'xl/pivotTables/pivotTable1.xml', 'xl/macrosheets/sheet1.xml', 'xl/dialogsheets/sheet2.xml']) {
      expect((await refusal(await make('xlsx', { files: { [name]: '<x/>' } }), 'xlsx')).message, name).toBe(TEMPLATE_REFUSALS.connections)
    }
    for (const type of ['connections', 'queryTable', 'pivotCacheDefinition', 'subDocument', 'frame', 'vbaProject', 'mailMergeSource']) {
      expect((await refusal(await make('xlsx', { mainRels: `<Relationship Id="rId31" Type="${REL}/${type}" Target="other.xml"/>` }), 'xlsx')).message, type).toBe(TEMPLATE_REFUSALS.activeRel)
    }
  })

  it('refuses ribbon customisation', async () => {
    expect((await refusal(await make('docx', { files: { 'customUI/customUI14.xml': '<customUI/>' } }), 'docx')).message).toBe(TEMPLATE_REFUSALS.customUi)
  })

  it('refuses every external relationship except hyperlinks and the attached template (linked image, data source, anything else)', async () => {
    for (const type of ['image', 'oleObject-like', 'dataSource', 'header', 'settings', 'webSettings']) {
      const r = await refusal(await make('docx', { mainRels: `<Relationship Id="rId40" Type="${REL}/${type}" Target="file:///\\\\server\\share\\x.png" TargetMode="External"/>` }), 'docx')
      expect(r.message, type).toBe(TEMPLATE_REFUSALS.externalRel)
      expect(r.data.join('\n')).toContain('server')
      expect(r.message).not.toContain('server')
    }
    expect((await refusal(await make('pptx', { mainRels: `<Relationship Id="rId41" Type="${REL}/video" Target="http://example.com/v.mp4" TargetMode="External"/>` }), 'pptx')).message).toBe(TEMPLATE_REFUSALS.externalRel)
  })

  it('refuses a relationship part that is malformed, and one that is too large', async () => {
    expect((await refusal(await make('docx', { files: { 'word/_rels/footer1.xml.rels': '<Relationships><Relationship' } }), 'docx')).message).toBe(TEMPLATE_REFUSALS.relsUnreadable)
    const big = `${XML}<Relationships xmlns="${PKG_REL}">${Array.from({ length: 12000 }, (_, i) => `<Relationship Id="r${i}" Type="${REL}/image" Target="media/${randomBytes(40).toString('hex')}.png"/>`).join('')}</Relationships>`
    expect((await refusal(await make('docx', { files: { 'word/_rels/footer2.xml.rels': big } }), 'docx')).message).toBe(TEMPLATE_REFUSALS.relsUnreadable)
  })

  it('refuses a sensitivity label in custom properties, in a customXml item and in docMetadata/LabelInfo.xml', async () => {
    const labelled = customProps.replace('ProjectCodename', 'MSIP_Label_1234_Enabled')
    const z = await JSZip.loadAsync(await make('docx'))
    z.file('docProps/custom.xml', labelled)
    expect((await refusal(await z.generateAsync({ type: 'nodebuffer' }), 'docx')).message).toBe(TEMPLATE_REFUSALS.label)
    expect((await refusal(await make('xlsx', { files: { 'customXml/item1.xml': '<x>MSIP_Label_abc_Name</x>' } }), 'xlsx')).message).toBe(TEMPLATE_REFUSALS.label)
    expect((await refusal(await make('pptx', { files: { 'docMetadata/LabelInfo.xml': '<clbl:labelList xmlns:clbl="x"/>' } }), 'pptx')).message).toBe(TEMPLATE_REFUSALS.label)
  })

  it('refuses a custom part too large to check for a label (default refuse)', async () => {
    const big = randomBytes(900_000).toString('base64') // 1.2 MB of text that does not compress away
    expect((await refusal(await make('docx', { files: { 'customXml/item7.xml': `<x>${big}</x>` } }), 'docx')).message).toBe(TEMPLATE_REFUSALS.customTooLarge)
  })
})

describe('finalizeTemplateOutput: no template identity reaches the output', () => {
  const sigs = {
    '_xmlsignatures/origin.sigs': '',
    '_xmlsignatures/sig1.xml': '<Signature>signed by Jane</Signature>',
    '_xmlsignatures/_rels/origin.sigs.rels': `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${PKG_REL}/digital-signature/signature" Target="sig1.xml"/></Relationships>`
  }

  it('rewrites the document properties and drops author, company, custom properties, thumbnail and custom XML', async () => {
    const template = await make('docx', {
      files: {
        'customXml/item1.xml': '<x>Bluebird customer list</x>',
        'customXml/itemProps1.xml': '<ds:datastoreItem xmlns:ds="x"/>',
        'customXml/_rels/item1.xml.rels': `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/customXmlProps" Target="itemProps1.xml"/></Relationships>`,
        'word/people.xml': '<w15:people>Bob Reviewer</w15:people>'
      },
      mainRels: `<Relationship Id="rId50" Type="${REL}/customXml" Target="../customXml/item1.xml"/>`,
      types: '<Override PartName="/customXml/itemProps1.xml" ContentType="application/vnd.openxmlformats-officedocument.customXmlProperties+xml"/><Override PartName="/word/people.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.people+xml"/>'
    })
    const before = sha(template)
    const r = await finalizeTemplateOutput(template, 'docx', 'Q4 <Review> & plan', new Date('2026-12-10T12:30:45.678Z'))
    expect(sha(template)).toBe(before)
    const out = await entries(r.buffer)
    const all = Object.values(out).join('\n')
    for (const leaked of ['Jane Template', 'Bob Reviewer', 'Acme Secret Corp', 'Carol Boss', 'Bluebird', 'ProjectCodename', 'Secret Q3 plan', 'confidential', 'Notes from Jane', 'Budget']) expect(all, leaked).not.toContain(leaked)
    expect(Object.keys(out).filter((n) => /customXml|thumbnail|custom\.xml|people/.test(n))).toEqual([])
    expect(out['docProps/core.xml']).toContain('<dc:title>Q4 &lt;Review&gt; &amp; plan</dc:title>')
    expect(out['docProps/core.xml']).toContain('<dc:creator>OrgAI</dc:creator>')
    expect(out['docProps/core.xml']).toContain('<cp:lastModifiedBy>OrgAI</cp:lastModifiedBy>')
    expect(out['docProps/core.xml']).toContain('2026-12-10T12:30:45Z')
    expect(out['docProps/core.xml']).not.toMatch(/subject|keywords|description|category/)
    expect(out['docProps/app.xml']).toBe(`${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>OrgAI</Application></Properties>`)
    expect(out['_rels/.rels']).not.toMatch(/thumbnail|custom-properties/)
    expect(out['_rels/.rels']).toContain('core-properties')
    expect(out['word/_rels/document.xml.rels']).not.toContain('customXml')
    expect(out['word/_rels/document.xml.rels']).toContain('hyperlink')
    expect(out['[Content_Types].xml']).not.toMatch(/custom-properties|customXml|people/)
    expect(out['[Content_Types].xml']).toContain('/docProps/core.xml')
    expect(r.notes.join(' ')).toContain('custom properties')
    expect(r.notes.join(' ')).toContain('the thumbnail')
    expect(r.notes.join(' ')).toContain('custom XML data')
    expect(r.notes.join(' ')).toContain('comment authors')
    // The result is still a package OrgAI accepts as a template.
    await expect(checkTemplatePackage(r.buffer, 'docx')).resolves.toBeUndefined()
  })

  it('strips a digital signature: parts, its relationship and its content types', async () => {
    const template = await make('xlsx', {
      files: sigs,
      rootRels: `<Relationship Id="rId8" Type="${PKG_REL}/digital-signature/origin" Target="_xmlsignatures/origin.sigs"/>`,
      types: '<Default Extension="sigs" ContentType="application/vnd.openxmlformats-package.digital-signature-origin"/><Override PartName="/_xmlsignatures/sig1.xml" ContentType="application/vnd.openxmlformats-package.digital-signature-xmlsignature+xml"/>'
    })
    const r = await finalizeTemplateOutput(template, 'xlsx', 'T')
    const out = await entries(r.buffer)
    expect(Object.keys(out).filter((n) => /signature|sigs/i.test(n))).toEqual([])
    expect(out['_rels/.rels']).not.toMatch(/digital-signature/)
    expect(out['[Content_Types].xml']).not.toMatch(/sigs|digital-signature/)
    expect(r.notes.join(' ')).toContain('the digital signature')
  })

  it("removes Word's attachedTemplate element and relationship", async () => {
    const template = await make('docx', {
      files: {
        'word/settings.xml': '<w:settings xmlns:w="w" xmlns:r="r"><w:zoom w:percent="100"/><w:attachedTemplate r:id="rId1"/><w:defaultTabStop w:val="720"/></w:settings>',
        'word/_rels/settings.xml.rels': `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/attachedTemplate" Target="file:///C:/Users/jane/Normal.dotm" TargetMode="External"/></Relationships>`
      }
    })
    const r = await finalizeTemplateOutput(template, 'docx', 'T')
    const out = await entries(r.buffer)
    expect(out['word/settings.xml']).toBe('<w:settings xmlns:w="w" xmlns:r="r"><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/></w:settings>')
    expect(out['word/_rels/settings.xml.rels']).not.toContain('attachedTemplate')
    expect(JSON.stringify(out)).not.toContain('jane')
    expect(r.notes.join(' ')).toContain('attached template')
  })

  it('removes comment authors and printer settings of xlsx and pptx', async () => {
    const x = await finalizeTemplateOutput(
      await make('xlsx', { files: { 'xl/persons/person.xml': '<persons>Jane</persons>', 'xl/printerSettings/printerSettings1.bin': Buffer.from('\\\\printserver\\floor2') }, mainRels: `<Relationship Id="rId60" Type="${REL}/printerSettings" Target="printerSettings/printerSettings1.bin"/>` }),
      'xlsx',
      'T'
    )
    const xo = await entries(x.buffer)
    expect(Object.keys(xo).filter((n) => /persons|printerSettings/.test(n))).toEqual([])
    expect(JSON.stringify(xo)).not.toContain('printserver')
    expect(xo['xl/_rels/workbook.xml.rels']).not.toContain('printerSettings')
    const p = await finalizeTemplateOutput(await make('pptx', { files: { 'ppt/commentAuthors.xml': '<authors>Jane</authors>' }, mainRels: `<Relationship Id="rId61" Type="${REL}/commentAuthors" Target="commentAuthors.xml"/>` }), 'pptx', 'T')
    const po = await entries(p.buffer)
    expect(po['ppt/commentAuthors.xml']).toBeUndefined()
    expect(po['ppt/_rels/presentation.xml.rels']).not.toContain('commentAuthors')
  })

  it('adds core properties to a package that had none (and an app part only when the template has one)', async () => {
    const r = await finalizeTemplateOutput(await make('pptx', { bare: true }), 'pptx', 'Deck')
    const out = await entries(r.buffer)
    expect(out['docProps/core.xml']).toContain('<dc:title>Deck</dc:title>')
    expect(out['_rels/.rels']).toContain('core-properties')
    expect(out['[Content_Types].xml']).toContain('core-properties+xml')
    expect(out['docProps/app.xml']).toBeUndefined()
    // Run it twice: the second pass keeps exactly one core part and one relationship to it.
    const again = await entries((await finalizeTemplateOutput(r.buffer, 'pptx', 'Deck 2')).buffer)
    expect(again['_rels/.rels']!.match(/core-properties/g)).toHaveLength(1)
    expect(again['[Content_Types].xml']!.match(/\/docProps\/core\.xml/g)).toHaveLength(1)
    expect(again['docProps/core.xml']).toContain('Deck 2')
  })

  it('keeps everything else of the package byte for byte (the builder\'s content)', async () => {
    const template = await make('docx', { files: { 'word/styles.xml': '<w:styles>Heading1 keeps</w:styles>', 'word/media/image1.png': Buffer.from([1, 2, 3, 4]) } })
    const out = await JSZip.loadAsync((await finalizeTemplateOutput(template, 'docx', 'T')).buffer)
    expect(await out.file('word/styles.xml')!.async('string')).toBe('<w:styles>Heading1 keeps</w:styles>')
    expect([...(await out.file('word/media/image1.png')!.async('uint8array'))]).toEqual([1, 2, 3, 4])
    expect(await out.file('word/document.xml')!.async('string')).toContain('template body docx')
  })
})
