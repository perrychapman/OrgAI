import { describe, expect, it } from 'vitest'
import { assign, findLayoutByName, layoutNames, pickLayout, rankLayout, readLayout, readMaster, type LayoutInfo, type PhSlot } from './pptxLayouts'
import type { NSlide } from './pptxWrite'

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const xf = (x: number, y: number, w: number, h: number): string => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`
const sp = (tag: string, geometry = ''): string => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="s"/><p:cNvSpPr/><p:nvPr>${tag}</p:nvPr></p:nvSpPr><p:spPr>${geometry}</p:spPr></p:sp>`
const layoutXml = (name: string, type: string | undefined, shapes: string): string =>
  `<p:sldLayout ${NS}${type !== undefined ? ` type="${type}"` : ''}><p:cSld name="${name}"><p:spTree>${shapes}</p:spTree></p:cSld></p:sldLayout>`
const masterXml = `<p:sldMaster ${NS}><p:cSld><p:spTree>${sp('<p:ph type="title"/>', xf(10, 20, 300, 40))}${sp('<p:ph type="body" idx="1"/>', xf(10, 80, 300, 200))}${sp('<p:ph type="dt" idx="10"/>')}</p:spTree></p:cSld></p:sldMaster>`

const master = readMaster(masterXml)
let order = 0
const make = (name: string, type: string | undefined, shapes: string, m = 'ppt/slideMasters/slideMaster1.xml'): LayoutInfo => {
  const l = readLayout(`ppt/slideLayouts/${name.replace(/\W/g, '')}.xml`, m, layoutXml(name, type, shapes), master, order++)
  if (!l) throw new Error('layout did not parse')
  return l
}
const slide = (s: Partial<NSlide> & { layout: NSlide['layout'] }): NSlide => ({ main: [], left: [], right: [], ...s })
const bullets = (n = 1): NSlide['main'] => [{ type: 'bullets', items: Array.from({ length: n }, () => ({ text: 'b', level: 0 as const })) }]

const TITLE = sp('<p:ph type="ctrTitle"/>', xf(1, 2, 3, 4)) + sp('<p:ph type="subTitle" idx="1"/>', xf(5, 6, 7, 8))
const OBJ = sp('<p:ph type="title"/>') + sp('<p:ph idx="1"/>')

describe('readMaster / readLayout', () => {
  it('reads the master boxes, names, types and placeholder attributes, and resolves a missing box from the master', () => {
    expect(master).toEqual({ title: { x: 10, y: 20, w: 300, h: 40 }, body: { x: 10, y: 80, w: 300, h: 200 } })
    const l = make('Title and Content', 'obj', OBJ + sp('<p:ph type="body" sz="quarter" orient="horz" idx="13"/>', xf(1, 1, 1, 1)) + sp('<p:ph type="sldNum" idx="12"/>'))
    expect(l.name).toBe('Title and Content')
    expect(l.type).toBe('obj')
    expect(l.slots.map((s) => s.role)).toEqual(['title', 'obj', 'body', 'footer'])
    expect(l.slots[0].box).toEqual({ x: 10, y: 20, w: 300, h: 40 })
    expect(l.slots[1].box).toEqual({ x: 10, y: 80, w: 300, h: 200 })
    expect(l.slots[2]).toMatchObject({ type: 'body', sz: 'quarter', orient: 'horz', idx: '13', box: { x: 1, y: 1, w: 1, h: 1 } })
    expect(l.slots[3].box).toBeNull()
  })

  it('treats anything that is not a readable layout as no layout, and ignores hostile numbers', () => {
    expect(readLayout('p', 'm', '<p:sldMaster/>', master, 0)).toBeNull()
    expect(readLayout('p', 'm', '<p:sldLayout><oops>', master, 0)).toBeNull()
    expect(readLayout('p', 'm', '<!DOCTYPE x><p:sldLayout/>', master, 0)).toBeNull()
    expect(readMaster('not xml')).toBeNull()
    const l = make('Odd', 'obj', sp('<p:ph idx="1"/>', xf(-5, 1e15 as number, 3, 4)))
    expect(l.slots[0].box).toEqual(master!.body)
    const huge = make('Huge', undefined, sp('<p:ph idx="1"/>', '<a:xfrm><a:off x="1" y="1"/><a:ext cx="0" cy="5"/></a:xfrm>'))
    expect(huge.slots[0].box).toEqual(master!.body)
  })
})

describe('layout choice', () => {
  const titleL = make('Title Slide', 'title', TITLE)
  const objL = make('Title and Content', 'obj', OBJ)
  const secL = make('Section Header', 'secHead', sp('<p:ph type="title"/>') + sp('<p:ph type="body" idx="1"/>'))
  const twoL = make('Two Content', 'twoObj', sp('<p:ph type="title"/>') + sp('<p:ph sz="half" idx="2"/>', xf(500, 80, 200, 200)) + sp('<p:ph sz="half" idx="1"/>', xf(10, 80, 200, 200)))
  const picL = make('Picture', 'picTx', sp('<p:ph type="title"/>') + sp('<p:ph type="pic" idx="1"/>', xf(1, 1, 1, 1)) + sp('<p:ph type="body" idx="2"/>', xf(2, 2, 2, 2)))
  const onlyL = make('Title Only', 'titleOnly', sp('<p:ph type="title"/>'))
  const blankL = make('Blank', 'blank', '')
  const all = [titleL, objL, secL, twoL, picL, onlyL, blankL]
  const masters = ['ppt/slideMasters/slideMaster1.xml']
  const pick = (s: NSlide, ls = all): string | null => pickLayout(s, ls, masters)?.layout.name ?? null

  it('maps each slide kind to the layout of its type', () => {
    expect(pick(slide({ layout: 'title', title: 'T', subtitle: 'S' }))).toBe('Title Slide')
    expect(pick(slide({ layout: 'section', title: 'T', subtitle: 'S' }))).toBe('Section Header')
    expect(pick(slide({ layout: 'content', title: 'T', main: bullets() }))).toBe('Title and Content')
    expect(pick(slide({ layout: 'two-content', title: 'T', left: bullets(), right: bullets() }))).toBe('Two Content')
    expect(pick(slide({ layout: 'image', title: 'T' }))).toBe('Picture')
    expect(pick(slide({ layout: 'blank' }))).toBe('Blank')
    expect(pick(slide({ layout: 'blank', title: 'T' }))).toBe('Title Only')
  })

  it('needs a place for every part: no subtitle placeholder, no body, no title means that layout is skipped', () => {
    expect(pick(slide({ layout: 'title', title: 'T', subtitle: 'S' }), [objL, blankL])).toBeNull()
    expect(pick(slide({ layout: 'content', title: 'T', main: bullets() }), [onlyL, blankL])).toBeNull()
    expect(pick(slide({ layout: 'content', title: 'T' }), [onlyL])).toBe('Title Only')
    expect(pick(slide({ layout: 'content', title: 'T', subtitle: 'S' }), [onlyL])).toBeNull()
    expect(pick(slide({ layout: 'content', title: 'T', main: [{ type: 'table', rows: [['a']], header: false }] }), [blankL])).toBeNull()
    expect(pick(slide({ layout: 'two-content', title: 'T' }), [objL])).toBeNull()
    // title and secHead layouts are never used for other kinds
    expect(pick(slide({ layout: 'content', title: 'T' }), [titleL, secL])).toBeNull()
  })

  it('a table or an image needs no placeholder of its own', () => {
    expect(pick(slide({ layout: 'content', title: 'T', main: [{ type: 'table', rows: [['a']], header: false }] }))).toBe('Title and Content')
    expect(pick(slide({ layout: 'content', title: 'T', main: [{ type: 'table', rows: [['a']], header: false }] }), [onlyL])).toBe('Title Only')
  })

  it('matches layouts of no or another type by their placeholder set, only when the slide fills all of it', () => {
    const cust = make('My Layout', undefined, sp('<p:ph type="title"/>') + sp('<p:ph idx="1"/>'))
    const cust3 = make('My Three', 'cust', sp('<p:ph type="title"/>') + sp('<p:ph idx="1"/>') + sp('<p:ph idx="2"/>') + sp('<p:ph idx="3"/>'))
    expect(pick(slide({ layout: 'content', title: 'T', main: bullets() }), [cust3, cust])).toBe('My Layout')
    expect(pick(slide({ layout: 'content', title: 'T', main: bullets() }), [cust3])).toBeNull()
    // a typed layout of the right kind beats a set match
    expect(pick(slide({ layout: 'content', title: 'T', main: bullets() }), [cust, objL])).toBe('Title and Content')
    // a content placeholder is never taken for a subtitle
    expect(pick(slide({ layout: 'section', title: 'T', subtitle: 'S' }), [cust])).toBeNull()
    // vertical layouts and placeholders are never used
    const vert = make('Vertical', 'vertTx', sp('<p:ph type="title"/>') + sp('<p:ph idx="1"/>'))
    expect(pick(slide({ layout: 'content', title: 'T', main: bullets() }), [vert])).toBeNull()
    const vph = make('VPh', undefined, sp('<p:ph type="title"/>') + sp('<p:ph idx="1" orient="vert"/>'))
    expect(pick(slide({ layout: 'content', title: 'T', main: bullets() }), [vph])).toBeNull()
  })

  it('prefers the first master that has a fitting layout, then the layout order', () => {
    const m2 = 'ppt/slideMasters/slideMaster2.xml'
    const obj2 = make('Other Content', 'obj', OBJ, m2)
    const objAgain = make('Later Content', 'obj', OBJ)
    expect(pickLayout(slide({ layout: 'content', title: 'T', main: bullets() }), [obj2, objL, objAgain], [m2, masters[0]])?.layout.name).toBe('Other Content')
    expect(pickLayout(slide({ layout: 'content', title: 'T', main: bullets() }), [obj2, objAgain, objL], masters.concat(m2))?.layout.name).toBe('Title and Content')
    // the preferred master has nothing that fits: the next one is used
    expect(pickLayout(slide({ layout: 'title', title: 'T' }), [objL, make('Title 2', 'title', TITLE, m2)], masters.concat(m2))?.layout.name).toBe('Title 2')
  })

  it('ranks image slides: picture caption, any layout with a picture placeholder, objOnly, obj', () => {
    const s = slide({ layout: 'image', title: 'T' })
    const pic = make('Any Pic', undefined, sp('<p:ph type="title"/>') + sp('<p:ph type="pic" idx="1"/>'))
    const objOnly = make('Only Obj', 'objOnly', sp('<p:ph idx="1"/>'))
    expect(rankLayout(s, picL)).toBe(0)
    expect(rankLayout(s, pic)).toBe(5)
    expect(rankLayout(slide({ layout: 'image' }), objOnly)).toBe(8)
    expect(rankLayout(s, objL)).toBe(9)
  })

  it('assign: ctrTitle and subtitle for a title slide, columns by position, pictures and bodies', () => {
    const t = assign('title', titleL, false)
    expect(t.title?.role).toBe('ctrTitle')
    expect(t.sub?.role).toBe('subTitle')
    const two = assign('two-content', twoL, false)
    expect(two.left?.idx).toBe('1')
    expect(two.right?.idx).toBe('2')
    const img = assign('image', picL, false)
    expect(img.pics.map((s: PhSlot) => s.idx)).toEqual(['1'])
    expect(img.body?.idx).toBe('2')
    // lenient (a named layout): a subtitle placeholder can take body text
    expect(assign('content', titleL, false).body).toBeUndefined()
    expect(assign('content', titleL, true).body?.role).toBe('subTitle')
  })
})

describe('layout names', () => {
  const a = make('Title Slide', 'title', TITLE)
  const b = make('  Wide  Content ', 'obj', OBJ)
  const c = make('Title Slide', 'title', TITLE, 'ppt/slideMasters/slideMaster2.xml')
  it('matches a name exactly, ignoring case and surrounding spaces, in master order', () => {
    expect(findLayoutByName('title slide', [a, c], ['ppt/slideMasters/slideMaster2.xml', 'ppt/slideMasters/slideMaster1.xml'])).toBe(c)
    expect(findLayoutByName(' TITLE SLIDE ', [a, c], ['ppt/slideMasters/slideMaster1.xml'])).toBe(a)
    expect(findLayoutByName('Wide  Content', [b], ['ppt/slideMasters/slideMaster1.xml'])).toBe(b)
    // not a prefix, not a substring
    expect(findLayoutByName('Title', [a], ['ppt/slideMasters/slideMaster1.xml'])).toBeNull()
    expect(findLayoutByName('Wide Content', [b], ['ppt/slideMasters/slideMaster1.xml'])).toBeNull()
  })

  it('lists the distinct names in master order', () => {
    expect(layoutNames([c, a, b], ['ppt/slideMasters/slideMaster1.xml', 'ppt/slideMasters/slideMaster2.xml'])).toEqual(['Title Slide', '  Wide  Content '])
  })
})
