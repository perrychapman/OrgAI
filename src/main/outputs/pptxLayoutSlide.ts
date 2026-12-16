/**
 * One slide of an existing deck drawn through that deck's own layout (edit_document append_slides, produce_output pptx
 * `template`): the slide's text goes into real placeholders, so position, fonts, colours and bullets come from the layout
 * and master. Which layout and which placeholder takes what is decided in pptxLayouts.ts (`SlidePlan`); this file writes
 * the slide part. A title the layout has no placeholder for is a `title` placeholder with its own position (so outline
 * views still find it); other text with no placeholder is a text box.
 *
 * Placeholders: a `p:sp` whose `p:ph` copies the layout's type / idx / sz / orient, with an empty `p:spPr` (no position:
 * it is inherited), `a:bodyPr` and `a:lstStyle` empty and the text as paragraphs without sizes, colours or fonts. Bullets
 * are paragraphs with `lvl` and no bullet of their own (the master decides); body text is a paragraph with `buNone`;
 * a subtitle on a content slide is an italic `buNone` first paragraph of the body placeholder (an empty placeholder is
 * never written). Images go into a picture placeholder (centre-cropped to its box by `a:srcRect`) when the layout has
 * one, else they are positioned. Tables and everything with no placeholder are positioned shapes (pptxWrite.ts `stack`)
 * at the placeholder's resolved box, or at the default body area when the layout has no such box. When text and a
 * table / image share one body placeholder, the placeholder gets its own `a:xfrm` for the top part and the table / image
 * the rest.
 * UNVERIFIED: how PowerPoint lays out long text in an inherited placeholder (no `fontScale` is computed); only OrgAI's own
 * preview was used to look at the result.
 */
import { esc, GRP, MX, NS, SCHEME_ACCENT, XML_HEAD, para, region, stack, textBox, weightOf, xfrm, type Box, type Ctx, type NBlock, type NImage, type NSlide } from './pptxWrite'
import type { ImageType } from './imageInfo'
import type { PhSlot, SlidePlan } from './pptxLayouts'

const RPR = '<a:rPr lang="en-US" dirty="0"/>'
const NO_BULLET = '<a:pPr marL="0" indent="0"><a:buNone/></a:pPr>'

const textPara = (text: string, pPr = '', rPr = RPR): string =>
  text ? `<a:p>${pPr}<a:r>${rPr}<a:t>${esc(text)}</a:t></a:r></a:p>` : `<a:p>${pPr}<a:endParaRPr lang="en-US" dirty="0"/></a:p>`

const plain = (text: string): string => textPara(text)
const lead = (text: string): string => textPara(text, NO_BULLET, '<a:rPr lang="en-US" i="1" dirty="0"/>')

function blockParas(b: NBlock): string {
  if (b.type === 'bullets') return b.items.map((i) => textPara(i.text, i.level ? `<a:pPr lvl="${i.level}"/>` : '')).join('')
  if (b.type === 'body') return b.lines.map((l) => textPara(l, NO_BULLET)).join('')
  return ''
}

const phTag = (s: PhSlot): string =>
  `<p:ph${s.type !== undefined ? ` type="${esc(s.type)}"` : ''}${s.orient !== undefined ? ` orient="${esc(s.orient)}"` : ''}${s.sz !== undefined ? ` sz="${esc(s.sz)}"` : ''}${s.idx !== undefined ? ` idx="${esc(s.idx)}"` : ''}/>`

function phShape(c: Ctx, slot: PhSlot, name: string, paras: string, box?: Box): string {
  const id = c.nextId++
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)} ${id - 1}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${phTag(slot)}</p:nvPr></p:nvSpPr>${box ? `<p:spPr>${xfrm(box)}</p:spPr>` : '<p:spPr/>'}<p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp>`
}

/** An image in a picture placeholder, centre-cropped to the placeholder's box when that box is known. */
function picShape(c: Ctx, slot: PhSlot, im: NImage): string {
  const rid = c.addImage(im.data, im.img)
  const id = c.nextId++
  let crop = ''
  if (slot.box && im.w > 0 && im.h > 0) {
    const arSlot = slot.box.w / slot.box.h
    const arImg = im.w / im.h
    if (Math.abs(arSlot - arImg) > 0.001) {
      if (arImg > arSlot) {
        const f = Math.round(((1 - arSlot / arImg) / 2) * 100000)
        crop = `<a:srcRect l="${f}" r="${f}"/>`
      } else {
        const f = Math.round(((1 - arImg / arSlot) / 2) * 100000)
        crop = `<a:srcRect t="${f}" b="${f}"/>`
      }
    }
  }
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Picture Placeholder ${id - 1}" descr="${esc(im.alt)}"/><p:cNvPicPr><a:picLocks noGrp="1" noChangeAspect="1"/></p:cNvPicPr><p:nvPr>${phTag(slot)}</p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr/></p:pic>`
}

interface Column {
  blocks: NBlock[]
  slot: PhSlot | undefined
  /** Where positioned content goes when the slot has no box of its own. */
  area: Box
  /** Italic first paragraph (a subtitle on a slide kind that has no subtitle placeholder). */
  leadText?: string
  pics?: PhSlot[]
  name: string
}

function column(c: Ctx, a: Column): string {
  const texts = a.blocks.filter((b) => b.type === 'bullets' || b.type === 'body')
  const pics = [...(a.pics ?? [])]
  let out = ''
  const objs: NBlock[] = []
  const captions: string[] = []
  for (const b of a.blocks) {
    if (b.type === 'image' && pics.length) {
      out += picShape(c, pics.shift() as PhSlot, b)
      if (b.caption !== undefined && b.caption !== '') captions.push(b.caption)
    } else if (b.type === 'table' || b.type === 'image') objs.push(b)
  }
  const area = a.slot?.box ?? a.area
  if (!a.slot) {
    // nothing to put the text in: positioned shapes, as for a deck that has no layout for the slide
    const positioned = a.blocks.filter((b) => !(b.type === 'image' && !objs.includes(b)))
    if (positioned.length) out += stack(c, positioned, area, SCHEME_ACCENT)
    if (captions.length) out += textBox(c, 'Caption', region(c, MX, 0.91, 1 - 2 * MX, 0.07), captions.map((t) => para(t, 14, { algn: 'ctr', italic: true })).join(''))
    return out
  }
  const paras = (a.leadText ? lead(a.leadText) : '') + texts.map(blockParas).join('') + captions.map(lead).join('')
  let textBoxArea: Box | undefined
  let rest = area
  if (paras && objs.length) {
    const tw = texts.reduce((n, b) => n + weightOf(b), 0) + (a.leadText || captions.length ? 1 : 0)
    const ow = objs.reduce((n, b) => n + weightOf(b), 0)
    const share = Math.max(0.3, Math.min(0.65, tw / (tw + ow)))
    const gap = c.H * 0.02
    textBoxArea = { x: area.x, y: area.y, w: area.w, h: area.h * share - gap / 2 }
    rest = { x: area.x, y: area.y + area.h * share + gap / 2, w: area.w, h: area.h * (1 - share) - gap / 2 }
  }
  if (paras) out = phShape(c, a.slot, a.name, paras, textBoxArea) + out
  if (objs.length) out += stack(c, objs, rest, SCHEME_ACCENT)
  return out
}

/**
 * The slide part of one validated slide drawn through `plan.layout`. `addImage` registers image bytes and returns the
 * slide-local relationship id (the caller names media parts and relationships).
 */
export function renderLayoutSlideXml(s: NSlide, plan: SlidePlan, o: { W: number; H: number; addImage: (data: Buffer, type: ImageType) => string }): string {
  const c: Ctx = { W: o.W, H: o.H, nextId: 2, addImage: o.addImage }
  let shapes = ''
  const bodyArea = region(c, MX, 0.27, 1 - 2 * MX, 0.64)
  if (s.title) {
    shapes += plan.title ? phShape(c, plan.title, 'Title', plain(s.title)) : textBox(c, 'Title', region(c, MX, 0.06, 1 - 2 * MX, 0.17), para(s.title, 32, { bold: true }), { ph: '<p:ph type="title"/>', anchor: 'ctr' })
  }
  switch (s.layout) {
    case 'title':
    case 'section': {
      const isTitle = s.layout === 'title'
      if (s.subtitle) {
        shapes += plan.sub
          ? phShape(c, plan.sub, 'Subtitle', plain(s.subtitle))
          : isTitle
            ? textBox(c, 'Subtitle', region(c, 0.1, 0.56, 0.8, 0.16), para(s.subtitle, 24))
            : textBox(c, 'Subtitle', region(c, 0.08, 0.5, 0.84, 0.12), para(s.subtitle, 22))
      }
      const area = isTitle ? region(c, 0.1, 0.74, 0.8, 0.2) : region(c, 0.08, 0.66, 0.84, 0.26)
      // main text with no body placeholder of its own shares the subtitle placeholder only when there is no subtitle
      const slot = plan.body ?? (s.subtitle ? undefined : plan.sub)
      shapes += column(c, { blocks: s.main, slot, area, name: 'Content Placeholder' })
      break
    }
    case 'two-content': {
      const cw = (1 - 2 * MX - 0.03) / 2
      const top = s.subtitle && !plan.left ? 0.29 : 0.27
      const h = s.subtitle && !plan.left ? 0.62 : 0.64
      if (s.subtitle && !plan.left) shapes += textBox(c, 'Subtitle', region(c, MX, 0.2, 1 - 2 * MX, 0.07), para(s.subtitle, 16, { italic: true }))
      shapes += column(c, { blocks: s.left, slot: plan.left, area: region(c, MX, top, cw, h), name: 'Content Placeholder', ...(plan.left && s.subtitle ? { leadText: s.subtitle } : {}) })
      shapes += column(c, { blocks: s.right, slot: plan.right, area: region(c, MX + cw + 0.03, top, cw, h), name: 'Content Placeholder' })
      break
    }
    case 'content':
    case 'image':
    case 'blank': {
      let area = bodyArea
      if (s.layout === 'blank' && !s.title) area = region(c, MX, 0.06, 1 - 2 * MX, 0.86)
      let leadText: string | undefined
      if (s.subtitle) {
        if (plan.body) leadText = s.subtitle
        else {
          shapes += textBox(c, 'Subtitle', region(c, MX, 0.2, 1 - 2 * MX, 0.07), para(s.subtitle, 16, { italic: true }))
          area = region(c, MX, 0.29, 1 - 2 * MX, 0.62)
        }
      }
      shapes += column(c, { blocks: s.main, slot: plan.body, area, name: 'Content Placeholder', ...(leadText !== undefined ? { leadText } : {}), ...(s.layout === 'image' ? { pics: plan.pics } : {}) })
      break
    }
  }
  return `${XML_HEAD}<p:sld ${NS}><p:cSld><p:spTree>${GRP}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
}
