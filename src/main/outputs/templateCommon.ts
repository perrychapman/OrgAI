/**
 * The template policy of produce_output `template` (pure: bytes in, bytes out; no file system). The template's bytes come
 * from runtime/documentAccess.ts readTemplateForAgent (read_document's access rules) and are never written back; this
 * module judges the package before a builder (docxTemplate.ts, xlsxTemplate.ts, pptxTemplate.ts) copies from it and
 * cleans the result afterwards. EXTERNAL relationships are an allowlist (default refuse: only http, https and mailto
 * hyperlinks pass, and Word's attachedTemplate, which is stripped). INTERNAL relationship types and content types are
 * denylists of active families, so an unknown internal part type passes. Each refusal has its own sentence, and file text
 * (part names, relationship types and targets) travels only as EditRefusal `data`, which the caller fences.
 *
 * checkTemplatePackage (throws EditRefusal), in order:
 * 1. editDocument.ts checkEditablePackage: size, OLE, zip, zipGuard (zipProblem, zipVerifyEntries), macros (VBA parts and
 *    macro-enabled content types), encryption (an OLE container), the format's main content type (a .dotx / .xltx / .potx
 *    main part is another content type and refuses there).
 * 2. Part names: external workbook links (`xl/externalLinks/`), OLE and embedded objects, ActiveX and form controls
 *    (`embeddings/`, `activeX/`, `ctrlProps/`, `oleObject*`), data connections, query tables and pivot caches and tables,
 *    Excel 4 macro and dialog sheets, the Office UI customisation (`customUI/`).
 * 3. Content types: the same families by content type (so a part under another name still refuses).
 * 4. Every `.rels` part, parsed with xmlLite under caps: a relationship of an active or linking type (OLE, package, control,
 *    external link, connection, query table, pivot, sub document, frame, VBA, slicer, mail merge, ...) refuses, and so does
 *    any `TargetMode="External"` relationship except a hyperlink to `http://`, `https://` or `mailto:` (any other hyperlink
 *    target refuses: file:, a share, ...) and Word's attached template (stripped by finalizeTemplateOutput). Content that runs
 *    or fetches on open refuses too: Word altChunk (`aFChunk`) relationships and web extensions / task panes (relationship
 *    types and `webextensions/` parts). A relationship part that is too large or not well formed refuses.
 * 5. Sensitivity labels: `docMetadata/LabelInfo.xml`, or `MSIP_Label` in `docProps/custom.xml` or any `customXml/` item,
 *    refuse (OrgAI neither copies nor drops labels); a custom part too large to check refuses.
 * 6. docx only: every `.xml` part of the package besides the main part, in any folder (headers, footers, settings, styles,
 *    numbering, notes), except parts removed anyway (comments, people, glossary, docProps, customXml, signatures), is read with xmlLite and a field code (`w:fldSimple@w:instr`, or `w:instrText` runs joined per
 *    field) naming DDE, DDEAUTO, INCLUDEPICTURE, INCLUDETEXT, LINK or IMPORT refuses: the new file has no Mark of the Web, so
 *    the field would run or fetch on open. A part too large or not well formed refuses.
 *
 * finalizeTemplateOutput (after the builder, which leaves docProps alone): rewrites `docProps/core.xml` (title = the
 * produce title, creator and lastModifiedBy "OrgAI", created and modified now, nothing else) and `docProps/app.xml`
 * (Application only: the counts, Company, Manager, HyperlinkBase and TitlesOfParts are not kept because they would not
 * be exact); removes custom properties, the thumbnail, custom XML items, digital signatures, comment authors and people
 * parts, printer settings, threaded comments (with the person parts they name), Word's `attachedTemplate` link and the
 * `w:mailMerge` settings, each with its relationships and content types; removes every attribute in a kept part
 * (`r:id`, `r:embed`, ...) that pointed at a removed relationship (a pointer-only `p:custData` element goes whole); and
 * says what it removed. Author names inside kept content (legacy workbook comment authors, tracked-change authors in
 * kept Word parts) are not removed, and the notes say so when present. The template input buffer is never modified.
 */
import JSZip from 'jszip'
import { OUTPUT_FILE_MAX_BYTES } from '@shared/types'
import { checkEditablePackage, type EditFormat } from './editDocument'
import { EditRefusal, type TemplateResult } from './editCommon'
import { scanXml, type Node } from './editDocx'
import { parseXml, type XmlEl } from './xmlLite'
import { zipEntrySize } from './zipGuard'

export const TEMPLATE_REFUSALS = {
  externalLinks: 'The template links to other workbooks (external links), so OrgAI does not copy it. Ask the user for a copy without external links (in Excel: Data, Edit Links, Break Link).',
  embedded: 'The template contains embedded or linked objects (OLE, ActiveX or form controls), so OrgAI does not copy it. Ask the user for a copy without them.',
  connections: 'The template contains data connections, queries, or pivot tables, so OrgAI does not copy it. Ask the user for a copy without them.',
  customUi: 'The template customises the Office ribbon or menus, so OrgAI does not copy it. Ask the user for a plain copy.',
  externalRel: 'The template points outside itself with a link that is not an ordinary hyperlink (a linked image, object, data source or sub-document), so OrgAI does not copy it. Ask the user for a copy without it.',
  activeRel: 'The template has a relationship to an active or linked part (an object, control, connection or macro part), so OrgAI does not copy it. Ask the user for a plain copy.',
  relsUnreadable: 'A relationship part of the template is too large or could not be read, so OrgAI did not use the template.',
  label: 'The template carries a sensitivity label; OrgAI does not copy or drop labels, so it did not use this template. Ask the user for a copy without the label.',
  customTooLarge: 'The template has a custom property or custom XML part that is too large for OrgAI to check for a sensitivity label, so it did not use the template.',
  tooManyParts: 'The template has too many relationship parts, so OrgAI did not use it.',
  webExtension: 'The template contains a web add-in (a web extension or task pane) that runs when the file is opened, so OrgAI does not copy it. Ask the user for a copy without it.',
  linkTarget: 'The template has a hyperlink that does not point to a web or email address (http, https or mailto), so OrgAI does not copy it. Ask the user for a copy without that link.',
  activeField: 'A part of the template that OrgAI keeps (a header, footer or setting) has a field that runs or fetches something when the file is opened (DDE, LINK, INCLUDEPICTURE, INCLUDETEXT or IMPORT), so OrgAI does not copy it. Ask the user for a copy without that field.',
  keptPartUnreadable: 'A part of the template that OrgAI keeps (a header, footer or setting) is too large or could not be read to check for fields that run when the file is opened, so OrgAI did not use the template.'
} as const

const SAFE_LINK = /^(https?:\/\/|mailto:)/i
/** Word field names that run a program or fetch another file when the document is opened. */
const ACTIVE_FIELD = /\b(DDE|DDEAUTO|INCLUDEPICTURE|INCLUDETEXT|LINK|IMPORT)\b/i
const KEPT_PART_MAX_BYTES = 8 * 1024 * 1024
const KEPT_PARTS_MAX = 300

const RELS_MAX_BYTES = 1024 * 1024
const RELS_PARTS_MAX = 2000
const CUSTOM_PART_MAX_BYTES = 1024 * 1024
const CUSTOM_XML_ITEMS_MAX = 100
const DATUM_MAX = 200

/** Part-name families that refuse, with the sentence for each. */
const REFUSED_PARTS: Array<[RegExp, keyof typeof TEMPLATE_REFUSALS]> = [
  [/^xl\/externalLinks\//i, 'externalLinks'],
  [/(^|\/)(embeddings|activeX|ctrlProps)\//i, 'embedded'],
  [/(^|\/)oleObject[^/]*$/i, 'embedded'],
  [/^xl\/(connections\.xml$|queryTables\/|pivotCache\/|pivotTables\/|macrosheets\/|dialogsheets\/)/i, 'connections'],
  [/^customUI\//i, 'customUi'],
  [/(^|\/)webextensions\//i, 'webExtension']
]

/** Content types of the same families (a part under another name still refuses). */
const REFUSED_CONTENT_TYPE = /oleObject|activeX|externalLink|spreadsheetml\.connections|queryTable|pivotCache|pivotTable|macrosheet|dialogsheet|ms-office\.vbaProject/i
const WEB_EXTENSION_CONTENT_TYPE = /webextension/i

/** Relationship types (last segment) that refuse whatever their target. */
const REFUSED_REL_TYPES = new Set(
  [
    'oleObject', 'package', 'control', 'activeXControlBinary', 'activeXControl', 'ctrlProp', 'externalLink', 'externalLinkPath', 'connections', 'queryTable',
    'pivotCacheDefinition', 'pivotCacheRecords', 'pivotTable', 'subDocument', 'frame', 'vbaProject', 'vbaProjectSignature', 'macrosheet', 'dialogsheet',
    'slicer', 'slicerCache', 'timeline', 'timelineCache', 'mailMergeSource', 'mailMergeHeaderSource', 'customUI', 'extensibility', 'aFChunk', 'webextension', 'webextensiontaskpanes'
  ].map((s) => s.toLowerCase())
)

const relTail = (type: string): string => type.replace(/^.*\/relationships\//i, '').replace(/^.*\//, '').toLowerCase()

/** The package path a relationship `target` of the part `owner` names (null when it climbs out of the package). */
function resolveTarget(ownerDir: string, target: string): string | null {
  const parts = target.startsWith('/') ? [] : ownerDir.split('/').filter(Boolean)
  for (const seg of target.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (!parts.length) return null
      parts.pop()
    } else parts.push(seg)
  }
  return parts.join('/')
}

/** The folder of the part a `.rels` file belongs to ('' for the package's own `_rels/.rels`): its targets resolve from here. */
function relsDir(relsName: string): string {
  const at = relsName.indexOf('/_rels/')
  return at < 0 ? '' : relsName.slice(0, at)
}

interface RelItem {
  id: string
  type: string
  target: string
  external: boolean
  /** The raw `<Relationship .../>` text (for splicing). */
  raw: string
}

const REL_ELEMENT = /<Relationship\b(?:"[^"]*"|'[^']*'|[^>"'])*>(?:\s*<\/Relationship>)?/g

function relItems(text: string): RelItem[] {
  const out: RelItem[] = []
  for (const m of text.matchAll(REL_ELEMENT)) {
    const el = parseXml(m[0].endsWith('/>') || m[0].includes('</Relationship>') ? m[0] : `${m[0].slice(0, -1)}/>`, { maxElements: 4 })
    out.push({ id: el.attrs.Id ?? '', type: el.attrs.Type ?? '', target: el.attrs.Target ?? '', external: /^external$/i.test(el.attrs.TargetMode ?? ''), raw: m[0] })
  }
  return out
}

async function textOf(zip: JSZip, name: string): Promise<string> {
  const f = zip.file(name)
  if (!f) throw new EditRefusal(TEMPLATE_REFUSALS.relsUnreadable)
  return f.async('string')
}

/** The first field instruction in `el` (document order) that names an active field, or null. Complex fields are rebuilt from their instrText runs. */
function activeFieldIn(root: XmlEl): string | null {
  const open: Array<{ code: string; done: boolean }> = []
  const test = (code: string): string | null => (ACTIVE_FIELD.test(code) ? code.trim() : null)
  const stack: XmlEl[] = [root]
  while (stack.length) {
    const el = stack.pop() as XmlEl
    let hit: string | null = null
    if (el.name === 'fldSimple') {
      const key = Object.keys(el.attrs).find((k) => k === 'instr' || k.endsWith(':instr'))
      if (key) hit = test(el.attrs[key] ?? '')
    } else if (el.name === 'fldChar') {
      const key = Object.keys(el.attrs).find((k) => k === 'fldCharType' || k.endsWith(':fldCharType'))
      const kind = key ? el.attrs[key] : ''
      if (kind === 'begin') open.push({ code: '', done: false })
      else if (kind === 'separate') {
        const top = open[open.length - 1]
        if (top && !top.done) {
          top.done = true
          hit = test(top.code)
        }
      } else if (kind === 'end') {
        const top = open.pop()
        if (top && !top.done) hit = test(top.code)
      }
    } else if (el.name === 'instrText') {
      const top = open[open.length - 1]
      if (top && !top.done) top.code += el.text
      else hit = test(el.text)
    }
    if (hit !== null) return hit
    for (let i = el.children.length - 1; i >= 0; i--) stack.push(el.children[i] as XmlEl)
  }
  for (const f of open) {
    const hit = f.done ? null : test(f.code)
    if (hit !== null) return hit
  }
  return null
}

/**
 * The docx parts the template keeps besides document.xml (headers, footers, settings, styles, numbering, notes) are read
 * for field codes that run or fetch when the file is opened. The new file has no Mark of the Web, so such a field must not
 * be copied. Over the size cap, not well formed, or too many parts: refuse.
 */
async function checkKeptWordParts(zip: JSZip, buf: Buffer, names: string[]): Promise<void> {
  const rootText = zip.file('_rels/.rels') ? await textOf(zip, '_rels/.rels') : ''
  const mainRel = relItems(rootText).find((r) => !r.external && /\/officeDocument$/i.test(r.type))
  const main = ((mainRel && resolveTarget('', mainRel.target)) || 'word/document.xml').toLowerCase()
  // Every XML part wherever it lives (a header at word/h/header1.xml, a part outside word/ a relationship points at), except
  // the main part (rebuilt) and what the builder or finalizeTemplateOutput removes anyway: comments and people parts, the
  // glossary, custom XML items, document properties and signatures. Not scanning a kept part would be a bypass, so the rule
  // is an exclusion list, not a folder.
  const parts = names.filter(
    (n) =>
      /\.xml$/i.test(n) &&
      n.toLowerCase() !== main &&
      n.toLowerCase() !== '[content_types].xml' &&
      !/^(docProps|customXml|_xmlsignatures)\//i.test(n) &&
      !/^word\/glossary\//i.test(n) &&
      !/^word\/(comments[^/]*|people)\.xml$/i.test(n)
  )
  if (parts.length > KEPT_PARTS_MAX) throw new EditRefusal(TEMPLATE_REFUSALS.keptPartUnreadable)
  for (const name of parts) {
    const size = zipEntrySize(buf, name)
    if (size === null || size > KEPT_PART_MAX_BYTES) throw new EditRefusal(TEMPLATE_REFUSALS.keptPartUnreadable, [`Part: ${name.slice(0, DATUM_MAX)}`])
    let hit: string | null
    try {
      hit = activeFieldIn(parseXml(await textOf(zip, name), { maxElements: 200_000 }))
    } catch {
      throw new EditRefusal(TEMPLATE_REFUSALS.keptPartUnreadable, [`Part: ${name.slice(0, DATUM_MAX)}`])
    }
    if (hit !== null) throw new EditRefusal(TEMPLATE_REFUSALS.activeField, [`Part: ${name.slice(0, DATUM_MAX)}`, `Field: ${hit.slice(0, DATUM_MAX)}`])
  }
}

/** Throws EditRefusal when the template package is one OrgAI will not copy. */
export async function checkTemplatePackage(buf: Buffer, format: EditFormat): Promise<void> {
  await checkEditablePackage(buf, format)
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(buf)
  } catch {
    throw new EditRefusal(TEMPLATE_REFUSALS.relsUnreadable)
  }
  const names = Object.keys(zip.files).filter((n) => !zip.files[n]!.dir)

  for (const name of names) {
    for (const [re, key] of REFUSED_PARTS) if (re.test(name)) throw new EditRefusal(TEMPLATE_REFUSALS[key], [`Part: ${name.slice(0, DATUM_MAX)}`])
  }

  // Content types (checkEditablePackage already parsed them once; the families here are the template's own).
  const ct = parseXml(await textOf(zip, '[Content_Types].xml'), { maxElements: 50_000 })
  for (const c of ct.children) {
    const type = c.attrs.ContentType ?? ''
    if (REFUSED_CONTENT_TYPE.test(type)) throw new EditRefusal(TEMPLATE_REFUSALS.embedded, [`Content type: ${type.slice(0, DATUM_MAX)}`])
    if (WEB_EXTENSION_CONTENT_TYPE.test(type)) throw new EditRefusal(TEMPLATE_REFUSALS.webExtension, [`Content type: ${type.slice(0, DATUM_MAX)}`])
  }

  // Every relationships part.
  const relsParts = names.filter((n) => /\.rels$/i.test(n))
  if (relsParts.length > RELS_PARTS_MAX) throw new EditRefusal(TEMPLATE_REFUSALS.tooManyParts)
  for (const name of relsParts) {
    const size = zipEntrySize(buf, name)
    if (size === null || size > RELS_MAX_BYTES) throw new EditRefusal(TEMPLATE_REFUSALS.relsUnreadable, [`Part: ${name.slice(0, DATUM_MAX)}`])
    let items: RelItem[]
    try {
      const text = await textOf(zip, name)
      // Well formed under xmlLite's caps, and the splice pattern sees every relationship the parser does (else refuse).
      const root = parseXml(text, { maxElements: 50_000 })
      items = relItems(text)
      if (items.length !== root.children.filter((c) => c.name === 'Relationship').length) throw new Error('relationships differ')
    } catch {
      throw new EditRefusal(TEMPLATE_REFUSALS.relsUnreadable, [`Part: ${name.slice(0, DATUM_MAX)}`])
    }
    for (const r of items) {
      const tail = relTail(r.type)
      const shown = [`Part: ${name.slice(0, DATUM_MAX)}`, `Relationship type: ${r.type.slice(0, DATUM_MAX)}`]
      if (REFUSED_REL_TYPES.has(tail)) throw new EditRefusal(TEMPLATE_REFUSALS.activeRel, shown)
      if (r.external && tail !== 'hyperlink' && tail !== 'attachedtemplate') throw new EditRefusal(TEMPLATE_REFUSALS.externalRel, [...shown, `Target: ${r.target.slice(0, DATUM_MAX)}`])
      // An external hyperlink (pptx hlinkClick / hlinkHover included) goes to the web or a mail address, never to a file or share.
      if (r.external && tail === 'hyperlink' && !SAFE_LINK.test(r.target)) throw new EditRefusal(TEMPLATE_REFUSALS.linkTarget, [...shown, `Target: ${r.target.slice(0, DATUM_MAX)}`])
    }
  }

  if (format === 'docx') await checkKeptWordParts(zip, buf, names)

  // Sensitivity labels.
  if (names.some((n) => /^docMetadata\/LabelInfo\.xml$/i.test(n))) throw new EditRefusal(TEMPLATE_REFUSALS.label)
  const custom = names.filter((n) => /^docProps\/custom\.xml$/i.test(n) || /^customXml\//i.test(n))
  if (custom.filter((n) => /^customXml\/[^/]+$/i.test(n)).length > CUSTOM_XML_ITEMS_MAX) throw new EditRefusal(TEMPLATE_REFUSALS.customTooLarge)
  for (const name of custom) {
    if (/\.rels$/i.test(name)) continue
    const size = zipEntrySize(buf, name)
    if (size === null || size > CUSTOM_PART_MAX_BYTES) throw new EditRefusal(TEMPLATE_REFUSALS.customTooLarge, [`Part: ${name.slice(0, DATUM_MAX)}`])
    if (/MSIP_Label/i.test(await textOf(zip, name))) throw new EditRefusal(TEMPLATE_REFUSALS.label)
  }
}

// ---------- finalize ----------

const CORE_TYPE = 'application/vnd.openxmlformats-package.core-properties+xml'
const CORE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties'
const APP_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties'

// eslint-disable-next-line no-control-regex
const XML_BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g
const esc = (s: string): string => s.replace(XML_BAD, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Parts removed by name (everything else is found through relationships). */
const STRIPPED_PARTS: Array<[RegExp, string]> = [
  [/^docProps\/custom\.xml$/i, 'custom properties'],
  [/^docProps\/thumbnail\.[A-Za-z0-9]+$/i, 'the thumbnail'],
  [/^customXml\//i, 'custom XML data'],
  [/^_xmlsignatures\//i, 'the digital signature'],
  [/^word\/people\.xml$/i, 'comment authors'],
  [/^ppt\/(commentAuthors|authors)\.xml$/i, 'comment authors'],
  [/^ppt\/(comments|authors)\//i, 'comment authors'],
  [/^xl\/persons\//i, 'comment authors'],
  // Threaded comments name their authors by person id, so they go with the persons (and their text is the template's).
  [/^xl\/threadedComments\//i, 'threaded comments'],
  [/(^|\/)printerSettings\/[^/]+$/i, 'printer settings']
]

/** Relationship types removed whatever their target (last segment, lower case) and what to call them. */
const STRIPPED_REL_TYPES: Record<string, string> = {
  customxml: 'custom XML data',
  attachedtemplate: "Word's attached template link",
  thumbnail: 'the thumbnail',
  'custom-properties': 'custom properties',
  origin: 'the digital signature',
  signature: 'the digital signature',
  people: 'comment authors',
  commentauthors: 'comment authors',
  authors: 'comment authors',
  printersettings: 'printer settings',
  person: 'comment authors',
  threadedcomment: 'threaded comments',
  mailmergesource: 'the mail merge data source',
  mailmergeheadersource: 'the mail merge data source'
}

/** What a relationship type strips as, or undefined ('origin' and 'signature' count only under digital-signature/). */
function strippedRelLabel(type: string): string | undefined {
  const tail = relTail(type)
  if (tail === 'origin' || tail === 'signature') return /digital-signature/i.test(type) ? 'the digital signature' : undefined
  return STRIPPED_REL_TYPES[tail]
}

/** The part a `.rels` part belongs to (null for the package's own `_rels/.rels`). */
function ownerOfRels(relsName: string): string | null {
  const at = relsName.lastIndexOf('/_rels/')
  if (at < 0 || !relsName.toLowerCase().endsWith('.rels')) return null
  return `${relsName.slice(0, at)}/${relsName.slice(at + 7, -5)}`
}

const REL_NAMESPACE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const ATTRIBUTE = /(\s+)([^\s=/<>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
/** Elements that are only a pointer to a removed part, so they go whole (the pointer is a required attribute). */
const POINTER_ELEMENTS = new Set(['custData'])

/** `text` without the attributes in the relationships namespace (r:id, r:embed, r:link, ...) whose value is one of `ids`. */
function dropDanglingRefs(text: string, ids: Set<string>): string {
  const prefixes = new Set<string>()
  for (const m of text.matchAll(/xmlns:([A-Za-z_][\w.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) if ((m[2] ?? m[3]) === REL_NAMESPACE) prefixes.add(m[1] as string)
  if (!prefixes.size) return text
  const edits: Array<[number, number, string]> = []
  const stack = [scanXml(text)]
  while (stack.length) {
    const n = stack.pop() as Node
    for (const k of n.kids) stack.push(k)
    const tag = text.slice(n.start, n.openEnd)
    let hit = false
    const next = tag.replace(ATTRIBUTE, (all: string, _sp: string, name: string, dq?: string, sq?: string) => {
      const colon = name.indexOf(':')
      if (colon > 0 && prefixes.has(name.slice(0, colon)) && ids.has(dq ?? sq ?? '')) {
        hit = true
        return ''
      }
      return all
    })
    if (!hit) continue
    edits.push(n.selfClose && POINTER_ELEMENTS.has(n.name) ? [n.start, n.end, ''] : [n.start, n.openEnd, next])
  }
  let out = text
  for (const [a, b, s] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + s + out.slice(b)
  return out
}

const isoNoMillis =(d: Date): string => d.toISOString().replace(/\.\d{3}Z$/, 'Z')

/**
 * The template-built file with the template's identity removed. `title` is the produce_output title. Never changes `buf`.
 * Returns the new bytes and notes saying what was removed or reset (OrgAI's sentences).
 */
export async function finalizeTemplateOutput(buf: Buffer, format: EditFormat, title: string, now: Date = new Date()): Promise<TemplateResult> {
  void format
  const zip = await JSZip.loadAsync(buf)
  const removed = new Set<string>()
  const dropped = new Set<string>()
  /** Owner part -> ids of the relationships removed from its rels part (references to them are removed from the part). */
  const goneIds = new Map<string, Set<string>>()
  const all = Object.keys(zip.files).filter((n) => !zip.files[n]!.dir)

  // 1. Which parts go: by name, and by the root relationships that name them.
  for (const name of all) for (const [re, label] of STRIPPED_PARTS) if (re.test(name)) (dropped.add(name), removed.add(label))
  const rootRels = zip.file('_rels/.rels') ? relItems(await textOf(zip, '_rels/.rels')) : []
  for (const r of rootRels) {
    if (r.external) continue
    const label = strippedRelLabel(r.type)
    const target = resolveTarget('', r.target)
    if (label && target && zip.file(target)) (dropped.add(target), removed.add(label))
  }
  // Signature parts hang off the origin part: everything under _xmlsignatures/ is dropped above; a `.sigs` origin elsewhere is too.
  for (const name of all) if (/\.sigs$/i.test(name) && dropped.add(name)) removed.add('the digital signature')
  // A dropped part's own relationships part goes with it.
  for (const name of all) {
    if (/\.rels$/i.test(name)) continue
    const slash = name.lastIndexOf('/')
    const rels = `${slash < 0 ? '' : `${name.slice(0, slash)}/`}_rels/${name.slice(slash + 1)}.rels`
    if (dropped.has(name) && zip.file(rels)) dropped.add(rels)
  }

  // 2. Relationships and content types of what stays.
  for (const name of all) {
    if (!/\.rels$/i.test(name) || dropped.has(name)) continue
    const text = await textOf(zip, name)
    const dir = relsDir(name)
    let next = text
    const owner = ownerOfRels(name)
    for (const r of relItems(text)) {
      const target = r.external ? null : resolveTarget(dir, r.target)
      const byType = strippedRelLabel(r.type)
      if ((target !== null && dropped.has(target)) || byType !== undefined) {
        next = next.replace(r.raw, '')
        removed.add(byType ?? labelForPart(target ?? ''))
        if (owner && r.id) goneIds.set(owner, (goneIds.get(owner) ?? new Set<string>()).add(r.id))
      }
    }
    if (next !== text) zip.file(name, next)
  }
  const ctText = await textOf(zip, '[Content_Types].xml')
  let ctNext = ctText
  for (const m of ctText.matchAll(/<Override\b(?:"[^"]*"|'[^']*'|[^>"'])*>(?:\s*<\/Override>)?/g)) {
    const part = /PartName\s*=\s*"([^"]*)"/.exec(m[0])?.[1] ?? /PartName\s*=\s*'([^']*)'/.exec(m[0])?.[1]
    if (part && dropped.has(part.replace(/^\//, ''))) ctNext = ctNext.replace(m[0], '')
  }
  if (!all.some((n) => /\.sigs$/i.test(n) && !dropped.has(n))) {
    for (const m of ctNext.matchAll(/<Default\b(?:"[^"]*"|'[^']*'|[^>"'])*>(?:\s*<\/Default>)?/g)) {
      if (/Extension\s*=\s*["']sigs["']/i.test(m[0])) ctNext = ctNext.replace(m[0], '')
    }
  }
  // 3. Word's attachedTemplate element (its relationship went above).
  for (const name of all) {
    if (!/^word\/settings\.xml$/i.test(name) || dropped.has(name)) continue
    const s = await textOf(zip, name)
    const t = s.replace(/<(?:[A-Za-z0-9]+:)?attachedTemplate\b(?:"[^"]*"|'[^']*'|[^>"'])*\/>/g, '')
    if (t !== s) {
      zip.file(name, t)
      removed.add("Word's attached template link")
    }
  }
  // Word's mail merge settings (data source, query, header source): a merge that runs when the file is opened. The relationships
  // of its data source go by type above.
  for (const name of all) {
    if (!/^word\/settings\.xml$/i.test(name) || dropped.has(name)) continue
    const s = await textOf(zip, name)
    const hit = scanXml(s).kids.find((k) => k.name === 'mailMerge')
    if (hit) {
      zip.file(name, s.slice(0, hit.start) + s.slice(hit.end))
      removed.add('the mail merge settings')
    }
  }
  // 3b. What stays must not point at a relationship that is gone (printer settings in a sheet's pageSetup, a custom data list).
  for (const [owner, ids] of goneIds) {
    if (dropped.has(owner) || !zip.file(owner) || !/\.xml$/i.test(owner)) continue
    const text = await textOf(zip, owner)
    const next = dropDanglingRefs(text, ids)
    if (next !== text) zip.file(owner, next)
  }
  for (const name of dropped) zip.remove(name)

  // 4. Document properties: rewritten, in the part the package's own relationship names.
  const keptRoot = zip.file('_rels/.rels') ? relItems(await textOf(zip, '_rels/.rels')) : []
  const coreRel = keptRoot.find((r) => !r.external && r.type === CORE_REL)
  const corePath = (coreRel && resolveTarget('', coreRel.target)) || 'docProps/core.xml'
  const created = isoNoMillis(now)
  zip.file(
    corePath,
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title.slice(0, 255))}</dc:title><dc:creator>OrgAI</dc:creator><cp:lastModifiedBy>OrgAI</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${created}</dcterms:modified></cp:coreProperties>`
  )
  if (!coreRel) {
    const rootText = zip.file('_rels/.rels') ? await textOf(zip, '_rels/.rels') : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
    zip.file('_rels/.rels', rootText.replace(/<\/Relationships>\s*$/, '<Relationship Id="rIdOrgAICore" Type="' + CORE_REL + '" Target="docProps/core.xml"/></Relationships>'))
  }
  if (!ctNext.includes(`/${corePath}"`)) ctNext = ctNext.replace(/<\/Types>\s*$/, `<Override PartName="/${corePath}" ContentType="${CORE_TYPE}"/></Types>`)
  zip.file('[Content_Types].xml', ctNext)
  const appRel = keptRoot.find((r) => !r.external && r.type === APP_REL)
  const appPath = appRel ? resolveTarget('', appRel.target) : null
  if (appPath && zip.file(appPath)) {
    zip.file(appPath, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>OrgAI</Application></Properties>')
  }

  const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  if (out.length > OUTPUT_FILE_MAX_BYTES) throw new EditRefusal('The file built from the template would be larger than 50 MB, so nothing was written.')
  const notes = ["The template's document properties (title, subject, keywords, creator, last modified by, company, manager and custom properties) were not copied; the file's properties are OrgAI's."]
  if (removed.size) notes.push(`Removed from the template copy: ${[...removed].sort().join(', ')}.`)
  const left = await namesLeftBehind(zip)
  if (left.length) notes.push(`Names that remain in the copy and were not removed: ${left.join(', ')}.`)
  return { buffer: out, notes }
}

/** Author names that stay in kept parts (OrgAI does not edit these): legacy workbook comments and tracked changes in Word parts. */
async function namesLeftBehind(zip: JSZip): Promise<string[]> {
  const out: string[] = []
  let legacy = false
  let tracked = false
  for (const name of Object.keys(zip.files)) {
    if (zip.files[name]!.dir) continue
    const isComments = /^xl\/comments[^/]*\.xml$/i.test(name)
    const isWord = /^word\/[^/]+\.xml$/i.test(name)
    if (!isComments && !isWord) continue
    const text = await zip.file(name)!.async('string')
    if (isComments && /<(?:[A-Za-z0-9]+:)?author\b/.test(text)) legacy = true
    if (isWord && /\s[A-Za-z0-9]+:author\s*=/.test(text)) tracked = true
  }
  if (legacy) out.push('the author names of legacy comments in the workbook')
  if (tracked) out.push('the author names of tracked changes in kept Word parts (headers, footers, notes)')
  return out
}

function labelForPart(part: string): string {
  for (const [re, label] of STRIPPED_PARTS) if (re.test(part)) return label
  return 'linked parts'
}
