import { posix } from 'node:path'
import JSZip from 'jszip'
import { RPC_CONTROL_RESPONSE_MAX_BYTES, type DocumentBlock, type DocumentPageBreak, type DocumentPageSetup, type DocumentRun, type DocumentSection } from '@shared/types'
import { child, childrenNamed, parseXml, type XmlEl } from './xmlLite'
import { zipEntrySizes } from './zipGuard'

// Called only after previewDocxBuffer verifies the ZIP format and actual entry expansion.
const METADATA_PART_BYTES = 4 * 1024 * 1024
const HEADER_PART_BYTES = 128 * 1024
const HEADER_TEXT_CHARS = 1000
const SECTION_MAX = 64
const XML_ELEMENTS = 120_000
const STYLES_MAX = 1024
const STYLED_RUNS_MAX = 30_000
const STYLE_GROWTH_MAX_BYTES = 512 * 1024
const PAGE_BREAKS_MAX = 499
/** Section text, page breaks and framing fit in this allowance even with JSON escaping. */
const SECTION_WIRE_ALLOWANCE = 1024 * 1024

type RunStyle = Pick<DocumentRun, 'color' | 'sizePt' | 'font'>
type TextRun = { text: string; style: RunStyle }
type SourceParagraph = { runs: TextRun[]; section: number }
type BreakTarget = { runs: DocumentRun[]; block: number; offset: number; lastPart: boolean }
type BreakParagraph = { text: string; breaks: number[]; target?: BreakTarget }
type DocxPreviewMetadata = { sections?: DocumentSection[]; pageBreaks?: DocumentPageBreak[] }

const w = (el: XmlEl | undefined, attr: string): string | undefined => el?.attrs[`w:${attr}`]

function safeFont(value: string | undefined): string | undefined {
  // A single family name. The renderer uses it as a hint and never interpolates a stylesheet.
  return value && /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u.test(value) ? value : undefined
}

function runStyle(properties: XmlEl | undefined): RunStyle {
  const style: RunStyle = {}
  const rgb = w(child(properties, 'color'), 'val')
  if (rgb && /^[0-9a-f]{6}$/i.test(rgb)) style.color = `#${rgb.toLowerCase()}`
  const sz = w(child(properties, 'sz'), 'val')
  if (sz && /^\d{1,3}$/.test(sz) && Number(sz) >= 2 && Number(sz) <= 800) style.sizePt = Number(sz) / 2
  const fonts = child(properties, 'rFonts')
  const font = safeFont(w(fonts, 'ascii') ?? w(fonts, 'hAnsi') ?? w(fonts, 'eastAsia') ?? w(fonts, 'cs'))
  if (font) style.font = font
  return style
}

function styleResolver(root: XmlEl | undefined): (kind: 'paragraph' | 'character', id?: string) => RunStyle {
  const defaults = runStyle(child(child(child(root, 'docDefaults'), 'rPrDefault'), 'rPr'))
  const styles = new Map<string, XmlEl>()
  const defaultIds: Partial<Record<'paragraph' | 'character', string>> = {}
  for (const style of childrenNamed(root, 'style').slice(0, STYLES_MAX)) {
    const id = w(style, 'styleId')
    const kind = w(style, 'type')
    if (!id || id.length > 128 || (kind !== 'paragraph' && kind !== 'character')) continue
    styles.set(`${kind}:${id}`, style)
    if (w(style, 'default') === '1' || w(style, 'default') === 'true') defaultIds[kind] = id
  }
  const cache = new Map<string, RunStyle>()
  return (kind, id = defaultIds[kind]) => {
    const base = kind === 'paragraph' ? defaults : {}
    if (!id || id.length > 128) return base
    const key = `${kind}:${id}`
    const cached = cache.get(key)
    if (cached) return cached
    const chain: RunStyle[] = []
    const seen = new Set<XmlEl>()
    let curr = styles.get(key)
    while (curr && !seen.has(curr) && chain.length < 32) {
      seen.add(curr)
      chain.push(runStyle(child(curr, 'rPr')))
      curr = styles.get(`${kind}:${w(child(curr, 'basedOn'), 'val')}`)
    }
    const result = Object.assign({}, base, ...chain.reverse())
    if (styles.has(key)) cache.set(key, result)
    return result
  }
}

function paragraphRuns(p: XmlEl, resolve: ReturnType<typeof styleResolver>, onBreak?: (offset: number) => void): TextRun[] {
  const props = child(p, 'pPr')
  const inherited = resolve('paragraph', w(child(props, 'pStyle'), 'val'))
  const result: TextRun[] = []
  let length = 0
  function visit(el: XmlEl): void {
    if (el.name === 'r') {
      const direct = child(el, 'rPr')
      const chunks: string[] = []
      for (const e of el.children) {
        if (e.name === 'br' && w(e, 'type') === 'page') onBreak?.(length)
        const chunk = e.name === 't' ? e.text
          : e.name === 'tab' ? '\t'
          : e.name === 'cr' || (e.name === 'br' && (!w(e, 'type') || w(e, 'type') === 'textWrapping')) ? '\n'
          : ''
        chunks.push(chunk)
        length += chunk.length
      }
      const text = chunks.join('')
      if (text) result.push({ text, style: { ...inherited, ...resolve('character', w(child(direct, 'rStyle'), 'val')), ...runStyle(direct) } })
    } else if (['p', 'hyperlink', 'ins', 'sdt', 'sdtContent', 'smartTag', 'fldSimple', 'customXml'].includes(el.name)) {
      for (const inner of el.children) visit(inner)
    }
  }
  visit(p)
  return result
}

function alignPageBreaks(
  paragraphs: BreakParagraph[], targets: Map<string, BreakTarget[]>, endBlock: number, complete: boolean
): DocumentPageBreak[] {
  const sources = new Map<string, BreakParagraph[]>()
  for (const paragraph of paragraphs) {
    const text = paragraph.text.replace(/^ +| +$/g, '')
    if (!text) continue
    const sameText = sources.get(text) ?? []
    sameText.push(paragraph)
    sources.set(text, sameText)
  }
  for (const [text, records] of sources) {
    const matches = targets.get(text)
    if (matches?.length !== records.length) continue
    records.forEach((record, i) => { record.target = matches[i] })
  }
  const output: DocumentPageBreak[] = []
  let precedingEnd: DocumentPageBreak | undefined = { block: 0, offset: 0 }
  let pending = 0
  for (const paragraph of paragraphs) {
    if (!paragraph.text.trim()) {
      pending += paragraph.breaks.length
      continue
    }
    const target = paragraph.target
    if (target) {
      const { block, offset, lastPart } = target
      const textLength = paragraph.text.replace(/^ +| +$/g, '').length
      const leadingSpaces = paragraph.text.length - paragraph.text.replace(/^ +/, '').length
      const end = lastPart ? { block: block + 1, offset: 0 } : { block, offset: offset + textLength + 1 }
      // A break-only paragraph is dropped in the stable preview. Place it at the next part only when both
      // neighbors agree, so an unaligned paragraph, image or combined table cell cannot move it past content.
      if (precedingEnd?.block === block && precedingEnd.offset === offset) {
        for (let i = 0; i < pending; i++) output.push({ block, offset })
      }
      for (const mark of paragraph.breaks) {
        const local = Math.max(0, Math.min(textLength, mark - leadingSpaces))
        output.push(local === textLength && lastPart ? end : { block, offset: offset + local })
      }
      precedingEnd = end
    } else {
      precedingEnd = undefined
    }
    pending = 0
  }
  if (complete && precedingEnd?.block === endBlock && precedingEnd.offset === 0) {
    for (let i = 0; i < pending; i++) output.push({ block: endBlock, offset: 0 })
  }
  return output.sort((a, b) => a.block - b.block || a.offset - b.offset)
}

function pageSetup(section: XmlEl): DocumentPageSetup | undefined {
  const size = child(section, 'pgSz')
  const margins = child(section, 'pgMar')
  if (!size && !margins) return undefined
  const pt = (el: XmlEl | undefined, key: string, min: number, cap: number): number | undefined => {
    const raw = w(el, key)
    if (!raw || !/^\d{1,6}$/.test(raw)) return undefined
    const points = Number(raw) / 20
    return points >= min && points <= cap ? points : undefined
  }
  const landscape = w(size, 'orient') === 'landscape'
  const widthPt = pt(size, 'w', 72, 3168) ?? (landscape ? 792 : 612)
  const heightPt = pt(size, 'h', 72, 3168) ?? (landscape ? 612 : 792)
  const edge = (side: string, dimension: number): number => pt(margins, side, 0, dimension / 2 - 12) ?? Math.min(72, dimension / 2 - 12)
  const header = pt(margins, 'header', 0, heightPt / 2)
  const footer = pt(margins, 'footer', 0, heightPt / 2)
  return {
    widthPt, heightPt, orientation: landscape || (!w(size, 'orient') && widthPt > heightPt) ? 'landscape' : 'portrait',
    marginsPt: {
      top: edge('top', heightPt), right: edge('right', widthPt), bottom: edge('bottom', heightPt), left: edge('left', widthPt),
      ...(header !== undefined ? { header } : {}), ...(footer !== undefined ? { footer } : {})
    }
  }
}

function groups(block: DocumentBlock): DocumentRun[][] {
  switch (block.type) {
    case 'heading':
    case 'paragraph': return [block.runs]
    case 'list': return block.items
    case 'table': return block.rows.flat()
    default: return []
  }
}

const jsonBytes = (value: DocumentBlock | DocumentRun): number => Buffer.byteLength(JSON.stringify(value), 'utf8')

/** Size each bounded run independently to avoid serializing a hostile document into a single large string. */
export function docxPreviewWireRoom(blocks: DocumentBlock[]): number {
  let room = RPC_CONTROL_RESPONSE_MAX_BYTES - SECTION_WIRE_ALLOWANCE
  for (const block of blocks) {
    if (block.type === 'code' || block.type === 'image' || block.type === 'rule' || block.type === 'pageBreak') {
      room -= jsonBytes(block) + 1
    } else {
      room -= 128 + (block.type === 'table' ? block.rows.length * 4 : 0)
      for (const runs of groups(block)) {
        room -= 16
        for (const run of runs) {
          room -= jsonBytes(run) + 1
          if (room <= 0) return room
        }
      }
    }
    if (room <= 0) return room
  }
  return room
}

/** Overlay exact matches without charging repeated links or other attributes beyond the wire budget. */
function applyStyles(target: DocumentRun[], incoming: TextRun[], budget: { left: number }): void {
  if (!incoming.some(({ style }) => style.color || style.font || style.sizePt)) return
  let growth = -target.reduce((size, run) => size + jsonBytes(run) + 1, 0)
  const out: DocumentRun[] = []
  let index = 0
  let offset = 0
  for (const run of target) {
    let start = 0
    while (start < run.text.length) {
      const source = incoming[index]
      const length = Math.min(run.text.length - start, source.text.length - offset)
      const fragment = { ...run, ...source.style, text: run.text.slice(start, start + length) }
      growth += jsonBytes(fragment) + 1
      if (growth > budget.left) return
      out.push(fragment)
      start += length
      offset += length
      if (offset === source.text.length) {
        index++
        offset = 0
      }
    }
  }
  target.length = 0
  for (const run of out) target.push(run)
  budget.left -= Math.max(0, growth)
}

/** Optional metadata. A malformed or unsupported part leaves the established preview available. */
export async function addDocxPreviewMetadata(
  buf: Buffer, parts: { mainDocument?: string; styles?: string }, blocks: DocumentBlock[], truncated: boolean
): Promise<DocxPreviewMetadata | undefined> {
  try {
    const main = parts.mainDocument?.replace(/^\//, '')
    if (!main) return undefined
    const mainDir = posix.dirname(main)
    const room = docxPreviewWireRoom(blocks)
    if (room <= 0) return undefined
    const styleBudget = { left: Math.min(STYLE_GROWTH_MAX_BYTES, room) }
    const sizes = zipEntrySizes(buf)
    const zip = await JSZip.loadAsync(buf)
    let bytesLeft = METADATA_PART_BYTES
    const xmlBudget = { left: XML_ELEMENTS }
    async function part(name: string | undefined, limit = METADATA_PART_BYTES): Promise<XmlEl | undefined> {
      const path = name?.replace(/^\//, '')
      if (!path) return undefined
      const size = sizes.get(path)
      if (size === undefined || size > bytesLeft || size > limit) return undefined
      const file = zip.file(path)
      if (!file || file.unsafeOriginalName !== path) return undefined
      bytesLeft -= size
      try { return parseXml(await file.async('string'), {}, xmlBudget) } catch { return undefined }
    }
    const body = child(await part(main), 'body')
    if (!body) return undefined
    const resolve = styleResolver(await part(parts.styles))
    const sections: XmlEl[] = []
    const source = new Map<string, SourceParagraph[]>()
    const breakParagraphs: BreakParagraph[] = []
    let breaksLeft = PAGE_BREAKS_MAX
    let runCount = 0
    function collect(el: XmlEl): void {
      if (sections.length >= SECTION_MAX) return
      if (el.name === 'p') {
        const breaks: number[] = []
        const runs = paragraphRuns(el, resolve, (offset) => {
          if (breaksLeft > 0) {
            breaks.push(offset)
            breaksLeft--
          }
        })
        runCount += runs.length
        const text = runs.map((run) => run.text).join('')
        if (text || breaks.length) breakParagraphs.push({ text, breaks })
        if (text && runCount <= STYLED_RUNS_MAX) {
          const matches = source.get(text) ?? []
          matches.push({ runs, section: sections.length })
          source.set(text, matches)
        }
        const end = child(child(el, 'pPr'), 'sectPr')
        if (end) sections.push(end)
      } else if (el.name === 'sectPr') sections.push(el)
      else if (['body', 'tbl', 'tr', 'tc', 'sdt', 'sdtContent', 'customXml'].includes(el.name)) {
        for (const item of el.children) collect(item)
      }
    }
    collect(body)
    const targets = new Map<string, BreakTarget[]>()
    blocks.forEach((block, i) => {
      const parts = groups(block)
      let offset = 0
      for (const [part, runs] of parts.entries()) {
        const text = runs.map((run) => run.text).join('')
        const matches = targets.get(text) ?? []
        matches.push({ runs, block: i, offset, lastPart: part === parts.length - 1 })
        targets.set(text, matches)
        offset += text.length + 1
      }
    })
    const pageBreaks = breaksLeft < PAGE_BREAKS_MAX
      ? alignPageBreaks(breakParagraphs, targets, blocks.length, !truncated && sections.length < SECTION_MAX)
      : []
    const starts = new Map<number, number>()
    for (const [text, records] of source) {
      const matches = targets.get(text)
      if (matches?.length !== records.length) continue
      records.forEach((record, i) => {
        const match = matches[i]
        applyStyles(match.runs, record.runs, styleBudget)
        starts.set(record.section, Math.min(starts.get(record.section) ?? Infinity, match.block))
      })
    }

    const rels = await part(posix.join(mainDir, '_rels', `${posix.basename(main)}.rels`), HEADER_PART_BYTES)
    const relationships = new Map(childrenNamed(rels, 'Relationship').map((rel) => [rel.attrs.Id, rel]))
    const headerCache = new Map<string, string | undefined>()
    async function partText(section: XmlEl, kind: 'header' | 'footer'): Promise<string | undefined> {
      const reference = childrenNamed(section, `${kind}Reference`).find((ref) => w(ref, 'type') === 'default')
      const id = reference?.attrs['r:id']
      if (!id) return undefined
      const rel = relationships.get(id)
      const target = rel?.attrs.Target
      if (!target || target.length > 240 || !/^(?:[\w.-]+\/)*[\w.-]+\.xml$/.test(target) || target.split('/').some((s) => s === '.' || s === '..')) return undefined
      if (rel.attrs.TargetMode && rel.attrs.TargetMode !== 'Internal') return undefined
      if (rel.attrs.Type !== `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}` &&
          rel.attrs.Type !== `http://purl.oclc.org/ooxml/officeDocument/relationships/${kind}`) return undefined
      const name = posix.join(mainDir, target)
      const cacheKey = `${kind}:${name}`
      if (headerCache.has(cacheKey)) return headerCache.get(cacheKey)
      const root = await part(name, HEADER_PART_BYTES)
      const text = root?.name === (kind === 'header' ? 'hdr' : 'ftr')
        ? childrenNamed(root, 'p').map((p) => paragraphRuns(p, resolve).map((run) => run.text).join(''))
            .join('\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').slice(0, HEADER_TEXT_CHARS)
        : undefined
      headerCache.set(cacheKey, text)
      return text
    }
    const output: DocumentSection[] = []
    let header: string | undefined
    let footer: string | undefined
    let page: DocumentPageSetup | undefined
    for (const [i, el] of sections.entries()) {
      page = pageSetup(el) ?? page
      header = (await partText(el, 'header')) ?? header
      footer = (await partText(el, 'footer')) ?? footer
      const startBlock = i === 0 ? 0 : starts.get(i)
      if (startBlock === undefined || startBlock <= (output.at(-1)?.startBlock ?? -1)) continue
      if (page || header !== undefined || footer !== undefined) output.push({ startBlock, page, header, footer })
    }
    return {
      ...(output.length ? { sections: output } : {}),
      ...(pageBreaks.length ? { pageBreaks } : {})
    }
  } catch {
    return undefined
  }
}
