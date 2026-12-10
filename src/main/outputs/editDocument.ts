/**
 * edit_document's format half (pure: bytes in, bytes out; no file system). Called by runtime/documentEdit.ts inside the
 * outputs service's per-project write queue, through the shared heavy queue. In order:
 * 1. The extension picks the format: .xlsx, .docx, .pptx only. Macro-enabled names (.xlsm, .docm, .pptm and their
 *    templates) and legacy binary names (.xls, .doc, .ppt) refuse with their own sentence.
 * 2. The bytes: at most OUTPUT_PPTX_TOTAL_MAX_BYTES (40 MB, read_document's own cap); an OLE compound file
 *    (password-protected OOXML is an encrypted OLE container, as are the legacy formats) refuses; anything that is not a
 *    zip refuses.
 * 3. zipGuard: zipProblem and zipVerifyEntries before JSZip (or exceljs, which uses JSZip) reads one byte of an entry.
 * 4. The package: no vbaProject.bin / vbaData.xml anywhere; `[Content_Types].xml` (at most 1 MB, parsed by xmlLite)
 *    must declare the format's own main content type, and no content type may be macro-enabled.
 * 5. The operations: 1..EDIT_DOCUMENT_OPERATIONS_MAX objects, each an op of this format (DOCUMENT_EDIT_OPS). Field rules
 *    and caps are each editor's (editXlsx.ts, editDocx.ts, editPptx.ts; formulas in editFormula.ts).
 * 6. The result: at most OUTPUT_FILE_MAX_BYTES, passes zipGuard again and reads back through the same reader the
 *    previews use (loadXlsxWorkbook, previewDocxBuffer, previewPptxBuffer); otherwise nothing is written.
 * Every refusal is an EditRefusal: OrgAI's sentence plus file text as `data` (the caller fences it).
 */
import JSZip from 'jszip'
import { DOCUMENT_EDIT_OPS, EDIT_DOCUMENT_OPERATIONS_MAX, OUTPUT_FILE_MAX_BYTES, OUTPUT_PPTX_TOTAL_MAX_BYTES } from '@shared/types'
import type { DocumentEditOperation } from '@shared/types'
import { EditRefusal, opLabel, type DocxEditOperation, type EditResult, type PptxEditOperation, type XlsxEditOperation } from './editCommon'
import type { DeckImageReader } from './pptxWrite'
import { parseXml } from './xmlLite'
import { zipEntrySize, zipProblem, zipVerifyEntries } from './zipGuard'

export type EditFormat = 'xlsx' | 'docx' | 'pptx'

const FORMAT_WORD: Record<EditFormat, string> = { xlsx: 'an Excel workbook', docx: 'a Word document', pptx: 'a PowerPoint deck' }

export const MAIN_CONTENT_TYPES: Record<EditFormat, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'
}

const CONTENT_TYPES_MAX_BYTES = 1024 * 1024

export const EDIT_SENTENCES = {
  macroName: 'Macro-enabled Office files (.xlsm, .docm, .pptm and their templates) are never edited by OrgAI. Ask the user to save a copy without macros (.xlsx, .docx or .pptx) if it should be changed.',
  legacyName: 'Legacy binary Office files (.xls, .doc, .ppt) cannot be edited by OrgAI. Ask the user to save the file as .xlsx, .docx or .pptx first; read_document cannot read them either.',
  otherName: 'edit_document changes .xlsx, .docx and .pptx files only. Use your own Edit or Write tool for text files.',
  empty: 'This file is empty, so there is nothing to edit. Create it with produce_output instead.',
  tooLarge: 'This file is larger than 40 MB, so OrgAI does not edit it. Ask the user to edit it in Office.',
  ole: 'This file is password-protected or a legacy binary Office file, so OrgAI cannot edit it. Ask the user for an unprotected .xlsx, .docx or .pptx copy.',
  notZip: (f: EditFormat): string => `This file is named like ${FORMAT_WORD[f]} but is not one inside, so OrgAI did not edit it. Ask the user what it is.`,
  unsafeZip: 'This file failed OrgAI\'s archive safety check, so it was not opened or edited.',
  macros: 'This file contains macros (VBA), so OrgAI does not edit it. Ask the user to save a copy without macros if it should be changed.',
  wrongType: (f: EditFormat): string => `This file is not ${FORMAT_WORD[f]} that OrgAI can edit (its main part has another content type, for example a template, a macro-enabled file or strict Open XML). Ask the user to save it as a normal ${f} file.`,
  noOps: 'edit_document needs at least one operation in `operations`.',
  tooManyOps: `edit_document takes at most ${EDIT_DOCUMENT_OPERATIONS_MAX} operations in one call; split the change into several calls.`,
  resultTooLarge: 'The edited file would be larger than 50 MB, so nothing was written.',
  readBack: 'The edited file did not read back cleanly, so nothing was written. Try fewer or simpler operations, or tell the user.'
} as const

/** The format for a path by its extension, or the refusal sentence. */
export function editFormatOf(path: string): EditFormat | { refused: string } {
  const m = /\.([A-Za-z0-9]+)$/.exec(path)
  const ext = m ? m[1]!.toLowerCase() : ''
  if (ext === 'xlsx' || ext === 'docx' || ext === 'pptx') return ext
  if (['xlsm', 'xltm', 'xlam', 'docm', 'dotm', 'pptm', 'potm', 'ppsm', 'ppam', 'xlsb'].includes(ext)) return { refused: EDIT_SENTENCES.macroName }
  if (['xls', 'doc', 'ppt', 'pps', 'xlt', 'dot', 'pot'].includes(ext)) return { refused: EDIT_SENTENCES.legacyName }
  return { refused: EDIT_SENTENCES.otherName }
}

const startsWith = (buf: Buffer, ...bytes: number[]): boolean => buf.length >= bytes.length && bytes.every((b, i) => buf[i] === b)

/** Steps 2 to 4: throws EditRefusal; returns nothing (the editors load the package themselves). */
export async function checkEditablePackage(buf: Buffer, format: EditFormat): Promise<void> {
  if (buf.length === 0) throw new EditRefusal(EDIT_SENTENCES.empty)
  if (buf.length > OUTPUT_PPTX_TOTAL_MAX_BYTES) throw new EditRefusal(EDIT_SENTENCES.tooLarge)
  if (startsWith(buf, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) throw new EditRefusal(EDIT_SENTENCES.ole)
  if (!startsWith(buf, 0x50, 0x4b, 0x03, 0x04)) throw new EditRefusal(EDIT_SENTENCES.notZip(format))
  const problem = zipProblem(buf) ?? zipVerifyEntries(buf)
  if (problem) throw new EditRefusal(EDIT_SENTENCES.unsafeZip, [problem])
  const ctSize = zipEntrySize(buf, '[Content_Types].xml')
  if (ctSize === null || ctSize > CONTENT_TYPES_MAX_BYTES) throw new EditRefusal(EDIT_SENTENCES.notZip(format))
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(buf)
  } catch {
    throw new EditRefusal(EDIT_SENTENCES.notZip(format))
  }
  const names = Object.keys(zip.files)
  if (names.some((n) => /(^|\/)vba(Project\.bin|Data\.xml|ProjectSignature[A-Za-z]*\.bin)$/i.test(n))) throw new EditRefusal(EDIT_SENTENCES.macros)
  const ctFile = zip.file('[Content_Types].xml')
  if (!ctFile) throw new EditRefusal(EDIT_SENTENCES.notZip(format))
  let types: string[]
  try {
    const root = parseXml(await ctFile.async('string'), { maxElements: 50_000 })
    types = root.children.filter((c) => c.name === 'Override' || c.name === 'Default').map((c) => c.attrs.ContentType ?? '')
  } catch {
    throw new EditRefusal(EDIT_SENTENCES.notZip(format))
  }
  if (types.some((t) => /macroEnabled|vbaProject|vbaData/i.test(t))) throw new EditRefusal(EDIT_SENTENCES.macros)
  if (!types.includes(MAIN_CONTENT_TYPES[format])) throw new EditRefusal(EDIT_SENTENCES.wrongType(format))
}

/** Step 5: the shape of the list (fields are the editors'). Throws EditRefusal. */
export function checkOperations(raw: unknown, format: EditFormat): DocumentEditOperation[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new EditRefusal(EDIT_SENTENCES.noOps)
  if (raw.length > EDIT_DOCUMENT_OPERATIONS_MAX) throw new EditRefusal(EDIT_SENTENCES.tooManyOps)
  const allowed = DOCUMENT_EDIT_OPS[format]
  raw.forEach((o, i) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new EditRefusal(`Operation ${i + 1} must be an object with an "op" field.`)
    const op = (o as { op?: unknown }).op
    if (typeof op !== 'string' || !(allowed as readonly string[]).includes(op)) {
      const known = Object.values(DOCUMENT_EDIT_OPS).some((l) => (l as readonly string[]).includes(op as string))
      throw new EditRefusal(
        known
          ? `${opLabel(i, String(op))} does not apply to ${FORMAT_WORD[format]}. Its operations are: ${allowed.join(', ')}.`
          : `Operation ${i + 1} has an unknown "op". ${FORMAT_WORD[format][0]!.toUpperCase()}${FORMAT_WORD[format].slice(1)} takes: ${allowed.join(', ')}.`
      )
    }
  })
  return raw as DocumentEditOperation[]
}

/** Test seam: the editors and readers (default the real modules, loaded lazily so exceljs and mammoth load on first use). */
export interface EditDeps {
  editXlsx?: (buf: Buffer, ops: XlsxEditOperation[]) => Promise<EditResult>
  editDocx?: (buf: Buffer, ops: DocxEditOperation[]) => Promise<EditResult>
  editPptx?: (buf: Buffer, ops: PptxEditOperation[], images: DeckImageReader) => Promise<EditResult>
  readsBack?: (buf: Buffer, format: EditFormat) => Promise<boolean>
}

export async function readsBackDefault(buf: Buffer, format: EditFormat): Promise<boolean> {
  if (zipProblem(buf) ?? zipVerifyEntries(buf)) return false
  if (format === 'xlsx') {
    const r = await (await import('./preview')).loadXlsxWorkbook(buf)
    return 'wb' in r
  }
  if (format === 'docx') return (await (await import('./preview')).previewDocxBuffer(buf)).kind !== 'none'
  return (await (await import('./pptxPreview')).previewPptxBuffer(buf)).kind !== 'none'
}

/** Steps 2 to 6. Throws EditRefusal (or an Error the caller words as "could not edit"). */
export async function editOfficeBuffer(buf: Buffer, format: EditFormat, rawOps: unknown, images: DeckImageReader, deps: EditDeps = {}): Promise<EditResult> {
  const ops = checkOperations(rawOps, format)
  await checkEditablePackage(buf, format)
  let r: EditResult
  if (format === 'xlsx') r = await (deps.editXlsx ?? (await import('./editXlsx')).editXlsx)(buf, ops as XlsxEditOperation[])
  else if (format === 'docx') r = await (deps.editDocx ?? (await import('./editDocx')).editDocx)(buf, ops as DocxEditOperation[])
  else r = await (deps.editPptx ?? (await import('./editPptx')).editPptx)(buf, ops as PptxEditOperation[], images)
  if (r.buffer.length > OUTPUT_FILE_MAX_BYTES) throw new EditRefusal(EDIT_SENTENCES.resultTooLarge)
  if (!(await (deps.readsBack ?? readsBackDefault)(r.buffer, format))) throw new EditRefusal(EDIT_SENTENCES.readBack)
  return r
}
