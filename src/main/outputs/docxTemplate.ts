/**
 * produce_output docx with a `template`: `docxFromTemplate(template, markdown)` returns the template's package with its
 * body replaced by the Markdown. Called only by the produce_output path, after zipGuard, the main content-type check,
 * the macro / encryption checks and the template policy (templateCommon.ts: signatures, external links, OLE, sensitivity
 * labels). Document properties (docProps/) are left alone: templateCommon.ts rewrites them afterwards. Throws EditRefusal
 * with OrgAI's sentence; nothing is written and the template bytes are never modified (a new package is generated).
 *
 * What is kept: styles.xml, theme, fontTable, numbering (the template's list definitions, which the new lists reuse),
 * settings, webSettings, the headers and footers the final section refers to (with their text and images), the final
 * `w:sectPr` of the body (page size, margins, header and footer references, columns) and the root of document.xml.
 * What is rendered: the Markdown, by the same renderer as edit_document's append_markdown (editDocx.ts): headings in the
 * template's heading styles, body paragraphs in the default paragraph style, lists with the template's List Paragraph
 * style and its own bullet / decimal definitions, tables in its table style, links in its Hyperlink style, code in its
 * code style; OrgAI's own formatting only where the template has no matching style (said in the notes).
 *
 * What is removed so the template's content does not leak into the new file:
 * - the whole old body except the final `w:sectPr` (inner section breaks go with it);
 * - relationships and parts only the old body used: images, charts, diagrams, embedded objects and packages, external
 *   links and headers or footers no remaining section refers to (a relationship of those kinds that nothing in the new
 *   body refers to is dropped, then every part no relationship chain from the package root reaches is deleted together
 *   with its own relationships and its content-type override; `Default` entries stay);
 * - footnotes and endnotes: every entry except the separator, continuation separator and continuation notice ones;
 * - comments: the comments, commentsExtended, commentsIds, commentsExtensible and people parts with their relationships;
 * - the glossary document (building blocks, as Word does not copy them into a document made from a template), customXml
 *   data parts (bound document data, bibliography sources) and the `w:docVars` of settings.xml;
 * - tracked changes and altChunk parts in the old body (they were in the body; the track-changes setting itself stays).
 * Not touched: printer settings, embedded fonts, other settings, `w:attachedTemplate` and mail-merge settings (templateCommon.ts
 * decides on external links, refuses web extensions, altChunk parts and active field codes in the kept parts, and removes
 * `w:attachedTemplate` and `w:mailMerge` when it finalizes). Real Word opening the result was not available to the author; the tests read the output
 * back through OrgAI's own readers.
 */
import { EDIT_DOCUMENT_MARKDOWN_MAX_BYTES } from '@shared/types'
import {
  Editor,
  attrOf,
  checkResult,
  dirOf,
  openDocx,
  parseRels,
  relsOf,
  resolveTarget,
  scanXml,
  type Node,
  type Pkg,
  type Rel,
  type Session
} from './editDocx'
import { parseMarkdown } from './markdownDoc'
import { EditRefusal, type TemplateResult } from './editCommon'
import { decodeXmlText, parseXml, XmlLiteError } from './xmlLite'

const NO_FILE = 'no file was made.'

/** Relationship kinds (last path segment of the type) that are removed outright. */
const ALWAYS_DROP = new Set(['comments', 'commentsExtended', 'commentsIds', 'commentsExtensible', 'people', 'customXml', 'glossaryDocument'])
/** Kinds the new body may or may not refer to: dropped when no attribute in the new part carries their id. */
const DROP_IF_UNREFERENCED = new Set([
  'image',
  'hyperlink',
  'chart',
  'chartEx',
  'diagramData',
  'diagramLayout',
  'diagramQuickStyle',
  'diagramColors',
  'diagramDrawing',
  'oleObject',
  'package',
  'video',
  'audio',
  'media',
  'header',
  'footer',
  'subDocument',
  'aFChunk',
  'vmlDrawing',
  'userShapes'
])
const NOTE_KEEP = new Set(['separator', 'continuationSeparator', 'continuationNotice'])

const kindOf = (r: Rel): string => r.type.slice(r.type.lastIndexOf('/') + 1)

function cutSpans(text: string, spans: Array<[number, number]>): string {
  let out = text
  for (const [a, b] of [...spans].sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + out.slice(b)
  return out
}

/** Every attribute value of every element of a part (relationship ids are found among them). */
function attributeValues(text: string): Set<string> {
  const out = new Set<string>()
  const re = /([^\s=/<>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  const stack = [scanXml(text)]
  while (stack.length) {
    const n = stack.pop() as Node
    const tag = text.slice(n.start, n.openEnd)
    re.lastIndex = 0
    for (let m = re.exec(tag); m; m = re.exec(tag)) out.add(decodeXmlText(m[2] ?? m[3] ?? ''))
    for (const k of n.kids) stack.push(k)
  }
  return out
}

/** Remove the relationships `drop` says to remove from a rels part; returns the removed ones. */
function pruneRels(pkg: Pkg, relsName: string, drop: (r: Rel) => boolean): Rel[] {
  const text = pkg.get(relsName) || ''
  if (!text) return []
  parseXml(text) // well formed under xmlLite's rules and caps before the splice scanner sees it
  const root = scanXml(text)
  const removed: Rel[] = []
  const spans: Array<[number, number]> = []
  for (const k of root.kids) {
    if (k.name !== 'Relationship') continue
    const rel: Rel = {
      id: attrOf(text, k, 'Id') ?? '',
      type: attrOf(text, k, 'Type') ?? '',
      target: attrOf(text, k, 'Target') ?? '',
      external: (attrOf(text, k, 'TargetMode') ?? '').toLowerCase() === 'external'
    }
    if (drop(rel)) {
      removed.push(rel)
      spans.push([k.start, k.end])
    }
  }
  if (spans.length) pkg.set(relsName, cutSpans(text, spans))
  return removed
}

async function internalTarget(session: Session, kindSuffix: string): Promise<string | null> {
  const rel = session.doc.rels.find((r) => r.type.endsWith(kindSuffix) && !r.external)
  return rel ? resolveTarget(dirOf(session.doc.name), rel.target) : null
}

/** Drop every note except the separator entries from footnotes.xml / endnotes.xml; returns how many were removed. */
async function resetNotes(session: Session, suffix: '/footnotes' | '/endnotes'): Promise<number> {
  const name = await internalTarget(session, suffix)
  if (!name || !session.pkg.has(name)) return 0
  const text = await session.pkg.read(name)
  if (text === null) return 0
  parseXml(text)
  const root = scanXml(text)
  const want = suffix === '/footnotes' ? 'footnote' : 'endnote'
  const spans: Array<[number, number]> = []
  for (const k of root.kids) {
    if (k.name === want && !NOTE_KEEP.has(attrOf(text, k, 'type') ?? '')) spans.push([k.start, k.end])
  }
  if (!spans.length) return 0
  const next = cutSpans(text, spans)
  session.pkg.set(name, next)
  // what the removed notes referred to (links, pictures) goes too
  const used = attributeValues(next)
  if (session.pkg.has(relsOf(name))) {
    await session.pkg.readSmall(relsOf(name))
    pruneRels(session.pkg, relsOf(name), (r) => DROP_IF_UNREFERENCED.has(kindOf(r)) && !used.has(r.id))
  }
  return spans.length
}

async function stripDocVars(session: Session): Promise<boolean> {
  const name = await internalTarget(session, '/settings')
  if (!name) return false
  const text = await session.pkg.read(name)
  if (text === null) return false
  parseXml(text)
  const hit = scanXml(text).kids.find((k) => k.name === 'docVars')
  if (!hit) return false
  session.pkg.set(name, cutSpans(text, [[hit.start, hit.end]]))
  return true
}

interface Collected {
  removed: string[]
  media: number
  other: number
}

/** Delete every part no relationship chain from the package root reaches, and their content-type overrides. */
async function collectGarbage(pkg: Pkg): Promise<Collected> {
  const actual = new Map<string, string>()
  for (const n of pkg.names()) actual.set(n.toLowerCase(), n)
  const reached = new Set<string>()
  const queue: string[] = ['']
  const seen = new Set<string>([''])
  while (queue.length) {
    const source = queue.pop() as string
    const relsName = source === '' ? '_rels/.rels' : relsOf(actual.get(source) ?? source)
    const relsActual = actual.get(relsName.toLowerCase())
    if (!relsActual) continue
    const text = await pkg.readSmall(relsActual)
    if (text === null) continue
    for (const r of parseRels(text)) {
      if (r.external) continue
      const target = resolveTarget(source === '' ? '' : dirOf(actual.get(source) ?? source), r.target)
      const real = target ? actual.get(target.toLowerCase()) : undefined
      if (!real) continue
      reached.add(real.toLowerCase())
      if (!seen.has(real.toLowerCase())) {
        seen.add(real.toLowerCase())
        queue.push(real.toLowerCase())
      }
    }
  }
  const out: Collected = { removed: [], media: 0, other: 0 }
  for (const n of pkg.names()) {
    const low = n.toLowerCase()
    if (low === '[content_types].xml' || low === '_rels/.rels') continue
    let keep: boolean
    if (low.endsWith('.rels')) {
      const m = /^(.*)_rels\/([^/]+)\.rels$/.exec(low)
      keep = !!m && reached.has(`${m[1]}${m[2]}`)
    } else keep = reached.has(low)
    if (keep) continue
    pkg.remove(n)
    if (!low.endsWith('.rels')) {
      out.removed.push(n)
      if (/\/(media|embeddings)\//.test(low)) out.media++
      else out.other++
    }
  }
  if (out.removed.length) {
    const ct = await pkg.read('[Content_Types].xml')
    if (ct !== null) {
      const gone = new Set(out.removed.map((n) => `/${n}`.toLowerCase()))
      const spans: Array<[number, number]> = []
      for (const k of scanXml(ct).kids) {
        if (k.name === 'Override' && gone.has((attrOf(ct, k, 'PartName') ?? '').toLowerCase())) spans.push([k.start, k.end])
      }
      if (spans.length) pkg.set('[Content_Types].xml', cutSpans(ct, spans))
    }
  }
  return out
}

function countBody(body: Node, wp: string): { paragraphs: number; tables: number; pictures: number } {
  let paragraphs = 0
  let tables = 0
  let pictures = 0
  const stack = [...body.kids]
  while (stack.length) {
    const n = stack.pop() as Node
    if (n.prefix === wp) {
      if (n.name === 'p') paragraphs++
      else if (n.name === 'tbl') tables++
      else if (n.name === 'drawing' || n.name === 'pict') pictures++
    }
    for (const k of n.kids) stack.push(k)
  }
  return { paragraphs, tables, pictures }
}

const inches = (twips: string | undefined): string => (twips && /^\d+$/.test(twips) ? (Number(twips) / 1440).toFixed(2) : '?')

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export async function docxFromTemplate(template: Buffer, markdown: string): Promise<TemplateResult> {
  if (typeof markdown !== 'string') throw new EditRefusal(`The Markdown must be text; ${NO_FILE}`)
  if (Buffer.byteLength(markdown, 'utf8') > EDIT_DOCUMENT_MARKDOWN_MAX_BYTES) {
    throw new EditRefusal(`The Markdown is larger than ${EDIT_DOCUMENT_MARKDOWN_MAX_BYTES / 1024} KB; ${NO_FILE}`)
  }
  if (!parseMarkdown(markdown).length) throw new EditRefusal(`The Markdown has no content to put in the document; ${NO_FILE}`)
  const bytes = Buffer.from(template)
  try {
    let session: Session
    try {
      session = await openDocx(bytes, { forTemplate: true })
    } catch (e) {
      if (e instanceof EditRefusal) throw new EditRefusal(e.message.replace('nothing was changed.', NO_FILE), e.data)
      throw e
    }
    if (!session.doc.prefix) throw new EditRefusal(`This template writes its Word elements without a namespace prefix, which OrgAI does not extend; ${NO_FILE}`)
    const wp = session.doc.prefix
    const index = await session.styleIndex()
    const paraStyles = [...index.values()].filter((s) => s.type === 'paragraph').length
    const charStyles = [...index.values()].filter((s) => s.type === 'character').length
    const tableStyles = [...index.values()].filter((s) => s.type === 'table').length

    // 1. the old body goes, except the final section properties
    const root = scanXml(session.main)
    const body = root.kids.find((k) => k.name === 'body' && k.prefix === wp)
    if (!body) throw new EditRefusal(`This file is not laid out like a Word template OrgAI can use; ${NO_FILE}`)
    await new Editor(session).rememberTemplateHints()
    const sect = [...body.kids].reverse().find((k) => k.name === 'sectPr' && k.prefix === wp)
    const gone = countBody(body, wp)
    if (!body.selfClose) {
      const from = body.openEnd
      const to = sect ? sect.start : body.closeStart
      session.main = session.main.slice(0, from) + session.main.slice(to)
    }
    const sectFacts: string[] = []
    let headerRefs = 0
    let footerRefs = 0
    if (sect) {
      const t = session.main
      const again = scanXml(t).kids.find((k) => k.name === 'body')?.kids.find((k) => k.name === 'sectPr' && k.prefix === wp)
      if (again) {
        const size = again.kids.find((k) => k.name === 'pgSz')
        const mar = again.kids.find((k) => k.name === 'pgMar')
        if (size) {
          const orient = attrOf(t, size, 'orient')
          sectFacts.push(`page ${inches(attrOf(t, size, 'w'))} x ${inches(attrOf(t, size, 'h'))} inches${orient === 'landscape' ? ' (landscape)' : ''}`)
        }
        if (mar) {
          sectFacts.push(
            `margins top ${inches(attrOf(t, mar, 'top'))}, right ${inches(attrOf(t, mar, 'right'))}, bottom ${inches(attrOf(t, mar, 'bottom'))}, left ${inches(attrOf(t, mar, 'left'))} inches`
          )
        }
        headerRefs = again.kids.filter((k) => k.name === 'headerReference').length
        footerRefs = again.kids.filter((k) => k.name === 'footerReference').length
      }
    }

    // 2. the Markdown, rendered with the template's styles by the same code as append_markdown
    try {
      await new Editor(session).appendMarkdown(0, { op: 'append_markdown', markdown })
    } catch (e) {
      if (e instanceof EditRefusal) throw new EditRefusal(e.message.replace(/^operation 1 \(append_markdown\): /, '').replace('nothing was changed.', NO_FILE), e.data)
      throw e
    }
    session.pkg.set(session.doc.name, session.main)

    // 3. comments, custom data, glossary and notes of the template
    const footnotes = await resetNotes(session, '/footnotes')
    const endnotes = await resetNotes(session, '/endnotes')
    const docVars = await stripDocVars(session)
    await session.flush()

    // 4. relationships of the main part that only the old body used
    const mainRels = relsOf(session.doc.name)
    if (session.pkg.has(mainRels)) await session.pkg.read(mainRels)
    const used = attributeValues(session.main)
    const dropped = pruneRels(session.pkg, mainRels, (r) => ALWAYS_DROP.has(kindOf(r)) || (DROP_IF_UNREFERENCED.has(kindOf(r)) && !used.has(r.id)))
    const droppedKinds = new Map<string, number>()
    for (const r of dropped) droppedKinds.set(kindOf(r), (droppedKinds.get(kindOf(r)) ?? 0) + 1)

    // 5. parts nothing reaches any more
    const garbage = await collectGarbage(session.pkg)

    checkResult(session.pkg)
    const buffer = await session.pkg.generate()

    const notes: string[] = []
    notes.push(
      `Kept the template's own styles (${plural(paraStyles, 'paragraph style')}, ${plural(charStyles, 'character style')}, ${plural(tableStyles, 'table style')}), theme, fonts and numbering definitions, and its settings.`
    )
    if (sect) {
      notes.push(
        `Kept the template's final section: ${sectFacts.length ? sectFacts.join('; ') : 'its page setup'}${headerRefs || footerRefs ? `; ${plural(headerRefs, 'header')} and ${plural(footerRefs, 'footer')} with their text` : ''}.`
      )
    } else {
      notes.push("The template has no final section settings, so Word's defaults decide page size and margins.")
    }
    notes.push(...session.notes, ...session.styleNotes())
    notes.push(`Removed the template's own content: ${plural(gone.paragraphs, 'paragraph')}, ${plural(gone.tables, 'table')} and ${plural(gone.pictures, 'picture')}, with any section breaks inside it.`)
    if (footnotes || endnotes) notes.push(`Removed ${plural(footnotes, 'footnote')} and ${plural(endnotes, 'endnote')} (the separators were kept).`)
    const commentParts = ['comments', 'commentsExtended', 'commentsIds', 'commentsExtensible', 'people'].reduce((n, k) => n + (droppedKinds.get(k) ?? 0), 0)
    if (commentParts) notes.push(`Removed the template's comments (${plural(commentParts, 'comment part')}).`)
    if (droppedKinds.get('customXml')) notes.push(`Removed ${plural(droppedKinds.get('customXml') ?? 0, 'custom XML data part')}.`)
    if (droppedKinds.get('glossaryDocument')) notes.push('Removed the glossary document (building blocks), which Word does not copy into a document made from a template.')
    if (docVars) notes.push('Removed the document variables of the template settings.')
    if (garbage.media || garbage.other) {
      notes.push(`Dropped ${plural(garbage.removed.length, 'part')} only the template's content used (${plural(garbage.media, 'picture or embedded file')}, ${plural(garbage.other, 'other part')}).`)
    }
    notes.push('Document properties were not touched here; OrgAI rewrites them afterwards.')
    return { buffer, notes }
  } catch (e) {
    if (e instanceof XmlLiteError) throw new EditRefusal(`A part of this template could not be read safely (${e.message}); ${NO_FILE}`)
    throw e
  }
}
