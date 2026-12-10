/**
 * The template policy of produce_output `template` (pure: bytes in, bytes out; no file system). The template's bytes come
 * from runtime/documentAccess.ts readTemplateForAgent (read_document's access rules) and are never written back; this
 * module judges the package before a builder (docxTemplate.ts, xlsxTemplate.ts, pptxTemplate.ts) copies from it and
 * cleans the result afterwards. Default is refuse: anything this module does not recognise as ordinary styling content
 * is a refusal with its own sentence, and file text (part names, relationship types and targets) travels only as
 * EditRefusal `data`, which the caller fences.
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
 *    any `TargetMode="External"` relationship except an ordinary hyperlink and Word's attached template (stripped by
 *    finalizeTemplateOutput). A relationship part that is too large or not well formed refuses.
 * 5. Sensitivity labels: `docMetadata/LabelInfo.xml`, or `MSIP_Label` in `docProps/custom.xml` or any `customXml/` item,
 *    refuse (OrgAI neither copies nor drops labels); a custom part too large to check refuses.
 *
 * finalizeTemplateOutput (after the builder, which leaves docProps alone): rewrites `docProps/core.xml` (title = the
 * produce title, creator and lastModifiedBy "OrgAI", created and modified now, nothing else) and `docProps/app.xml`
 * (Application only: the counts, Company, Manager, HyperlinkBase and TitlesOfParts are not kept because they would not
 * be exact); removes custom properties, the thumbnail, custom XML items, digital signatures, comment authors and people
 * parts, printer settings and Word's `attachedTemplate` link, each with its relationships and content types; and says
 * what it removed. The template input buffer is never modified.
 */
import JSZip from 'jszip'
import { OUTPUT_FILE_MAX_BYTES } from '@shared/types'
import { checkEditablePackage, type EditFormat } from './editDocument'
import { EditRefusal, type TemplateResult } from './editCommon'
import { parseXml } from './xmlLite'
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
  tooManyParts: 'The template has too many relationship parts, so OrgAI did not use it.'
} as const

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
  [/^customUI\//i, 'customUi']
]

/** Content types of the same families (a part under another name still refuses). */
const REFUSED_CONTENT_TYPE = /oleObject|activeX|externalLink|spreadsheetml\.connections|queryTable|pivotCache|pivotTable|macrosheet|dialogsheet|ms-office\.vbaProject/i

/** Relationship types (last segment) that refuse whatever their target. */
const REFUSED_REL_TYPES = new Set(
  [
    'oleObject', 'package', 'control', 'activeXControlBinary', 'activeXControl', 'ctrlProp', 'externalLink', 'externalLinkPath', 'connections', 'queryTable',
    'pivotCacheDefinition', 'pivotCacheRecords', 'pivotTable', 'subDocument', 'frame', 'vbaProject', 'vbaProjectSignature', 'macrosheet', 'dialogsheet',
    'slicer', 'slicerCache', 'timeline', 'timelineCache', 'mailMergeSource', 'customUI', 'extensibility'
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
    }
  }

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
  person: 'comment authors'
}

/** What a relationship type strips as, or undefined ('origin' and 'signature' count only under digital-signature/). */
function strippedRelLabel(type: string): string | undefined {
  const tail = relTail(type)
  if (tail === 'origin' || tail === 'signature') return /digital-signature/i.test(type) ? 'the digital signature' : undefined
  return STRIPPED_REL_TYPES[tail]
}

const isoNoMillis = (d: Date): string => d.toISOString().replace(/\.\d{3}Z$/, 'Z')

/**
 * The template-built file with the template's identity removed. `title` is the produce_output title. Never changes `buf`.
 * Returns the new bytes and notes saying what was removed or reset (OrgAI's sentences).
 */
export async function finalizeTemplateOutput(buf: Buffer, format: EditFormat, title: string, now: Date = new Date()): Promise<TemplateResult> {
  void format
  const zip = await JSZip.loadAsync(buf)
  const removed = new Set<string>()
  const dropped = new Set<string>()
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
    for (const r of relItems(text)) {
      const target = r.external ? null : resolveTarget(dir, r.target)
      const byType = strippedRelLabel(r.type)
      if ((target !== null && dropped.has(target)) || byType !== undefined) {
        next = next.replace(r.raw, '')
        removed.add(byType ?? labelForPart(target ?? ''))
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
  const notes = ["The template's author, company, custom properties and other document properties were not copied; the file's properties are OrgAI's."]
  if (removed.size) notes.push(`Removed from the template copy: ${[...removed].sort().join(', ')}.`)
  return { buffer: out, notes }
}

function labelForPart(part: string): string {
  for (const [re, label] of STRIPPED_PARTS) if (re.test(part)) return label
  return 'linked parts'
}
