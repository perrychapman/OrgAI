import { createHash, randomBytes } from 'node:crypto'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import type { SlideDeckInput } from '@shared/types'
import { EDIT_DOCUMENT_REPLACEMENTS_MAX, EDIT_DOCUMENT_TEXT_MAX_CHARS, OUTPUT_PPTX_ELEMENTS_PER_SLIDE, OUTPUT_PPTX_MAX_SLIDES } from '@shared/types'
import { EditRefusal, type PptxEditOperation } from './editCommon'
import { editPptx } from './editPptx'
import { renderDeck, type DeckImageReader } from './pptxWrite'
import { previewPptxBuffer } from './pptxPreview'
import { documentText } from './readDocument'
import { slideText } from './readText'
import { parseXml } from './xmlLite'
import { zipInfo, zipVerifyEntries } from './zipGuard'

// ---------- fixtures ----------

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main'
const PML = 'application/vnd.openxmlformats-officedocument.presentationml'
const NS = `xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}"`
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const GRP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const png = (w: number, h: number): Buffer => {
  const b = Buffer.alloc(40)
  PNG.copy(b, 0, 0, 24)
  b.writeUInt32BE(w, 16)
  b.writeUInt32BE(h, 20)
  return b
}
const reader = (files: Record<string, Buffer>, calls: string[] = []): DeckImageReader => ({
  read(path) {
    calls.push(path)
    const b = files[path]
    if (!b) throw new Error(`The image ${path} is not a file OrgAI can use.`)
    return b
  }
})
const noImages = reader({})

const x = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const run = (t: string, rpr = '<a:rPr lang="en-US" b="1"/>'): string => `<a:r>${rpr}<a:t>${x(t)}</a:t></a:r>`
const para = (...runs: string[]): string => `<a:p>${runs.join('')}</a:p>`
const shape = (id: number, paras: string): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Box ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="100000" y="100000"/><a:ext cx="5000000" cy="1000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp>`

interface SlideDef {
  shapes: string
  notes?: string
  rels?: { id: string; type: string; target: string; external?: boolean }[]
  /** Part number (default: position + 1). */
  no?: number
}
interface DeckDef {
  slides: SlideDef[]
  notesMaster?: boolean
  blankLayout?: boolean
  /** Groups of 0-based slide positions, one section each. */
  sections?: number[][]
  custShow?: { name: string; slides: number[] }
  extra?: Record<string, string | Buffer>
  extraOverrides?: Record<string, string>
  extraRels?: Record<string, string>
  sldIdStart?: number
  cx?: number
  /** Extra attributes on the first slide's relationship (a second pres relationship to the same part etc.). */
  duplicateFirst?: boolean
}

async function build(d: DeckDef): Promise<Buffer> {
  const z = new JSZip()
  const D = new Date(Date.UTC(2020, 0, 1))
  const put = (name: string, data: string | Buffer): void => {
    z.file(name, data, { date: D, createFolders: false })
  }
  const n = d.slides.length
  const noOf = (i: number): number => d.slides[i].no ?? i + 1
  const hasNotesMaster = d.notesMaster ?? d.slides.some((s) => s.notes !== undefined)
  const nmRid = `rId${n + 2}`
  const themeRid = `rId${n + 3}`
  const start = d.sldIdStart ?? 256
  const rel = (id: string, type: string, target: string, ext = false): string => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${ext ? ' TargetMode="External"' : ''}/>`
  const RELS = (items: string[]): string => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`

  let sections = ''
  if (d.sections) {
    sections = `<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="${P14}">${d.sections
      .map((g, i) => `<p14:section name="Section ${i + 1}" id="{00000000-0000-0000-0000-00000000000${i}}"><p14:sldIdLst>${g.map((k) => `<p14:sldId id="${start + k}"/>`).join('')}</p14:sldIdLst></p14:section>`)
      .join('')}</p14:sectionLst></p:ext></p:extLst>`
  }
  const cust = d.custShow
    ? `<p:custShowLst><p:custShow name="${x(d.custShow.name).replace(/"/g, '&quot;')}" id="0"><p:sldLst>${d.custShow.slides.map((k) => `<p:sld r:id="rId${k + 2}"/>`).join('')}</p:sldLst></p:custShow></p:custShowLst>`
    : ''
  const sldIds = d.slides.map((_s, i) => `<p:sldId id="${start + i}" r:id="rId${i + 2}"/>`).join('') + (d.duplicateFirst ? `<p:sldId id="${start + n}" r:id="rId2"/>` : '')
  put(
    'ppt/presentation.xml',
    `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${hasNotesMaster ? `<p:notesMasterIdLst><p:notesMasterId r:id="${nmRid}"/></p:notesMasterIdLst>` : ''}<p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="${d.cx ?? 12192000}" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>${cust}<p:defaultTextStyle/>${sections}</p:presentation>`
  )
  put(
    'ppt/_rels/presentation.xml.rels',
    RELS([rel('rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'), ...d.slides.map((_s, i) => rel(`rId${i + 2}`, 'slide', `slides/slide${noOf(i)}.xml`)), ...(hasNotesMaster ? [rel(nmRid, 'notesMaster', 'notesMasters/notesMaster1.xml')] : []), rel(hasNotesMaster ? themeRid : nmRid, 'theme', 'theme/theme1.xml')])
  )
  const layouts = d.blankLayout === false ? ['title'] : ['title', 'blank']
  put('ppt/slideMasters/slideMaster1.xml', `${HEAD}<p:sldMaster ${NS}><p:cSld><p:spTree>${GRP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst>${layouts.map((_l, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldLayoutIdLst></p:sldMaster>`)
  put('ppt/slideMasters/_rels/slideMaster1.xml.rels', RELS([...layouts.map((_l, i) => rel(`rId${i + 1}`, 'slideLayout', `../slideLayouts/slideLayout${i + 1}.xml`)), rel(`rId${layouts.length + 1}`, 'theme', '../theme/theme1.xml')]))
  layouts.forEach((t, i) => {
    put(`ppt/slideLayouts/slideLayout${i + 1}.xml`, `${HEAD}<p:sldLayout ${NS} type="${t}"><p:cSld name="${t}"><p:spTree>${GRP}</p:spTree></p:cSld></p:sldLayout>`)
    put(`ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`, RELS([rel('rId1', 'slideMaster', '../slideMasters/slideMaster1.xml')]))
  })
  const theme = `${HEAD}<a:theme xmlns:a="${A}" name="T"><a:themeElements><a:clrScheme name="T"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="333333"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="FF0000"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`
  put('ppt/theme/theme1.xml', theme)
  const nm = (i: number): string => `ppt/notesSlides/notesSlide${i + 1}.xml`
  d.slides.forEach((s, i) => {
    const rels = [rel('rId1', 'slideLayout', `../slideLayouts/slideLayout${layouts.length}.xml`)]
    if (s.notes !== undefined) rels.push(rel('rId2', 'notesSlide', `../notesSlides/notesSlide${i + 1}.xml`))
    for (const r of s.rels ?? []) rels.push(rel(r.id, r.type, r.target, r.external))
    put(`ppt/slides/slide${noOf(i)}.xml`, `${HEAD}<p:sld ${NS}><p:cSld><p:spTree>${GRP}${s.shapes}</p:spTree></p:cSld></p:sld>`)
    put(`ppt/slides/_rels/slide${noOf(i)}.xml.rels`, RELS(rels))
    if (s.notes !== undefined) {
      put(nm(i), `${HEAD}<p:notes ${NS}><p:cSld><p:spTree>${GRP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr/><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${s.notes.split('\n').map((l) => para(run(l, '<a:rPr lang="en-US" i="1"/>'))).join('')}</p:txBody></p:sp></p:spTree></p:cSld></p:notes>`)
      put(`ppt/notesSlides/_rels/notesSlide${i + 1}.xml.rels`, RELS([rel('rId1', 'notesMaster', '../notesMasters/notesMaster1.xml'), rel('rId2', 'slide', `../slides/slide${noOf(i)}.xml`)]))
    }
  })
  if (hasNotesMaster) {
    put('ppt/notesMasters/notesMaster1.xml', `${HEAD}<p:notesMaster ${NS}><p:cSld><p:spTree>${GRP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>`)
    put('ppt/notesMasters/_rels/notesMaster1.xml.rels', RELS([rel('rId1', 'theme', '../theme/theme2.xml')]))
    put('ppt/theme/theme2.xml', theme)
  }
  for (const [name, data] of Object.entries(d.extra ?? {})) put(name, data)
  for (const [name, data] of Object.entries(d.extraRels ?? {})) put(name, data)
  put('docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"/>`)
  put('_rels/.rels', RELS([rel('rId1', 'officeDocument', 'ppt/presentation.xml')]))
  const ov = (part: string, ct: string): string => `<Override PartName="/${part}" ContentType="${ct}"/>`
  const types =
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>` +
    ov('ppt/presentation.xml', `${PML}.presentation.main+xml`) +
    ov('ppt/slideMasters/slideMaster1.xml', `${PML}.slideMaster+xml`) +
    layouts.map((_l, i) => ov(`ppt/slideLayouts/slideLayout${i + 1}.xml`, `${PML}.slideLayout+xml`)).join('') +
    d.slides.map((_s, i) => ov(`ppt/slides/slide${noOf(i)}.xml`, `${PML}.slide+xml`)).join('') +
    d.slides.map((s, i) => (s.notes !== undefined ? ov(nm(i), `${PML}.notesSlide+xml`) : '')).join('') +
    (hasNotesMaster ? ov('ppt/notesMasters/notesMaster1.xml', `${PML}.notesMaster+xml`) + ov('ppt/theme/theme2.xml', 'application/vnd.openxmlformats-officedocument.theme+xml') : '') +
    ov('ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml') +
    Object.entries(d.extraOverrides ?? {}).map(([p, c]) => ov(p, c)).join('') +
    '</Types>'
  const ordered = new JSZip()
  ordered.file('[Content_Types].xml', types, { date: D, createFolders: false })
  for (const name of Object.keys(z.files)) ordered.file(name, await (z.file(name) as JSZip.JSZipObject).async('nodebuffer'), { date: D, createFolders: false })
  return ordered.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

const texts = (...s: string[]): SlideDef[] => s.map((t, i) => ({ shapes: shape(10 + i, para(run(t))) }))

async function parts(buf: Buffer): Promise<{ names: string[]; data: Map<string, Buffer>; zip: JSZip }> {
  const zip = await JSZip.loadAsync(buf)
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir)
  const data = new Map<string, Buffer>()
  for (const n of names) data.set(n, await (zip.file(n) as JSZip.JSZipObject).async('nodebuffer'))
  return { names, data, zip }
}
const textOf = async (buf: Buffer, name: string): Promise<string> => (await parts(buf)).data.get(name)?.toString('utf8') ?? ''

async function deckText(buf: Buffer): Promise<string[]> {
  const p = await previewPptxBuffer(buf)
  if (p.kind !== 'slides') throw new Error(`no preview: ${p.kind === 'none' ? p.reason : p.kind}`)
  return p.slides.map(slideText)
}
async function slidesOf(buf: Buffer): ReturnType<typeof previewPptxBuffer> {
  return previewPptxBuffer(buf)
}

const refusal = async (buf: Buffer, ops: unknown[], images: DeckImageReader = noImages): Promise<EditRefusal> => {
  try {
    await editPptx(buf, ops as PptxEditOperation[], images)
  } catch (e) {
    expect(e).toBeInstanceOf(EditRefusal)
    return e as EditRefusal
  }
  throw new Error('expected a refusal')
}
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const replace = (find: string, replace: string, extra: Record<string, unknown> = {}): PptxEditOperation => ({ op: 'replace_text', find, replace, ...extra }) as PptxEditOperation

// ---------- replace_text ----------

describe('editPptx replace_text', () => {
  it('replaces text in one run and reports the count', async () => {
    const buf = await build({ slides: texts('Quarterly plan', 'Next steps') })
    const r = await editPptx(buf, [replace('Quarterly', 'Annual')], noImages)
    expect(r.summary).toEqual(['Replaced 1 match on 1 slide.'])
    const t = await deckText(r.buffer)
    expect(t[0]).toContain('Annual plan')
    expect(t[1]).toContain('Next steps')
    expect(r.notes.join(' ')).toMatch(/speaker notes.*not searched/)
  })

  it('matches text split over runs, keeps the first run formatting and leaves the rest of the paragraph', async () => {
    const slides: SlideDef[] = [
      {
        shapes: shape(10, para(run('Hel', '<a:rPr lang="en-US" b="1"/>'), run('lo Wor', '<a:rPr lang="en-US" i="1"/>'), run('ld and more', '<a:rPr lang="en-US" u="sng"/>')))
      }
    ]
    const buf = await build({ slides })
    const r = await editPptx(buf, [replace('Hello World', 'Howdy')], noImages)
    const xml = await textOf(r.buffer, 'ppt/slides/slide1.xml')
    expect(xml).toContain('<a:r><a:rPr lang="en-US" b="1"/><a:t>Howdy</a:t></a:r>')
    // the middle run is emptied and removed; the last run keeps its own text and formatting
    expect(xml).not.toContain('i="1"')
    expect(xml).toContain('<a:rPr lang="en-US" u="sng"/><a:t> and more</a:t>')
    expect((await deckText(r.buffer))[0]).toContain('Howdy and more')
  })

  it('counts every match across slides and tables, groups and several matches per paragraph', async () => {
    const table = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="30" name="T"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="100"/></a:tblGrid><a:tr h="100"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para(run('cat cat'))}</a:txBody><a:tcPr/></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
    const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="40" name="G"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shape(41, para(run('a cat sat')))}</p:grpSp>`
    const buf = await build({ slides: [{ shapes: table }, { shapes: group + shape(50, para(run('no match here'))) }, { shapes: shape(51, para(run('dog'))) }] })
    const r = await editPptx(buf, [replace('cat', 'bird')], noImages)
    expect(r.summary).toEqual(['Replaced 3 matches on 2 slides.'])
    const t = await deckText(r.buffer)
    expect(t[0]).toContain('bird bird')
    expect(t[1]).toContain('a bird sat')
    expect(t[2]).toContain('dog')
    // the slide filter limits the search to one slide
    const one = await editPptx(buf, [replace('cat', 'bird', { slide: 2 })], noImages)
    expect(one.summary).toEqual(['Replaced 1 match on 1 slide.'])
    expect((await deckText(one.buffer))[0]).toContain('cat cat')
  })

  it('never matches across paragraphs, and leaves fields alone', async () => {
    const fld = '<a:fld id="{B1}" type="slidenum"><a:rPr lang="en-US"/><a:t>3</a:t></a:fld>'
    const buf = await build({ slides: [{ shapes: shape(10, para(run('foo')) + para(run('bar')) + para(run('Page '), fld, run(' of 9'))) }] })
    expect((await refusal(buf, [replace('foobar', 'x')])).message).toMatch(/not found on any of the 1 slide/)
    expect((await refusal(buf, [replace('Page 3', 'x')])).message).toMatch(/not found/)
    expect((await refusal(buf, [replace('3 of', 'x')])).message).toMatch(/not found/)
    const r = await editPptx(buf, [replace('Page ', 'P. ')], noImages)
    const xml = await textOf(r.buffer, 'ppt/slides/slide1.xml')
    expect(xml).toContain(fld)
    expect(xml).toContain('<a:t>P. </a:t>')
  })

  it('refuses zero matches, a wrong expectCount (with the real count) and too many matches', async () => {
    const buf = await build({ slides: texts('one two one') })
    expect((await refusal(buf, [replace('zzz', 'y')])).message).toMatch(/operation 1 \(replace_text\): the find text was not found/)
    expect((await refusal(buf, [replace('one', 'y', { expectCount: 5 })])).message).toMatch(/expectCount is 5 but the find text matches 2 times/)
    const ok = await editPptx(buf, [replace('one', 'y', { expectCount: 2 })], noImages)
    expect(ok.summary[0]).toBe('Replaced 2 matches on 1 slide.')
    const big = await build({ slides: texts('a'.repeat(EDIT_DOCUMENT_REPLACEMENTS_MAX + 1)) })
    expect((await refusal(big, [replace('a', 'b')])).message).toMatch(/more than 10000 times/)
  })

  it('is case sensitive and decodes entities in the file text', async () => {
    const buf = await build({ slides: texts('Tom & Jerry <3', 'tom') })
    expect((await refusal(buf, [replace('TOM', 'x')])).message).toMatch(/not found/)
    const r = await editPptx(buf, [replace('Tom & Jerry <3', 'Pals')], noImages)
    expect((await deckText(r.buffer))[0]).toContain('Pals')
  })

  it('writes the replacement as literal text (XML injection) and keeps the part valid', async () => {
    const buf = await build({ slides: texts('Hello') })
    const evil = '</a:t></a:r></a:p><p:sp>&amp; <script>"\']]>'
    const r = await editPptx(buf, [replace('Hello', evil)], noImages)
    const xml = await textOf(r.buffer, 'ppt/slides/slide1.xml')
    expect(xml).toContain('&lt;/a:t&gt;&lt;/a:r&gt;&lt;/a:p&gt;&lt;p:sp&gt;&amp;amp; &lt;script&gt;"\']]&gt;')
    expect((await deckText(r.buffer))[0]).toContain(evil)
    const p = (await slidesOf(r.buffer)) as { kind: string; slides: { shapes: unknown[] }[] }
    expect(p.slides[0].shapes).toHaveLength(1)
  })

  it('turns a newline in the replacement into a line break with the same formatting', async () => {
    const buf = await build({ slides: [{ shapes: shape(10, para(run('Intro: ', '<a:rPr lang="en-US" sz="2000"/>'), run('TBD', '<a:rPr lang="en-US" b="1"/>'), run(' end', '<a:rPr lang="en-US"/>'))) }] })
    const r = await editPptx(buf, [replace('TBD', 'first\r\nsecond\nthird')], noImages)
    const xml = await textOf(r.buffer, 'ppt/slides/slide1.xml')
    expect(xml).toContain('<a:t>first</a:t></a:r><a:br><a:rPr lang="en-US" b="1"/></a:br><a:r><a:rPr lang="en-US" b="1"/><a:t>second</a:t></a:r><a:br><a:rPr lang="en-US" b="1"/></a:br><a:r><a:rPr lang="en-US" b="1"/><a:t>third</a:t></a:r>')
    expect(xml).toContain('<a:t> end</a:t>')
    const t = (await deckText(r.buffer))[0]
    expect(t).toContain('first')
    expect(t).toContain('third')
  })

  it('removes a run that becomes empty, and keeps the formatting of a paragraph left with no text', async () => {
    const buf = await build({ slides: [{ shapes: shape(10, para(run('gone', '<a:rPr lang="en-US" b="1"/>')) + para(run('keep ', '<a:rPr lang="en-US"/>'), run('drop', '<a:rPr lang="en-US" i="1"/>'))) }] })
    const r = await editPptx(buf, [replace('gone', ''), replace('drop', '')], noImages)
    const xml = await textOf(r.buffer, 'ppt/slides/slide1.xml')
    expect(xml).toContain('<a:p><a:endParaRPr lang="en-US" b="1"/></a:p>')
    expect(xml).not.toContain('drop')
    expect(xml).toContain('<a:t>keep </a:t>')
  })

  it('replaces the twin in mc:Fallback without counting it', async () => {
    const twin = (id: number): string => shape(id, para(run('Hello')))
    const alt = `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="x">${twin(10)}</mc:Choice><mc:Fallback>${twin(11)}</mc:Fallback></mc:AlternateContent>`
    const buf = await build({ slides: [{ shapes: alt }] })
    const r = await editPptx(buf, [replace('Hello', 'Bye')], noImages)
    expect(r.summary).toEqual(['Replaced 1 match on 1 slide.'])
    const xml = await textOf(r.buffer, 'ppt/slides/slide1.xml')
    expect(xml.match(/Bye/g)).toHaveLength(2)
    expect(xml).not.toContain('Hello')
  })

  it('refuses bad arguments with a sentence', async () => {
    const buf = await build({ slides: texts('a') })
    expect((await refusal(buf, [replace('', 'x')])).message).toMatch(/find cannot be empty/)
    expect((await refusal(buf, [replace('a', 'x'.repeat(EDIT_DOCUMENT_TEXT_MAX_CHARS + 1))])).message).toMatch(/replace is longer than 32768/)
    expect((await refusal(buf, [replace('a\nb', 'x')])).message).toMatch(/line break/)
    expect((await refusal(buf, [replace('a', 'x\u0007y')])).message).toMatch(/hidden character \(U\+0007/)
    expect((await refusal(buf, [replace('a', 'x‮y')])).message).toMatch(/hidden character/)
    expect((await refusal(buf, [replace('a', 5 as unknown as string)])).message).toMatch(/replace must be text/)
    expect((await refusal(buf, [replace('a', 'b', { slide: 2 })])).message).toMatch(/slide must be a whole number from 1 to 1/)
    expect((await refusal(buf, [replace('a', 'b', { slide: 1.5 })])).message).toMatch(/slide must be a whole number/)
    expect((await refusal(buf, [replace('a', 'b', { expectCount: -1 })])).message).toMatch(/expectCount/)
    expect((await refusal(buf, [replace('a', 'x\ud800')])).message).toMatch(/broken character/)
    const ok = await editPptx(buf, [replace('a', 'tab\there')], noImages)
    expect(await textOf(ok.buffer, 'ppt/slides/slide1.xml')).toContain('tab\there')
  })
})

// ---------- package integrity ----------

describe('editPptx package integrity', () => {
  it('keeps every untouched entry byte-identical and in place', async () => {
    const buf = await build({
      slides: [
        { shapes: shape(10, para(run('Alpha'))), rels: [{ id: 'rId5', type: 'image', target: '../media/image1.png' }] },
        { shapes: shape(11, para(run('Beta'))), notes: 'second notes' }
      ],
      extra: { 'ppt/media/image1.png': PNG, 'docProps/custom.xml': `${HEAD}<Properties/>`, 'ppt/customXml/item1.xml': '<x a="1"   b="2"><!-- keep --></x>' }
    })
    const before = await parts(buf)
    const r = await editPptx(buf, [replace('Alpha', 'Gamma')], noImages)
    const after = await parts(r.buffer)
    expect(after.names).toEqual(before.names)
    for (const n of before.names) {
      if (n === 'ppt/slides/slide1.xml') {
        expect(after.data.get(n)!.equals(before.data.get(n)!)).toBe(false)
        continue
      }
      expect(after.data.get(n)!.equals(before.data.get(n)!), n).toBe(true)
    }
    // the edited slide changed only inside its text
    expect(after.data.get('ppt/slides/slide1.xml')!.toString('utf8')).toBe(before.data.get('ppt/slides/slide1.xml')!.toString('utf8').replace('Alpha', 'Gamma'))
    expect(zipInfo(r.buffer).problem).toBeNull()
    expect(zipVerifyEntries(r.buffer)).toBeNull()
  })

  it('is all or nothing: a failing later operation returns nothing and leaves the input alone', async () => {
    const buf = await build({ slides: texts('Alpha') })
    const hash = sha(buf)
    const e = await refusal(buf, [replace('Alpha', 'Beta'), replace('missing', 'x')])
    expect(e.message).toMatch(/^operation 2 \(replace_text\)/)
    expect(sha(buf)).toBe(hash)
  })

  it('applies several operations in order, each seeing the previous result', async () => {
    const buf = await build({ slides: [{ shapes: shape(10, para(run('One'))), notes: 'n1' }, { shapes: shape(11, para(run('Two'))), notes: 'n2' }, { shapes: shape(12, para(run('Three'))), notes: 'n3' }] })
    const r = await editPptx(
      buf,
      [{ op: 'delete_slide', slide: 2 }, { op: 'set_notes', slide: 2, notes: 'about three' }, replace('Three', 'Tres', { slide: 2 })],
      noImages
    )
    expect(r.summary).toEqual(['Deleted slide 2; the slides after it moved up by one.', 'Set the notes of slide 2 (1 line).', 'Replaced 1 match on 1 slide.'])
    const t = await deckText(r.buffer)
    expect(t).toHaveLength(2)
    expect(t[1]).toContain('Tres')
    expect(t[1]).toContain('Speaker notes: about three')
    expect(t[0]).toContain('Speaker notes: n1')
  })

  it('refuses the whole call for an unknown operation, no operations or too many', async () => {
    const buf = await build({ slides: texts('a') })
    expect((await refusal(buf, [{ op: 'set_cells' }])).message).toMatch(/operation 1 \(set_cells\) is not an operation for a deck/)
    expect((await refusal(buf, [{ op: '<b>x</b>' }])).message).toMatch(/operation 1 \(unknown\)/)
    expect((await refusal(buf, [])).message).toMatch(/No operations/)
    expect((await refusal(buf, Array.from({ length: 51 }, () => replace('a', 'b')))).message).toMatch(/At most 50/)
    expect((await refusal(buf, [null])).message).toMatch(/must be an object/)
  })

  it('refuses a deck it cannot trust: hostile XML, a slide listed twice, a dangling slide entry, oversized XML', async () => {
    const doctype = await build({ slides: [{ shapes: '<!DOCTYPE x [<!ENTITY a "b">]>' }] })
    const e1 = await refusal(doctype, [replace('a', 'b')])
    expect(e1.message).toMatch(/not XML OrgAI can read safely/)
    expect(e1.data).toEqual(['ppt/slides/slide1.xml'])
    const twice = await build({ slides: texts('a', 'b'), duplicateFirst: true })
    expect((await refusal(twice, [replace('a', 'b')])).message).toMatch(/lists the same slide part more than once/)
    const z = await JSZip.loadAsync(await build({ slides: texts('a', 'b') }))
    z.file('ppt/presentation.xml', (await z.file('ppt/presentation.xml')!.async('string')).replace('r:id="rId3"', 'r:id="rId99"'))
    const dangling = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    expect((await refusal(dangling, [replace('a', 'b')])).message).toMatch(/points to no slide part/)
    // incompressible text, so zipGuard's ratio rule is not what refuses it
    const huge = await build({ slides: [{ shapes: shape(10, para(run(randomBytes(5 * 1024 * 1024).toString('hex')))) }] })
    expect(zipInfo(huge).problem).toBeNull()
    expect((await refusal(huge, [replace('qq', 'y', { slide: 1 })])).message).toMatch(/larger than 8 MB/)
  })

  it('reads text back through readDocument', async () => {
    const buf = await build({ slides: texts('Budget 2025', 'Risks') })
    const r = await editPptx(buf, [replace('2025', '2026')], noImages)
    const d = await documentText(r.buffer, { read: 'zip' } as never, {}, r.buffer.length)
    expect('text' in d && d.text).toContain('Budget 2026')
  })
})

// ---------- append_slides ----------

const deckOf = async (input: SlideDeckInput, images: DeckImageReader = noImages): Promise<Buffer> => renderDeck(input, images)
const append = (slides: unknown[]): PptxEditOperation => ({ op: 'append_slides', slides }) as PptxEditOperation

describe('editPptx append_slides', () => {
  it('adds slides to a deck made by renderDeck and reads back through the preview and readDocument', async () => {
    const buf = await deckOf({ slides: [{ layout: 'title', title: 'Plan', subtitle: 'v1' }, { layout: 'content', title: 'Goals', bullets: [{ text: 'Grow' }] }] })
    const r = await editPptx(
      buf,
      [append([{ layout: 'content', title: 'Risks', bullets: [{ text: 'Cost' }, { text: 'Time', level: 1 }], table: { rows: [['A', 'B'], ['1', '2']], header: true } }, { layout: 'section', title: 'Appendix', subtitle: 'Extra' }])],
      noImages
    )
    expect(r.summary).toEqual(['Appended 2 slides (now slides 3 to 4; the deck has 4 slides).'])
    const p = await slidesOf(r.buffer)
    if (p.kind !== 'slides') throw new Error('no slides')
    expect(p.slides).toHaveLength(4)
    expect(p.slides[2].title).toBe('Risks')
    const t = (await deckText(r.buffer)).join('\n')
    expect(t).toContain('- Cost')
    expect(t).toContain('Appendix')
    expect(t).toContain('1\t2')
    const d = await documentText(r.buffer, { read: 'zip' } as never, {}, r.buffer.length)
    expect('text' in d && d.text).toContain('Risks')
    // untouched parts of the original deck are identical
    const before = await parts(buf)
    const after = await parts(r.buffer)
    for (const n of before.names) {
      if (['ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', '[Content_Types].xml', 'docProps/app.xml'].includes(n)) continue
      expect(after.data.get(n)!.equals(before.data.get(n)!), n).toBe(true)
    }
    expect(after.names.slice(0, before.names.length)).toEqual(before.names)
    // the slide count in the extended properties follows the deck
    expect(after.data.get('docProps/app.xml')!.toString('utf8')).toContain('<Slides>4</Slides>')
    expect(before.data.get('docProps/app.xml')!.toString('utf8')).toContain('<Slides>2</Slides>')
  })

  it('uses fresh names and ids that never collide, and a blank layout when the deck has one', async () => {
    const base = await build({
      slides: [
        { shapes: shape(10, para(run('Seven'))), no: 7 },
        { shapes: shape(11, para(run('Two'))), no: 2 }
      ],
      sldIdStart: 300,
      extra: { 'ppt/slides/slide9.xml.bak': 'x' }
    })
    // a high relationship id already in use by something else
    const z = await JSZip.loadAsync(base)
    z.file('ppt/_rels/presentation.xml.rels', (await z.file('ppt/_rels/presentation.xml.rels')!.async('string')).replace('</Relationships>', `<Relationship Id="rId40" Type="${R}/hyperlink" Target="https://example.test/" TargetMode="External"/></Relationships>`))
    const buf = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    const r = await editPptx(buf, [append([{ layout: 'blank', title: 'New' }, { layout: 'content', title: 'Newer' }])], noImages)
    const { names, data } = await parts(r.buffer)
    expect(names).toContain('ppt/slides/slide8.xml')
    expect(names).toContain('ppt/slides/slide9.xml')
    const pres = data.get('ppt/presentation.xml')!.toString('utf8')
    expect(pres).toContain('<p:sldId id="302" r:id="rId41"/><p:sldId id="303" r:id="rId42"/>')
    const rels = data.get('ppt/_rels/presentation.xml.rels')!.toString('utf8')
    expect(rels).toContain('Id="rId41"')
    expect(rels).toContain('Target="slides/slide8.xml"')
    expect(data.get('ppt/slides/_rels/slide8.xml.rels')!.toString('utf8')).toContain('Target="../slideLayouts/slideLayout2.xml"')
    expect(data.get('[Content_Types].xml')!.toString('utf8')).toContain('<Override PartName="/ppt/slides/slide9.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>')
    expect((await deckText(r.buffer)).map((s) => s.split('\n')[0])).toEqual(['## Slide 1:', '## Slide 2:', '## Slide 3: New', '## Slide 4: Newer'])
  })

  it('numbers slides by the slide list, not by part names', async () => {
    const buf = await build({ slides: [{ shapes: shape(10, para(run('first in order'))), no: 7 }, { shapes: shape(11, para(run('second in order'))), no: 2 }] })
    const r = await editPptx(buf, [replace('in order', 'IN ORDER', { slide: 2 })], noImages)
    const t = await deckText(r.buffer)
    expect(t[0]).toContain('first in order')
    expect(t[1]).toContain('second IN ORDER')
    expect(await textOf(r.buffer, 'ppt/slides/slide2.xml')).toContain('IN ORDER')
  })

  it('uses the first layout when the deck has no blank layout, and sizes shapes to the deck', async () => {
    const buf = await build({ slides: texts('One'), blankLayout: false, cx: 9144000 })
    const r = await editPptx(buf, [append([{ layout: 'content', title: 'T', bullets: [{ text: 'x' }] }])], noImages)
    const { data } = await parts(r.buffer)
    expect(data.get('ppt/slides/_rels/slide2.xml.rels')!.toString('utf8')).toContain('slideLayout1.xml')
    expect(r.notes.join(' ')).toMatch(/no blank layout/)
    const p = await slidesOf(r.buffer)
    if (p.kind !== 'slides') throw new Error('no slides')
    expect(p.size.w).toBe(9144000 / 12700)
    const widths = p.slides[1].shapes.map((s) => ('x' in s ? s.x + ('w' in s ? s.w : 0) : 0))
    expect(Math.max(...widths)).toBeLessThanOrEqual(1.0001)
    const xml = data.get('ppt/slides/slide2.xml')!.toString('utf8')
    // a title is a placeholder; nothing else is, and the accent follows the deck's theme
    expect(xml).toContain('<p:ph type="title"/>')
    expect(xml).not.toMatch(/ctrTitle|subTitle|type="body"/)
  })

  it('does not use placeholders other than the title for title and section slides', async () => {
    const buf = await build({ slides: texts('One') })
    const r = await editPptx(buf, [append([{ layout: 'title', title: 'Hi', subtitle: 'Sub' }, { layout: 'section', title: 'S', subtitle: 'Sub2' }])], noImages)
    const { data } = await parts(r.buffer)
    for (const n of ['ppt/slides/slide2.xml', 'ppt/slides/slide3.xml']) {
      const xml = data.get(n)!.toString('utf8')
      expect(xml).not.toMatch(/ctrTitle|subTitle|type="body"/)
    }
    expect((await deckText(r.buffer)).join('\n')).toContain('Sub2')
  })

  it('reads images only through the reader, names media freshly and registers the content type', async () => {
    const calls: string[] = []
    const buf = await build({ slides: [{ shapes: shape(10, para(run('One'))) }], extra: { 'ppt/media/image1.png': PNG } })
    const img = png(20, 10)
    const r = await editPptx(buf, [append([{ layout: 'image', title: 'Pic', image: { path: 'art/a.png', alt: 'A picture' } }, { layout: 'content', image: { path: 'art/a.png', alt: 'Again' } }])], reader({ 'art/a.png': img }, calls))
    expect(calls).toEqual(['art/a.png', 'art/a.png'])
    const { names, data } = await parts(r.buffer)
    expect(names).toContain('ppt/media/image2.png')
    // one stored copy for the repeated image
    expect(names.filter((n) => n.startsWith('ppt/media/'))).toEqual(['ppt/media/image1.png', 'ppt/media/image2.png'])
    expect(data.get('ppt/media/image2.png')!.equals(img)).toBe(true)
    expect(data.get('ppt/slides/_rels/slide2.xml.rels')!.toString('utf8')).toContain('Target="../media/image2.png"')
    expect(data.get('ppt/slides/_rels/slide3.xml.rels')!.toString('utf8')).toContain('Target="../media/image2.png"')
    const p = await slidesOf(r.buffer)
    if (p.kind !== 'slides') throw new Error('no slides')
    expect(p.slides[1].shapes.some((s) => s.type === 'image')).toBe(true)
  })

  it('adds a Default for a new image type', async () => {
    const buf = await build({ slides: texts('One') })
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from('JFIF\0', 'latin1'), Buffer.alloc(40)])
    const r = await editPptx(buf, [append([{ layout: 'content', image: { path: 'p.jpg', alt: 'j' } }])], reader({ 'p.jpg': jpeg }))
    const ct = await textOf(r.buffer, '[Content_Types].xml')
    expect(ct).toContain('<Default Extension="jpg" ContentType="image/jpeg"/>')
    expect((await parts(r.buffer)).names).toContain('ppt/media/image1.jpg')
  })

  it('refuses when the image reader throws, and nothing is added', async () => {
    const buf = await build({ slides: texts('One') })
    const throwing: DeckImageReader = {
      read() {
        throw new Error('That path is outside the project.')
      }
    }
    const e = await refusal(buf, [append([{ layout: 'content', title: 'a' }, { layout: 'content', image: { path: '../secret.png', alt: 'x' } }])], throwing)
    expect(e.message).toBe('operation 1 (append_slides): That path is outside the project.')
    // nothing partial: the same deck with a good reader still works
    const ok = await editPptx(buf, [append([{ layout: 'content', title: 'a' }])], noImages)
    expect((await deckText(ok.buffer)).length).toBe(2)
  })

  it('applies the produce_output caps and validation to new slides', async () => {
    const buf = await build({ slides: texts('One') })
    const msg = async (slides: unknown[], images: DeckImageReader = noImages): Promise<string> => (await refusal(buf, [append(slides)], images)).message
    expect(await msg([])).toMatch(/slides must be a list with at least one slide/)
    expect(await msg([{ layout: 'wide' }])).toMatch(/^operation 1 \(append_slides\): Slide 1 has an unknown layout/)
    expect(await msg([{ layout: 'content', title: 'x'.repeat(5001) }])).toMatch(/Slide 1 title is longer than 5000/)
    expect(await msg([{ layout: 'content', bullets: Array.from({ length: OUTPUT_PPTX_ELEMENTS_PER_SLIDE + 1 }, () => ({ text: 'b' })) }])).toMatch(/at most 40/)
    expect(await msg([{ layout: 'content', title: 'a‮b' }])).toMatch(/hidden character/)
    expect(await msg([{ layout: 'content', image: { path: 'https://x.test/a.png', alt: 'x' } }])).toMatch(/not a web address/)
    expect(await msg([{ layout: 'content', image: { path: 'a.png', alt: 'x' } }])).toMatch(/is not a file OrgAI can use/)
    expect(await msg(Array.from({ length: OUTPUT_PPTX_MAX_SLIDES }, () => ({ layout: 'blank' })))).toMatch(/the deck has 1 slide and this adds 100; a deck can have at most 100 slides/)
    expect(await msg([{ layout: 'content', image: { path: 'bad.png', alt: 'x' } }], reader({ 'bad.png': Buffer.from('not an image at all') }))).toMatch(/not a PNG, JPEG, GIF or WebP/)
  })

  it('writes agent text literally', async () => {
    const buf = await build({ slides: texts('One') })
    const evil = '</a:t><p:sp>&lt; "x" \'y\''
    const r = await editPptx(buf, [append([{ layout: 'content', title: evil, bullets: [{ text: evil }], notes: undefined }])], noImages)
    const t = (await deckText(r.buffer)).join('\n')
    expect(t).toContain(evil)
    const xml = await textOf(r.buffer, 'ppt/slides/slide2.xml')
    expect(xml).not.toContain('</a:t><p:sp>&lt;')
  })

  it('adds speaker notes when the deck has a notes master, and refuses them when it has none', async () => {
    const withNotes = await build({ slides: [{ shapes: shape(10, para(run('One'))), notes: 'first' }] })
    const r = await editPptx(withNotes, [append([{ layout: 'content', title: 'Two', notes: 'say this\nand that' }])], noImages)
    const t = await deckText(r.buffer)
    expect(t[1]).toContain('Speaker notes: say this\nand that')
    const { names, data } = await parts(r.buffer)
    expect(names).toContain('ppt/notesSlides/notesSlide2.xml')
    expect(data.get('ppt/notesSlides/_rels/notesSlide2.xml.rels')!.toString('utf8')).toContain('Target="../notesMasters/notesMaster1.xml"')
    expect(data.get('[Content_Types].xml')!.toString('utf8')).toContain('/ppt/notesSlides/notesSlide2.xml')
    const without = await build({ slides: texts('One') })
    expect((await refusal(without, [append([{ layout: 'content', title: 'Two', notes: 'x' }])])).message).toMatch(/no notes master, so speaker notes cannot be added to new slides/)
    // blank notes need no notes master
    const ok = await editPptx(without, [append([{ layout: 'content', title: 'Two', notes: '  ' }])], noImages)
    expect(ok.summary[0]).toMatch(/Appended 1 slide \(now slide 2/)
  })

  it('adds new slides to the last section of a deck that has sections', async () => {
    const buf = await build({ slides: texts('a', 'b', 'c'), sections: [[0], [1, 2]] })
    const r = await editPptx(buf, [append([{ layout: 'blank', title: 'd' }])], noImages)
    const pres = await textOf(r.buffer, 'ppt/presentation.xml')
    expect(pres).toContain('<p14:sldId id="258"/><p14:sldId id="259"/></p14:sldIdLst></p14:section>')
    expect(pres).toContain('<p:sldId id="259" r:id="rId6"/>')
    expect((await deckText(r.buffer)).length).toBe(4)
  })

  it('works on a deck with an empty slide list and with prefixed or absolute relationships', async () => {
    const z = await JSZip.loadAsync(await build({ slides: texts('a') }))
    let pres = await z.file('ppt/presentation.xml')!.async('string')
    pres = pres.replace(/<p:sldIdLst>.*<\/p:sldIdLst>/, '<p:sldIdLst/>')
    z.file('ppt/presentation.xml', pres)
    z.file('_rels/.rels', (await z.file('_rels/.rels')!.async('string')).replace('Target="ppt/presentation.xml"', 'Target="/ppt/presentation.xml"'))
    const buf = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    const r = await editPptx(buf, [append([{ layout: 'blank', title: 'first' }])], noImages)
    expect(r.summary[0]).toMatch(/now slide 1; the deck has 1 slide/)
    expect((await deckText(r.buffer))[0]).toContain('first')
  })
})

// ---------- delete_slide ----------

describe('editPptx delete_slide', () => {
  it('deletes a slide with its notes page and only the media nobody else uses', async () => {
    const buf = await build({
      slides: [
        { shapes: shape(10, para(run('One'))), rels: [{ id: 'rId5', type: 'image', target: '../media/shared.png' }] },
        { shapes: shape(11, para(run('Two'))), notes: 'two notes', rels: [{ id: 'rId5', type: 'image', target: '../media/shared.png' }, { id: 'rId6', type: 'image', target: '../media/only2.png' }, { id: 'rId7', type: 'hyperlink', target: 'https://example.test/', external: true }] },
        { shapes: shape(12, para(run('Three'))) }
      ],
      extra: { 'ppt/media/shared.png': PNG, 'ppt/media/only2.png': PNG }
    })
    const r = await editPptx(buf, [{ op: 'delete_slide', slide: 2 }], noImages)
    expect(r.summary).toEqual(['Deleted slide 2; the slides after it moved up by one.'])
    expect(r.notes[0]).toBe('Deleting slide 2 also removed its notes page, 1 media file that only that slide used.')
    const { names, data } = await parts(r.buffer)
    for (const gone of ['ppt/slides/slide2.xml', 'ppt/slides/_rels/slide2.xml.rels', 'ppt/notesSlides/notesSlide2.xml', 'ppt/notesSlides/_rels/notesSlide2.xml.rels', 'ppt/media/only2.png']) expect(names, gone).not.toContain(gone)
    expect(names).toContain('ppt/media/shared.png')
    expect(names).toContain('ppt/slides/slide3.xml')
    const ct = data.get('[Content_Types].xml')!.toString('utf8')
    expect(ct).not.toContain('slide2.xml')
    expect(ct).not.toContain('notesSlide2.xml')
    expect(ct).toContain('slide3.xml')
    expect(data.get('ppt/_rels/presentation.xml.rels')!.toString('utf8')).not.toContain('rId3"')
    expect(data.get('ppt/presentation.xml')!.toString('utf8')).not.toContain('r:id="rId3"')
    expect((await deckText(r.buffer)).map((s) => s.split('\n')[1])).toEqual(['One', 'Three'])
    // everything else is byte-identical
    const before = await parts(buf)
    for (const n of names) {
      if (['ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', '[Content_Types].xml'].includes(n)) continue
      expect(data.get(n)!.equals(before.data.get(n)!), n).toBe(true)
    }
  })

  it('removes other parts only the deleted slide used, and keeps shared ones', async () => {
    const chart = `${HEAD}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/>`
    const buf = await build({
      slides: [
        { shapes: shape(10, para(run('One'))), rels: [{ id: 'rId5', type: 'chart', target: '../charts/chart1.xml' }, { id: 'rId6', type: 'tags', target: '../tags/tag1.xml' }] },
        { shapes: shape(11, para(run('Two'))), rels: [{ id: 'rId6', type: 'tags', target: '../tags/tag1.xml' }] }
      ],
      extra: { 'ppt/charts/chart1.xml': chart, 'ppt/charts/_rels/chart1.xml.rels': `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/package" Target="../embeddings/book1.xlsx"/></Relationships>`, 'ppt/embeddings/book1.xlsx': Buffer.from('PK'), 'ppt/tags/tag1.xml': '<t/>' },
      extraOverrides: { 'ppt/charts/chart1.xml': 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml', 'ppt/tags/tag1.xml': 'application/vnd.openxmlformats-officedocument.presentationml.tags+xml' }
    })
    const r = await editPptx(buf, [{ op: 'delete_slide', slide: 1 }], noImages)
    const { names, data } = await parts(r.buffer)
    expect(names).not.toContain('ppt/charts/chart1.xml')
    expect(names).not.toContain('ppt/charts/_rels/chart1.xml.rels')
    expect(names).not.toContain('ppt/embeddings/book1.xlsx')
    expect(names).toContain('ppt/tags/tag1.xml')
    expect(data.get('[Content_Types].xml')!.toString('utf8')).not.toContain('chart1.xml')
    expect(r.notes[0]).toMatch(/also removed 2 other parts/)
  })

  it('refuses the last slide and a slide that does not exist', async () => {
    const one = await build({ slides: texts('a') })
    expect((await refusal(one, [{ op: 'delete_slide', slide: 1 }])).message).toMatch(/only slide/)
    const two = await build({ slides: texts('a', 'b') })
    expect((await refusal(two, [{ op: 'delete_slide', slide: 3 }])).message).toMatch(/slide must be a whole number from 1 to 2/)
    expect((await refusal(two, [{ op: 'delete_slide', slide: 0 }])).message).toMatch(/slide must be a whole number/)
    // deleting down to one slide in one call: the second delete is refused and nothing is returned
    expect((await refusal(two, [{ op: 'delete_slide', slide: 1 }, { op: 'delete_slide', slide: 1 }])).message).toMatch(/^operation 2 \(delete_slide\).*only slide/)
  })

  it('updates the section list when a slide in a section is deleted', async () => {
    const buf = await build({ slides: texts('a', 'b', 'c'), sections: [[0, 1], [2]] })
    const r = await editPptx(buf, [{ op: 'delete_slide', slide: 2 }], noImages)
    const pres = await textOf(r.buffer, 'ppt/presentation.xml')
    expect(pres).toContain('<p14:sldId id="256"/></p14:sldIdLst>')
    expect(pres).not.toContain('id="257"')
    expect(pres).toContain('<p14:sldId id="258"/>')
  })

  it('refuses a slide that a custom show lists', async () => {
    const buf = await build({ slides: texts('a', 'b', 'c'), custShow: { name: 'Board "cut"', slides: [0, 2] } })
    const e = await refusal(buf, [{ op: 'delete_slide', slide: 3 }])
    expect(e.message).toMatch(/part of a custom show/)
    expect(e.data).toEqual(['Board "cut"'])
    const ok = await editPptx(buf, [{ op: 'delete_slide', slide: 2 }], noImages)
    expect((await deckText(ok.buffer)).length).toBe(2)
  })

  it('refuses a slide another slide links to, and allows it once the linking slide is gone', async () => {
    const link = `<a:r><a:rPr lang="en-US"><a:hlinkClick r:id="rId5" action="ppaction://hlinksldjump"/></a:rPr><a:t>jump</a:t></a:r>`
    const buf = await build({
      slides: [{ shapes: shape(10, para(link)), rels: [{ id: 'rId5', type: 'slide', target: 'slide3.xml' }] }, { shapes: shape(11, para(run('b'))) }, { shapes: shape(12, para(run('target'))) }]
    })
    const e = await refusal(buf, [{ op: 'delete_slide', slide: 3 }])
    expect(e.message).toMatch(/slide 1 links to slide 3/)
    const r = await editPptx(buf, [{ op: 'delete_slide', slide: 1 }, { op: 'delete_slide', slide: 2 }], noImages)
    expect((await deckText(r.buffer)).map((s) => s.split('\n')[1])).toEqual(['b'])
  })

  it('refuses a slide that a non-slide part refers to', async () => {
    const buf = await build({
      slides: texts('a', 'b'),
      extra: { 'ppt/tags/tag1.xml': '<t/>' },
      extraOverrides: { 'ppt/tags/tag1.xml': 'application/vnd.openxmlformats-officedocument.presentationml.tags+xml' }
    })
    const z = await JSZip.loadAsync(buf)
    z.file('ppt/tags/_rels/tag1.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/slide" Target="../slides/slide2.xml"/></Relationships>`)
    z.file('ppt/_rels/presentation.xml.rels', (await z.file('ppt/_rels/presentation.xml.rels')!.async('string')).replace('</Relationships>', `<Relationship Id="rId50" Type="${R}/tags" Target="tags/tag1.xml"/></Relationships>`))
    const e = await refusal(await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), [{ op: 'delete_slide', slide: 2 }])
    expect(e.message).toMatch(/another part of the deck \(named below\) refers to slide 2/)
    expect(e.data).toEqual(['ppt/tags/tag1.xml'])
  })
})

// ---------- set_notes ----------

describe('editPptx set_notes', () => {
  it('replaces existing notes, keeps the notes page structure and handles several lines', async () => {
    const buf = await build({ slides: [{ shapes: shape(10, para(run('One'))), notes: 'old\nlines' }, { shapes: shape(11, para(run('Two'))), notes: 'keep me' }] })
    const r = await editPptx(buf, [{ op: 'set_notes', slide: 1, notes: 'new one\r\n\nnew three' }], noImages)
    expect(r.summary).toEqual(['Set the notes of slide 1 (3 lines).'])
    const t = await deckText(r.buffer)
    expect(t[0]).toContain('Speaker notes: new one\n\nnew three')
    expect(t[1]).toContain('Speaker notes: keep me')
    const xml = await textOf(r.buffer, 'ppt/notesSlides/notesSlide1.xml')
    expect(xml).toContain('<p:ph type="sldImg"/>')
    expect(xml).not.toContain('old')
    const before = await parts(buf)
    const after = await parts(r.buffer)
    for (const n of before.names) if (n !== 'ppt/notesSlides/notesSlide1.xml') expect(after.data.get(n)!.equals(before.data.get(n)!), n).toBe(true)
  })

  it('clears notes with an empty string', async () => {
    const buf = await build({ slides: [{ shapes: shape(10, para(run('One'))), notes: 'old' }] })
    const r = await editPptx(buf, [{ op: 'set_notes', slide: 1, notes: '' }], noImages)
    expect(r.summary).toEqual(['Cleared the notes of slide 1.'])
    expect((await deckText(r.buffer))[0]).not.toContain('Speaker notes')
  })

  it('creates a notes page when the deck has a notes master, and does nothing when clearing none', async () => {
    const buf = await build({ slides: [{ shapes: shape(10, para(run('One'))), notes: 'has' }, { shapes: shape(11, para(run('Two'))) }] })
    const r = await editPptx(buf, [{ op: 'set_notes', slide: 2, notes: 'created' }], noImages)
    expect((await deckText(r.buffer))[1]).toContain('Speaker notes: created')
    const { names, data } = await parts(r.buffer)
    expect(names).toContain('ppt/notesSlides/notesSlide2.xml')
    expect(data.get('ppt/slides/_rels/slide2.xml.rels')!.toString('utf8')).toContain('Target="../notesSlides/notesSlide2.xml"')
    expect(data.get('[Content_Types].xml')!.toString('utf8')).toContain('/ppt/notesSlides/notesSlide2.xml')
    const clear = await editPptx(buf, [{ op: 'set_notes', slide: 2, notes: '' }], noImages)
    expect(clear.summary).toEqual(['Slide 2 has no notes, so there was nothing to clear.'])
    expect(sha(clear.buffer.length ? (await parts(clear.buffer)).data.get('ppt/slides/slide2.xml')! : Buffer.alloc(0))).toBe(sha((await parts(buf)).data.get('ppt/slides/slide2.xml')!))
  })

  it('refuses to create notes in a deck with no notes master', async () => {
    const buf = await build({ slides: texts('a') })
    expect((await refusal(buf, [{ op: 'set_notes', slide: 1, notes: 'x' }])).message).toMatch(/no notes master, so speaker notes cannot be added/)
    // renderDeck decks without any notes have none either
    const made = await deckOf({ slides: [{ layout: 'blank', title: 'x' }] })
    expect((await refusal(made, [{ op: 'set_notes', slide: 1, notes: 'x' }])).message).toMatch(/no notes master/)
  })

  it('works on a renderDeck deck that already has notes', async () => {
    const made = await deckOf({ slides: [{ layout: 'content', title: 'A', notes: 'old' }, { layout: 'content', title: 'B' }] })
    const r = await editPptx(made, [{ op: 'set_notes', slide: 2, notes: 'on b' }, { op: 'set_notes', slide: 1, notes: 'on a' }], noImages)
    const t = await deckText(r.buffer)
    expect(t[0]).toContain('Speaker notes: on a')
    expect(t[1]).toContain('Speaker notes: on b')
  })

  it('writes notes as literal text, and enforces the length and character rules', async () => {
    const buf = await build({ slides: [{ shapes: shape(10, para(run('One'))), notes: 'old' }] })
    const evil = '</a:t></a:r></a:p></p:txBody><p:sp/>&amp;'
    const r = await editPptx(buf, [{ op: 'set_notes', slide: 1, notes: evil }], noImages)
    expect((await deckText(r.buffer))[0]).toContain(`Speaker notes: ${evil}`)
    expect((await refusal(buf, [{ op: 'set_notes', slide: 1, notes: 'x'.repeat(EDIT_DOCUMENT_TEXT_MAX_CHARS + 1) }])).message).toMatch(/notes is longer than 32768/)
    expect((await refusal(buf, [{ op: 'set_notes', slide: 1, notes: 'a\u0001' }])).message).toMatch(/hidden character/)
    expect((await refusal(buf, [{ op: 'set_notes', slide: 4, notes: 'a' }])).message).toMatch(/slide must be a whole number from 1 to 1/)
    expect((await refusal(buf, [{ op: 'set_notes', slide: 1, notes: 7 }])).message).toMatch(/notes must be text/)
  })

  it('refuses a notes page with no notes text box', async () => {
    const buf = await build({ slides: [{ shapes: shape(10, para(run('One'))), notes: 'old' }] })
    const z = await JSZip.loadAsync(buf)
    z.file('ppt/notesSlides/notesSlide1.xml', (await z.file('ppt/notesSlides/notesSlide1.xml')!.async('string')).replace('type="body"', 'type="dt"'))
    const e = await refusal(await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), [{ op: 'set_notes', slide: 1, notes: 'x' }])
    expect(e.message).toMatch(/has no notes text box to fill/)
  })
})

describe('editPptx signatures and hostile part names', () => {
  it('refuses a digitally signed deck (signature part or origin relationship) before editing', async () => {
    const MSG = 'This deck is digitally signed; editing it would break the signature. Ask the user to remove the signature or edit it in PowerPoint.'
    const signedPart = await build({ slides: texts('Alpha'), extra: { '_xmlsignatures/sig1.xml': '<Signature/>' } })
    expect((await refusal(signedPart, [replace('Alpha', 'Beta')])).message).toBe(MSG)
    const z = await JSZip.loadAsync(await build({ slides: texts('Alpha') }))
    z.file(
      '_rels/.rels',
      `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin" Target="_xmlsignatures/origin.sigs"/></Relationships>`
    )
    expect((await refusal(await z.generateAsync({ type: 'nodebuffer' }), [replace('Alpha', 'Beta')])).message).toBe(MSG)
    const ok = await editPptx(await build({ slides: texts('Alpha') }), [replace('Alpha', 'Beta')], noImages)
    expect(ok.summary.length).toBe(1)
  })

  it('escapes a layout part name holding quotes and angle brackets in the new slide relationships', async () => {
    const z = await JSZip.loadAsync(await build({ slides: texts('Alpha') }))
    const moves = [
      ['ppt/slideLayouts/slideLayout2.xml', 'ppt/slideLayouts/a"b<c&d.xml'],
      ['ppt/slideLayouts/_rels/slideLayout2.xml.rels', 'ppt/slideLayouts/_rels/a"b<c&d.xml.rels']
    ]
    for (const [from, to] of moves) {
      z.file(to, await z.file(from)!.async('nodebuffer'))
      z.remove(from)
    }
    const masterRels = 'ppt/slideMasters/_rels/slideMaster1.xml.rels'
    z.file(masterRels, (await z.file(masterRels)!.async('string')).replace('slideLayout2.xml', 'a&quot;b&lt;c&amp;d.xml'))
    z.file('[Content_Types].xml', (await z.file('[Content_Types].xml')!.async('string')).replace('slideLayout2.xml', 'a&quot;b&lt;c&amp;d.xml'))
    const r = await editPptx(await z.generateAsync({ type: 'nodebuffer' }), [append([{ layout: 'content', title: 'New', bullets: [{ text: 'x' }] }])], noImages)
    const out = await JSZip.loadAsync(r.buffer)
    let found = false
    for (const n of Object.keys(out.files).filter((k) => /^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/.test(k))) {
      const xml = await out.file(n)!.async('string')
      parseXml(xml)
      if (xml.includes('a&quot;b&lt;c&amp;d.xml')) found = true
      expect(xml).not.toContain('a"b<c')
    }
    expect(found).toBe(true)
  })
})
