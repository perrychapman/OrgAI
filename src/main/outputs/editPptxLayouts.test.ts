import { createHash } from 'node:crypto'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import type { SlideShape } from '@shared/types'
import { EditRefusal, type PptxEditOperation } from './editCommon'
import { editPptx } from './editPptx'
import type { DeckImageReader } from './pptxWrite'
import { previewPptxBuffer } from './pptxPreview'
import { buildRealDeck, LAYOUT_NAMES, MASTER_BODY, MASTER_TITLE, OLD_NOTES, PNG_1X1, SLIDE_TEXTS } from './pptxTestDeck'
import { documentText } from './readDocument'
import { slideText } from './readText'
import { parseXml } from './xmlLite'
import { zipInfo, zipVerifyEntries } from './zipGuard'

const SLIDE_W = 12192000
const SLIDE_H = 6858000

const png = (w: number, h: number): Buffer => {
  const b = Buffer.alloc(40)
  PNG_1X1.copy(b, 0, 0, 24)
  b.writeUInt32BE(w, 16)
  b.writeUInt32BE(h, 20)
  return b
}
const reader = (files: Record<string, Buffer>): DeckImageReader => ({
  read(path) {
    const b = files[path]
    if (!b) throw new Error(`The image ${path} is not a file OrgAI can use.`)
    return b
  }
})
const noImages = reader({})
const append = (slides: unknown[]): PptxEditOperation => ({ op: 'append_slides', slides }) as PptxEditOperation

async function parts(buf: Buffer): Promise<{ names: string[]; data: Map<string, Buffer> }> {
  const zip = await JSZip.loadAsync(buf)
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir)
  const data = new Map<string, Buffer>()
  for (const n of names) data.set(n, await (zip.file(n) as JSZip.JSZipObject).async('nodebuffer'))
  return { names, data }
}
const textOf = async (buf: Buffer, name: string): Promise<string> => (await parts(buf)).data.get(name)?.toString('utf8') ?? ''

async function slidesOf(buf: Buffer) {
  const p = await previewPptxBuffer(buf)
  if (p.kind !== 'slides') throw new Error(`no preview: ${p.kind === 'none' ? p.reason : p.kind}`)
  return p
}

/** The `p:cSld@name` of the layout slide n (1-based, by part name) is attached to. */
async function layoutNameOf(buf: Buffer, n: number): Promise<string> {
  const { data } = await parts(buf)
  const rels = data.get(`ppt/slides/_rels/slide${n}.xml.rels`)!.toString('utf8')
  const target = /Type="[^"]*\/slideLayout" Target="\.\.\/slideLayouts\/([^"]+)"/.exec(rels)![1]
  const xml = data.get(`ppt/slideLayouts/${target}`)!.toString('utf8')
  return /<p:cSld name="([^"]*)"/.exec(xml)![1]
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

const textShapes = (shapes: SlideShape[]): Extract<SlideShape, { type: 'text' }>[] => shapes.filter((s): s is Extract<SlideShape, { type: 'text' }> => s.type === 'text')
const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.002

describe('append_slides through the deck own layouts', () => {
  it('puts a title slide into the Title Slide layout with real placeholders and no position of their own', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [append([{ layout: 'title', title: 'New Plan', subtitle: 'Sub line' }])], noImages)
    expect(r.summary).toEqual(['Appended 1 slide (now slide 3; the deck has 3 slides).'])
    expect(await layoutNameOf(r.buffer, 3)).toBe('Title Slide')
    const xml = await textOf(r.buffer, 'ppt/slides/slide3.xml')
    expect(xml).toContain('<p:ph type="ctrTitle"/>')
    expect(xml).toContain('<p:ph type="subTitle" idx="1"/>')
    expect(xml).not.toMatch(/<p:spPr><a:xfrm/)
    expect(xml).not.toContain('sz="')
    expect(xml).toContain('<p:spPr/>')
    // position, font and size come from the layout and master: the preview resolves them
    const p = await slidesOf(r.buffer)
    expect(p.slides[2].title).toBe('New Plan')
    const t = textShapes(p.slides[2].shapes)
    expect(near(t[0].x, 1524000 / SLIDE_W)).toBe(true)
    expect(near(t[0].y, 1122363 / SLIDE_H)).toBe(true)
    expect(t[0].paragraphs[0].runs[0].sizePt).toBe(44)
    expect(near(t[1].y, 3602038 / SLIDE_H)).toBe(true)
    expect(r.notes.join(' ')).toContain('"Title Slide" for slide 3')
  })

  it('writes bullets as paragraphs with lvl and no bullet of their own, and body text without a bullet', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [append([{ layout: 'content', title: 'Risks', bullets: [{ text: 'Cost' }, { text: 'Time', level: 1 }, { text: 'Scope', level: 2 }], body: 'Plain words\nsecond line' }])], noImages)
    expect(await layoutNameOf(r.buffer, 3)).toBe('Title and Content')
    const xml = await textOf(r.buffer, 'ppt/slides/slide3.xml')
    expect(xml).toContain('<p:ph type="title"/>')
    expect(xml).toContain('<p:ph idx="1"/>')
    expect(xml).toContain('<a:p><a:pPr lvl="1"/><a:r>')
    expect(xml).toContain('<a:pPr lvl="2"/>')
    expect(xml).not.toMatch(/buChar|buFont|marL="3|<p:spPr><a:xfrm/)
    expect(xml).toContain('<a:pPr marL="0" indent="0"><a:buNone/></a:pPr><a:r><a:rPr lang="en-US" dirty="0"/><a:t>Plain words')
    const p = await slidesOf(r.buffer)
    const body = textShapes(p.slides[2].shapes).find((s) => s.paragraphs.some((x) => x.runs.some((y) => y.text === 'Cost')))!
    // the master's body box and bullets are inherited
    expect(near(body.x, MASTER_BODY.x / SLIDE_W)).toBe(true)
    expect(near(body.y, MASTER_BODY.y / SLIDE_H)).toBe(true)
    expect(body.paragraphs.map((x) => x.bullet)).toEqual(['disc', 'disc', 'disc', undefined, undefined])
    expect(body.paragraphs.map((x) => x.level ?? 0)).toEqual([0, 1, 2, 0, 0])
    expect(body.paragraphs[0].runs[0].sizePt).toBe(28)
    expect(body.paragraphs[1].runs[0].sizePt).toBe(24)
    const title = textShapes(p.slides[2].shapes).find((s) => s.paragraphs[0].runs[0].text === 'Risks')!
    expect(near(title.x, MASTER_TITLE.x / SLIDE_W)).toBe(true)
    expect(slideText(p.slides[2])).toContain('- Cost')
  })

  it('uses the Section Header layout for a section slide and fills its body placeholder with the subtitle', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [append([{ layout: 'section', title: 'Appendix', subtitle: 'Extra material' }])], noImages)
    expect(await layoutNameOf(r.buffer, 3)).toBe('Section Header')
    const xml = await textOf(r.buffer, 'ppt/slides/slide3.xml')
    expect(xml).toContain('<p:ph type="body" sz="quarter" idx="1"/>')
    expect((await slidesOf(r.buffer)).slides[2].title).toBe('Appendix')
    expect(slideText((await slidesOf(r.buffer)).slides[2])).toContain('Extra material')
  })

  it('uses Two Content for two columns, left and right in their own placeholders', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [append([{ layout: 'two-content', title: 'Compare', left: [{ type: 'bullets', bullets: [{ text: 'Left one' }] }], right: [{ type: 'body', text: 'Right words' }] }])], noImages)
    expect(await layoutNameOf(r.buffer, 3)).toBe('Two Content')
    const xml = await textOf(r.buffer, 'ppt/slides/slide3.xml')
    expect(xml).toContain('<p:ph sz="half" idx="1"/>')
    expect(xml).toContain('<p:ph sz="half" idx="2"/>')
    const t = textShapes((await slidesOf(r.buffer)).slides[2].shapes)
    const left = t.find((s) => s.paragraphs[0].runs[0].text === 'Left one')!
    const right = t.find((s) => s.paragraphs[0].runs[0].text === 'Right words')!
    expect(near(left.x, 838200 / SLIDE_W)).toBe(true)
    expect(near(right.x, 6172200 / SLIDE_W)).toBe(true)
  })

  it('puts an image into the picture placeholder (cropped to it) and its text into the caption placeholder', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [append([{ layout: 'image', title: 'Photo', body: 'A caption', image: { path: 'a.png', alt: 'A scene' } }])], reader({ 'a.png': png(200, 100) }))
    expect(await layoutNameOf(r.buffer, 3)).toBe('Picture with Caption')
    const { names, data } = await parts(r.buffer)
    const xml = data.get('ppt/slides/slide3.xml')!.toString('utf8')
    expect(xml).toContain('<p:pic>')
    expect(xml).toContain('<p:ph type="pic" idx="1"/>')
    expect(xml).toContain('<p:ph type="body" sz="half" idx="2"/>')
    // the 2:1 picture is wider than the 1.27:1 placeholder: cropped left and right, not stretched
    expect(xml).toMatch(/<a:srcRect l="\d+" r="\d+"\/>/)
    expect(names).toContain('ppt/media/image1.png')
    expect(data.get('ppt/slides/_rels/slide3.xml.rels')!.toString('utf8')).toContain('Target="../media/image1.png"')
    const p = await slidesOf(r.buffer)
    // the preview resolves the picture placeholder's box from the layout (pptxPreview.ts processPic)
    const pic = p.slides[2].shapes.find((s) => s.type === 'image')!
    expect(near(pic.x, 5183188 / SLIDE_W)).toBe(true)
    expect(near(pic.w, 6172200 / SLIDE_W)).toBe(true)
    expect(slideText(p.slides[2])).toContain('A caption')
  })

  it('shares the body placeholder with a table: text on top with its own position, the table below inside the body area', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [append([{ layout: 'content', title: 'Numbers', bullets: [{ text: 'Revenue grew' }], table: { rows: [['A', 'B'], ['1', '2']], header: true } }])], noImages)
    const xml = await textOf(r.buffer, 'ppt/slides/slide3.xml')
    expect(xml).toContain('<p:graphicFrame>')
    const p = await slidesOf(r.buffer)
    const shapes = p.slides[2].shapes
    const text = textShapes(shapes).find((s) => s.paragraphs[0].runs[0].text === 'Revenue grew')!
    const table = shapes.find((s) => s.type === 'table')!
    expect(near(text.x, MASTER_BODY.x / SLIDE_W)).toBe(true)
    // the table sits in the body area, under the text box
    expect(table.y).toBeGreaterThanOrEqual(text.y + text.h - 0.001)
    expect(table.y + table.h).toBeLessThanOrEqual((MASTER_BODY.y + MASTER_BODY.h) / SLIDE_H + 0.002)
    expect(table.x).toBeGreaterThanOrEqual(MASTER_BODY.x / SLIDE_W - 0.002)
    expect(slideText(p.slides[2])).toContain('1\t2')
  })

  it('positions a table-only slide at the body placeholder box and writes no empty placeholder', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [append([{ layout: 'content', title: 'Grid', table: { rows: [['x', 'y'], ['1', '2']] } }])], noImages)
    const xml = await textOf(r.buffer, 'ppt/slides/slide3.xml')
    expect(xml).not.toContain('<p:ph idx="1"/>')
    expect(xml).toContain(`<p:xfrm><a:off x="${MASTER_BODY.x}" y="${MASTER_BODY.y}"/>`)
    expect(slideText((await slidesOf(r.buffer)).slides[2])).toContain('1\t2')
  })

  it('lets layoutName pick a layout (case-insensitive) and fills what that layout has', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [append([{ layout: 'content', layoutName: 'section HEADER', title: 'Named', bullets: [{ text: 'one' }] }, { layout: 'content', layoutName: 'Title Only', title: 'No body here', bullets: [{ text: 'loose bullet' }] }])], noImages)
    expect(await layoutNameOf(r.buffer, 3)).toBe('Section Header')
    expect(await layoutNameOf(r.buffer, 4)).toBe('Title Only')
    const first = await textOf(r.buffer, 'ppt/slides/slide3.xml')
    expect(first).toContain('<p:ph type="body" sz="quarter" idx="1"/>')
    // a layout with no body placeholder: the title is a placeholder, the bullets a positioned text box
    const second = await textOf(r.buffer, 'ppt/slides/slide4.xml')
    expect(second).toContain('<p:ph type="title"/>')
    expect(second).toContain('txBox="1"')
    expect(slideText((await slidesOf(r.buffer)).slides[3])).toContain('loose bullet')
    expect(r.notes.join(' ')).toContain('"Section Header" for slide 3')
    expect(r.notes.join(' ')).toContain('"Title Only" for slide 4')
  })

  it('refuses a layoutName the deck lacks, listing the deck names as data, and writes nothing', async () => {
    const buf = await buildRealDeck()
    const e = await refusal(buf, [append([{ layout: 'content', title: 'fine' }, { layout: 'content', layoutName: 'Nope', title: 'x' }])])
    expect(e.message).toBe("operation 1 (append_slides): slide 2 names a layout this deck does not have. The deck's layout names are listed below; use one of them exactly, or leave layoutName out and OrgAI picks a layout for the slide.")
    expect(e.data).toEqual(LAYOUT_NAMES)
    expect(e.message).not.toContain('Nope')
  })

  it('refuses a malformed layoutName with the produce_output validation sentences', async () => {
    const buf = await buildRealDeck()
    const msg = async (layoutName: unknown): Promise<string> => (await refusal(buf, [append([{ layout: 'content', layoutName }])])).message
    expect(await msg(5)).toMatch(/Slide 1 layoutName must be text/)
    expect(await msg('   ')).toMatch(/Slide 1 layoutName is empty/)
    expect(await msg('x'.repeat(201))).toMatch(/Slide 1 layoutName is longer than 200 characters/)
    expect(await msg('a‮b')).toMatch(/hidden character/)
  })

  it('falls back to positioned shapes on the blank layout when no layout fits, and says so', async () => {
    const buf = await buildRealDeck({ dropLayouts: ['Title and Content', 'Title Only'] })
    const r = await editPptx(buf, [append([{ layout: 'content', title: 'Plain', bullets: [{ text: 'still here' }] }])], noImages)
    expect(await layoutNameOf(r.buffer, 3)).toBe('Blank')
    const xml = await textOf(r.buffer, 'ppt/slides/slide3.xml')
    expect(xml).toContain('txBox="1"')
    expect(xml).toContain('<a:buChar')
    expect(r.notes.join(' ')).toMatch(/Slide 3 fits none of the deck's layouts, so it uses the deck's blank layout/)
    expect(slideText((await slidesOf(r.buffer)).slides[2])).toContain('still here')
  })

  it('mixes layouts in one call and names each in the notes', async () => {
    const buf = await buildRealDeck({ dropLayouts: ['Section Header', 'Blank'] })
    const r = await editPptx(buf, [append([{ layout: 'content', title: 'A' }, { layout: 'section', title: 'B', subtitle: 'C' }, { layout: 'content', title: 'D' }])], noImages)
    expect(await layoutNameOf(r.buffer, 3)).toBe('Title and Content')
    // no Section Header and no Blank: the section slide takes the first layout of the first master, drawn as positioned shapes
    expect(await layoutNameOf(r.buffer, 4)).toBe('Title Slide')
    expect(await layoutNameOf(r.buffer, 5)).toBe('Title and Content')
    expect(r.notes.join(' ')).toContain('"Title and Content" for slides 3, 5')
    expect(r.notes.join(' ')).toMatch(/Slide 4 fits none of the deck's layouts and the deck has no blank layout/)
  })

  it('prefers the master most slides use and keeps the new slide on it', async () => {
    const buf = await buildRealDeck({ secondMaster: true })
    const r = await editPptx(buf, [append([{ layout: 'content', title: 'On master one' }])], noImages)
    const rels = await textOf(r.buffer, 'ppt/slides/_rels/slide3.xml.rels')
    expect(rels).toContain('Target="../slideLayouts/slideLayout2.xml"')
  })

  it('leaves every untouched part byte-identical and keeps the package valid', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [append([{ layout: 'content', title: 'T', bullets: [{ text: 'b' }], notes: 'say this' }])], noImages)
    const before = await parts(buf)
    const after = await parts(r.buffer)
    const changed = new Set(['ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', '[Content_Types].xml', 'docProps/app.xml'])
    for (const n of before.names) {
      if (changed.has(n)) continue
      expect(after.data.get(n)!.equals(before.data.get(n)!), n).toBe(true)
    }
    expect(zipInfo(r.buffer).problem).toBeFalsy()
    expect(zipVerifyEntries(r.buffer)).toBeFalsy()
    for (const n of after.names.filter((x) => x.endsWith('.xml') || x.endsWith('.rels'))) parseXml(after.data.get(n)!.toString('utf8'))
    // notes of the new slide exist and read back
    expect(slideText((await slidesOf(r.buffer)).slides[2])).toContain('Speaker notes: say this')
    const d = await documentText(r.buffer, { read: 'zip' } as never, {}, r.buffer.length)
    expect('text' in d && d.text).toContain('T')
  })

  it('writes agent text literally into placeholders', async () => {
    const evil = '</a:t></a:p><p:sp>&amp; "x"'
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [append([{ layout: 'content', title: evil, bullets: [{ text: evil }] }])], noImages)
    const xml = await textOf(r.buffer, 'ppt/slides/slide3.xml')
    expect(xml).not.toContain('</a:t></a:p><p:sp>&amp;')
    expect(slideText((await slidesOf(r.buffer)).slides[2])).toContain(evil)
  })
})

describe('docProps/app.xml counts', () => {
  it('follows append, notes and delete (titles are left as they were)', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [append([{ layout: 'content', title: 'T', notes: 'n' }, { layout: 'content', title: 'U' }])], noImages)
    let app = await textOf(r.buffer, 'docProps/app.xml')
    expect(app).toContain('<Slides>4</Slides>')
    expect(app).toContain('<Notes>3</Notes>')
    expect(app).toContain('<HiddenSlides>1</HiddenSlides>')
    expect(app).toContain(`<vt:lpstr>${SLIDE_TEXTS[0]}</vt:lpstr>`)
    const d = await editPptx(buf, [{ op: 'delete_slide', slide: 2 }], noImages)
    app = await textOf(d.buffer, 'docProps/app.xml')
    expect(app).toContain('<Slides>1</Slides>')
    expect(app).toContain('<Notes>1</Notes>')
    const n = await editPptx(d.buffer, [{ op: 'set_notes', slide: 1, notes: '' }, append([{ layout: 'blank', title: 'x' }])] as PptxEditOperation[], noImages)
    app = await textOf(n.buffer, 'docProps/app.xml')
    expect(app).toContain('<Slides>2</Slides>')
    expect(app).toContain('<Notes>1</Notes>')
  })

  it('does not touch app.xml for an edit that changes no slide list or notes', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [{ op: 'replace_text', find: 'Template Subtitle Text', replace: 'Other' }], noImages)
    expect((await parts(r.buffer)).data.get('docProps/app.xml')!.equals((await parts(buf)).data.get('docProps/app.xml')!)).toBe(true)
  })
})

describe('set_notes keeps the formatting of the old notes', () => {
  it('copies the first paragraph properties and the first run properties onto the new text, drops the link, keeps the rest', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [{ op: 'set_notes', slide: 2, notes: 'New first\nNew second\n\nNew fourth' }], noImages)
    const xml = await textOf(r.buffer, 'ppt/notesSlides/notesSlide2.xml')
    const body = /<p:ph type="body" idx="1"\/>[\s\S]*?<\/p:txBody>/.exec(xml)![0]
    const paras = body.match(/<a:p>[\s\S]*?<\/a:p>/g)!
    expect(paras).toHaveLength(4)
    for (const [i, p] of paras.entries()) {
      expect(p, `paragraph ${i + 1}`).toContain('<a:pPr algn="just"><a:lnSpc><a:spcPct val="120000"/></a:lnSpc></a:pPr>')
    }
    expect(paras[0]).toContain('<a:rPr lang="en-US" sz="1400" b="1" dirty="0"><a:solidFill><a:srgbClr val="1F3864"/></a:solidFill><a:latin typeface="Georgia"/></a:rPr><a:t>New first</a:t>')
    expect(paras[1]).toContain('sz="1400" b="1"')
    // an empty line keeps the formatting as end-of-paragraph properties
    expect(paras[2]).toContain('<a:endParaRPr lang="en-US" sz="1400" b="1" dirty="0">')
    expect(paras[2]).not.toContain('<a:r>')
    expect(body).not.toContain('hlinkClick')
    expect(body).not.toContain(OLD_NOTES[0])
    // the slide image and slide number placeholders of the notes page stay as they were
    expect(xml).toContain('<p:ph type="sldImg"/>')
    expect(xml).toContain('<p:ph type="sldNum" sz="quarter" idx="5"/>')
    expect(slideText((await slidesOf(r.buffer)).slides[1])).toContain('Speaker notes: New first\nNew second\n\nNew fourth')
    // nothing but the notes page changed (the app.xml counts did not change either)
    const before = await parts(buf)
    const after = await parts(r.buffer)
    for (const n of before.names) if (n !== 'ppt/notesSlides/notesSlide2.xml') expect(after.data.get(n)!.equals(before.data.get(n)!), n).toBe(true)
  })

  it('clears to one empty paragraph that keeps the old formatting', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [{ op: 'set_notes', slide: 2, notes: '' }], noImages)
    const xml = await textOf(r.buffer, 'ppt/notesSlides/notesSlide2.xml')
    expect(xml).toContain('<a:p><a:pPr algn="just">')
    expect(xml).toContain('<a:endParaRPr lang="en-US" sz="1400" b="1" dirty="0">')
    expect(xml).not.toContain(OLD_NOTES[1])
    expect(slideText((await slidesOf(r.buffer)).slides[1])).not.toContain('Speaker notes')
  })
})

describe('delete_slide on a deck with real layouts', () => {
  it('still removes the slide notes, comments and media only that slide used', async () => {
    const buf = await buildRealDeck()
    const r = await editPptx(buf, [{ op: 'delete_slide', slide: 2 }], noImages)
    const { names } = await parts(r.buffer)
    expect(names).not.toContain('ppt/slides/slide2.xml')
    expect(names).not.toContain('ppt/notesSlides/notesSlide2.xml')
    expect(names).not.toContain('ppt/comments/comment1.xml')
    expect(names).not.toContain('ppt/media/oldchart.png')
    // shared with the master: stays
    expect(names).toContain('ppt/media/logo.png')
    expect(names).toContain('ppt/slideLayouts/slideLayout2.xml')
    const h = createHash('sha256')
    h.update(await textOf(r.buffer, 'ppt/slides/slide1.xml'))
    expect(h.digest('hex')).toBe(createHash('sha256').update(await textOf(buf, 'ppt/slides/slide1.xml')).digest('hex'))
  })
})
