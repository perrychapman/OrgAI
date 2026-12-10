import { createHash } from 'node:crypto'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import type { SlideDeckInput } from '@shared/types'
import { OUTPUT_PPTX_MAX_SLIDES } from '@shared/types'
import { EditRefusal } from './editCommon'
import type { DeckImageReader } from './pptxWrite'
import { previewPptxBuffer } from './pptxPreview'
import { pptxFromTemplate } from './pptxTemplate'
import { buildRealDeck, LAYOUT_NAMES, MASTER_BODY, OLD_NOTES, PNG_1X1, SLIDE_TEXTS } from './pptxTestDeck'
import { documentText } from './readDocument'
import { slideText } from './readText'
import { parseXml } from './xmlLite'
import { zipInfo, zipVerifyEntries } from './zipGuard'

const noImages: DeckImageReader = {
  read(path) {
    throw new Error(`The image ${path} is not a file OrgAI can use.`)
  }
}
const png = (w: number, h: number): Buffer => {
  const b = Buffer.alloc(40)
  PNG_1X1.copy(b, 0, 0, 24)
  b.writeUInt32BE(w, 16)
  b.writeUInt32BE(h, 20)
  return b
}

async function parts(buf: Buffer): Promise<{ names: string[]; data: Map<string, Buffer> }> {
  const zip = await JSZip.loadAsync(buf)
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir)
  const data = new Map<string, Buffer>()
  for (const n of names) data.set(n, await (zip.file(n) as JSZip.JSZipObject).async('nodebuffer'))
  return { names, data }
}
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

const DECK: SlideDeckInput = {
  slides: [
    { layout: 'title', title: 'Fresh Plan', subtitle: 'Prepared for the board', notes: 'Open warmly' },
    { layout: 'content', title: 'Goals', bullets: [{ text: 'Grow revenue' }, { text: 'Cut costs', level: 1 }] },
    { layout: 'section', title: 'Appendix', subtitle: 'Numbers' }
  ]
}

const refusal = async (template: Buffer, deck: unknown, images: DeckImageReader = noImages): Promise<EditRefusal> => {
  try {
    await pptxFromTemplate(template, deck as SlideDeckInput, images)
  } catch (e) {
    expect(e).toBeInstanceOf(EditRefusal)
    return e as EditRefusal
  }
  throw new Error('expected a refusal')
}

describe('pptxFromTemplate', () => {
  it('keeps the template masters, layouts, theme, notes master and slide size byte for byte, and builds the new slides through its layouts', async () => {
    const template = await buildRealDeck()
    const r = await pptxFromTemplate(template, DECK, noImages)
    const before = await parts(template)
    const after = await parts(r.buffer)
    for (const n of before.names.filter((x) => /^ppt\/(slideMasters|slideLayouts|theme|notesMasters|media\/logo)/.test(x))) {
      expect(after.data.get(n)?.equals(before.data.get(n)!), n).toBe(true)
    }
    const pres = after.data.get('ppt/presentation.xml')!.toString('utf8')
    expect(pres).toContain('<p:sldSz cx="12192000" cy="6858000"/>')
    expect(pres).toContain('<p:notesMasterIdLst>')
    const p = await previewPptxBuffer(r.buffer)
    if (p.kind !== 'slides') throw new Error('no preview')
    expect(p.slides.map((s) => s.title)).toEqual(['Fresh Plan', 'Goals', 'Appendix'])
    // positions and fonts come from the template's layouts
    const goals = p.slides[1].shapes.find((s) => s.type === 'text' && s.paragraphs[0].runs[0].text === 'Grow revenue')!
    expect(Math.abs(goals.x - MASTER_BODY.x / 12192000)).toBeLessThan(0.002)
    expect(slideText(p.slides[0])).toContain('Speaker notes: Open warmly')
    for (const n of [1, 2, 3]) {
      const rels = after.data.get(`ppt/slides/_rels/slide${n + 2}.xml.rels`)!.toString('utf8')
      expect(rels).toContain(`slideLayouts/slideLayout${[1, 2, 3][n - 1]}.xml`)
    }
    const d = await documentText(r.buffer, { read: 'zip' } as never, {}, r.buffer.length)
    expect('text' in d && d.text).toContain('Grow revenue')
    expect(zipInfo(r.buffer).problem).toBeFalsy()
    expect(zipVerifyEntries(r.buffer)).toBeFalsy()
    for (const n of after.names.filter((x) => x.endsWith('.xml') || x.endsWith('.rels'))) parseXml(after.data.get(n)!.toString('utf8'))
  })

  it('leaks nothing of the template slides: no text, notes, comments, media, authors, thumbnail or custom show', async () => {
    const template = await buildRealDeck({ sections: true, custShow: true })
    const r = await pptxFromTemplate(template, DECK, noImages)
    const { names, data } = await parts(r.buffer)
    const all = [...data.entries()].filter(([n]) => !n.startsWith('ppt/media/') && !n.endsWith('.jpeg')).map(([, b]) => b.toString('utf8')).join('\n')
    for (const t of [...SLIDE_TEXTS, ...OLD_NOTES, 'Jane Reviewer', 'Old reviewer comment', 'Board Cut', 'Intro', 'Old chart', 'https://example.test/old', 'https://example.test/note']) expect(all, t).not.toContain(t)
    expect(names).not.toContain('ppt/commentAuthors.xml')
    expect(names).not.toContain('ppt/comments/comment1.xml')
    expect(names).not.toContain('ppt/media/oldchart.png')
    expect(names).not.toContain('docProps/thumbnail.jpeg')
    expect(names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toEqual(['ppt/slides/slide3.xml', 'ppt/slides/slide4.xml', 'ppt/slides/slide5.xml'])
    // the old notes pages are gone; the one new notes page is fresh
    expect(names.filter((n) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n))).toEqual(['ppt/notesSlides/notesSlide3.xml'])
    for (const [n, b] of data) if (/\.(jpeg|png)$/.test(n)) expect(b.toString('latin1')).not.toContain('OLDCHARTMARKER')
    expect(data.get('[Content_Types].xml')!.toString('utf8')).not.toMatch(/comment|oldchart|notesSlide1|notesSlide2|slide1\.xml|slide2\.xml/)
    const rootRels = data.get('_rels/.rels')!.toString('utf8')
    expect(rootRels).not.toContain('thumbnail')
    const presRels = data.get('ppt/_rels/presentation.xml.rels')!.toString('utf8')
    expect(presRels).not.toMatch(/commentAuthors|slides\/slide1\.xml|slides\/slide2\.xml/)
    const pres = data.get('ppt/presentation.xml')!.toString('utf8')
    expect(pres).not.toMatch(/custShow|sectionLst/)
    expect(pres).toContain('<p:sldId id="256" r:id=')
  })

  it('drops the old slide titles from app.xml and sets the new counts, leaving core properties alone', async () => {
    const template = await buildRealDeck()
    const r = await pptxFromTemplate(template, DECK, noImages)
    const { data } = await parts(r.buffer)
    const app = data.get('docProps/app.xml')!.toString('utf8')
    expect(app).toContain('<Slides>3</Slides>')
    expect(app).toContain('<Notes>1</Notes>')
    expect(app).toContain('<HiddenSlides>0</HiddenSlides>')
    expect(app).not.toContain(SLIDE_TEXTS[0])
    expect(app).not.toContain(SLIDE_TEXTS[2])
    // fonts and theme entries stay; the slide titles are exactly the new ones
    expect(app).toContain('<vt:vector size="6" baseType="lpstr"><vt:lpstr>Georgia</vt:lpstr><vt:lpstr>Verdana</vt:lpstr><vt:lpstr>Corporate</vt:lpstr><vt:lpstr>Fresh Plan</vt:lpstr><vt:lpstr>Goals</vt:lpstr><vt:lpstr>Appendix</vt:lpstr></vt:vector>')
    expect(app).toContain('<vt:lpstr>Slide Titles</vt:lpstr></vt:variant><vt:variant><vt:i4>3</vt:i4>')
    expect(app).toContain('<Company>Acme Corp</Company>')
    expect(data.get('docProps/core.xml')!.equals((await parts(template)).data.get('docProps/core.xml')!)).toBe(true)
  })

  it('removes both title vectors when app.xml is not shaped as Office writes it', async () => {
    const z = await JSZip.loadAsync(await buildRealDeck())
    const app = (await z.file('docProps/app.xml')!.async('string')).replace('<vt:i4>2</vt:i4></vt:variant></vt:vector></HeadingPairs>', '<vt:i4>7</vt:i4></vt:variant></vt:vector></HeadingPairs>')
    z.file('docProps/app.xml', app)
    const r = await pptxFromTemplate(await z.generateAsync({ type: 'nodebuffer' }), DECK, noImages)
    const out = (await parts(r.buffer)).data.get('docProps/app.xml')!.toString('utf8')
    expect(out).not.toMatch(/HeadingPairs|TitlesOfParts|Old Goals/)
    expect(out).toContain('<Slides>3</Slides>')
    parseXml(out)
  })

  it('does not change the template bytes it was given', async () => {
    const template = await buildRealDeck()
    const copy = Buffer.from(template)
    await pptxFromTemplate(template, DECK, noImages)
    expect(sha(template)).toBe(sha(copy))
  })

  it('reports the layouts used, what was kept and what was removed (as notes)', async () => {
    const r = await pptxFromTemplate(await buildRealDeck(), DECK, noImages)
    const notes = r.notes.join('\n')
    expect(notes).toMatch(/Built from the template: its 1 slide master, 7 layouts, theme \(fonts and colours\), notes master and slide size \(960 x 540 points\) were kept; its 2 own slides were removed \(with 2 notes pages, 2 comment parts, 1 media file, 1 other part\)\./)
    expect(notes).toContain('"Title Slide" for slide 1')
    expect(notes).toContain('"Title and Content" for slide 2')
    expect(notes).toContain('"Section Header" for slide 3')
    expect(notes).toMatch(/Also removed from the template because they describe its old slides: comment authors, the preview thumbnail\./)
  })

  it('uses layoutName, refuses a missing one listing the template names as data, and says size and theme are not used', async () => {
    const template = await buildRealDeck()
    const named = await pptxFromTemplate(template, { size: '4:3', theme: { accent: '#112233' }, slides: [{ layout: 'two-content', layoutName: 'two content', title: 'Pair', left: [{ type: 'body', text: 'L' }], right: [{ type: 'body', text: 'R' }] }] }, noImages)
    expect(named.notes.join(' ')).toContain('"Two Content" for slide 1')
    expect(named.notes.join(' ')).toMatch(/size and theme settings were not used/)
    expect((await parts(named.buffer)).data.get('ppt/presentation.xml')!.toString('utf8')).toContain('<p:sldSz cx="12192000" cy="6858000"/>')
    const e = await refusal(template, { slides: [{ layout: 'content', layoutName: 'Missing', title: 'x' }] })
    expect(e.message).toBe("Slide 1 names a layout this deck does not have. The deck's layout names are listed below; use one of them exactly, or leave layoutName out and OrgAI picks a layout for the slide.")
    expect(e.data).toEqual(LAYOUT_NAMES)
  })

  it('refuses a bad deck with produce_output sentences, and strict, note-less or layout-less templates', async () => {
    const template = await buildRealDeck()
    expect((await refusal(template, null)).message).toBe('The deck must be an object with a slides list.')
    expect((await refusal(template, { slides: [] })).message).toBe('A deck needs at least one slide.')
    expect((await refusal(template, { slides: Array.from({ length: OUTPUT_PPTX_MAX_SLIDES + 1 }, () => ({ layout: 'blank' })) })).message).toBe(`A deck can have at most ${OUTPUT_PPTX_MAX_SLIDES} slides.`)
    expect((await refusal(template, { slides: [{ layout: 'wide' }] })).message).toMatch(/^Slide 1 has an unknown layout/)
    expect((await refusal(template, { slides: [{ layout: 'content', title: 'a‮b' }] })).message).toMatch(/hidden character/)
    expect((await refusal(template, { slides: [{ layout: 'content', image: { path: 'x.png', alt: 'x' } }] })).message).toMatch(/is not a file OrgAI can use/)
    const noNotes = await buildRealDeck({ noNotes: true })
    expect((await refusal(noNotes, { slides: [{ layout: 'content', title: 'a', notes: 'say' }] })).message).toBe('This template has no notes master, so speaker notes cannot be added. Leave the notes out (the user can add them in PowerPoint) or choose another template.')
    expect((await pptxFromTemplate(noNotes, { slides: [{ layout: 'content', title: 'a' }] }, noImages)).buffer.length).toBeGreaterThan(0)
    const strict = await JSZip.loadAsync(template)
    strict.file('ppt/presentation.xml', (await strict.file('ppt/presentation.xml')!.async('string')).replace('xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"', 'xmlns:p="http://purl.oclc.org/ooxml/presentationml/main"'))
    expect((await refusal(await strict.generateAsync({ type: 'nodebuffer' }), DECK)).message).toMatch(/uses the strict Office namespaces/)
    const bare = await JSZip.loadAsync(template)
    bare.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>')
    expect((await refusal(await bare.generateAsync({ type: 'nodebuffer' }), DECK)).message).toBe('This template has no slide layouts, so slides cannot be built from it.')
  })

  it('refuses a template whose master links to one of its slides, naming the part as data, and builds nothing', async () => {
    const template = await buildRealDeck({ masterLinksSlide2: true })
    const e = await refusal(template, DECK)
    expect(e.message).toMatch(/links to one of its own slides, so the slides could not be removed cleanly/)
    expect(e.data).toEqual(['ppt/slides/slide2.xml'])
  })

  it('refuses a template whose presentation refers to a slide outside the slide list', async () => {
    const z = await JSZip.loadAsync(await buildRealDeck())
    z.file('ppt/presentation.xml', (await z.file('ppt/presentation.xml')!.async('string')).replace('<p:notesSz', '<p:photoAlbum r:id="rId4"/><p:notesSz'))
    const e = await refusal(await z.generateAsync({ type: 'nodebuffer' }), DECK)
    expect(e.message).toMatch(/refers to one of its own slides somewhere besides the slide list \(an element named photoAlbum\)/)
  })

  it('puts a template with two masters on the one its slides use, and builds images and tables into the template layouts', async () => {
    const template = await buildRealDeck({ secondMaster: true })
    const reader: DeckImageReader = { read: () => png(100, 100) }
    const r = await pptxFromTemplate(template, { slides: [{ layout: 'image', title: 'Look', image: { path: 'p.png', alt: 'p' } }, { layout: 'content', title: 'T', table: { rows: [['a', 'b']] } }] }, reader)
    const { data, names } = await parts(r.buffer)
    // master 1 (used by both old slides) wins; the second master and its layouts stay in the file
    expect(data.get('ppt/slides/_rels/slide3.xml.rels')!.toString('utf8')).toContain('slideLayouts/slideLayout5.xml')
    expect(data.get('ppt/slides/_rels/slide4.xml.rels')!.toString('utf8')).toContain('slideLayouts/slideLayout2.xml')
    expect(names).toContain('ppt/slideMasters/slideMaster2.xml')
    expect(names).toContain('ppt/slideLayouts/slideLayout107.xml')
    expect(names).toContain('ppt/media/image1.png')
    const p = await previewPptxBuffer(r.buffer)
    if (p.kind !== 'slides') throw new Error('no preview')
    expect(p.slides[0].shapes.some((s) => s.type === 'image')).toBe(true)
    expect(p.slides[1].shapes.some((s) => s.type === 'table')).toBe(true)
  })

  it('also removes a slide part the presentation relates to but does not list', async () => {
    const z = await JSZip.loadAsync(await buildRealDeck())
    z.file('ppt/slides/slide9.xml', (await z.file('ppt/slides/slide1.xml')!.async('string')).replace(SLIDE_TEXTS[0], 'Unlisted slide secret'))
    z.file('ppt/slides/_rels/slide9.xml.rels', await z.file('ppt/slides/_rels/slide1.xml.rels')!.async('string'))
    z.file('ppt/_rels/presentation.xml.rels', (await z.file('ppt/_rels/presentation.xml.rels')!.async('string')).replace('</Relationships>', '<Relationship Id="rId40" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide9.xml"/></Relationships>'))
    z.file('[Content_Types].xml', (await z.file('[Content_Types].xml')!.async('string')).replace('</Types>', '<Override PartName="/ppt/slides/slide9.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>'))
    const r = await pptxFromTemplate(await z.generateAsync({ type: 'nodebuffer' }), DECK, noImages)
    const { names, data } = await parts(r.buffer)
    expect([...data.values()].some((b) => b.toString('latin1').includes('Unlisted slide secret'))).toBe(false)
    expect(names).not.toContain('ppt/slides/slide9.xml')
    expect(names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(3)
  })

  it('a template with no slides at all still works', async () => {
    const z = await JSZip.loadAsync(await buildRealDeck())
    z.file('ppt/presentation.xml', (await z.file('ppt/presentation.xml')!.async('string')).replace(/<p:sldIdLst>.*<\/p:sldIdLst>/, '<p:sldIdLst/>'))
    const r = await pptxFromTemplate(await z.generateAsync({ type: 'nodebuffer' }), { slides: [{ layout: 'title', title: 'Only' }] }, noImages)
    const p = await previewPptxBuffer(r.buffer)
    if (p.kind !== 'slides') throw new Error('no preview')
    expect(p.slides.map((s) => s.title)).toEqual(['Only'])
  })
})
