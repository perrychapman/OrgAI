/**
 * Shared contract of the edit_document format editors (editXlsx.ts, editDocx.ts, editPptx.ts), called only by
 * editDocument.ts. An editor receives a buffer that already passed zipGuard (zipProblem and zipVerifyEntries), the
 * main content type check for its format and the macro / encryption checks; it applies every operation in order to an
 * in-memory copy and returns the new bytes, or throws EditRefusal and nothing is written (all or nothing).
 *
 * Wording: `message` is OrgAI's own sentence (the tool shows it after "REFUSED: "); anything copied from the file
 * (sheet names, heading text, part names) goes in `data`, which the caller fences as data. Summary lines may hold file
 * text too: the caller fences all of them.
 */
import type { DocumentEditOperation } from '@shared/types'

export class EditRefusal extends Error {
  /** Strings from the file (names, text) the sentence refers to; shown fenced, never as OrgAI's words. */
  readonly data: string[]
  constructor(message: string, data: string[] = []) {
    super(message)
    this.name = 'EditRefusal'
    this.data = data
  }
}

export interface EditResult {
  buffer: Buffer
  /** One line per operation, in order ("Set 12 cells on Data from B2 to D5.", "Replaced 3 matches."). */
  summary: string[]
  /** Anything worth saying that is not an operation (for example a cache part that was dropped and is rebuilt by Office). */
  notes: string[]
}

export type OpOf<N extends DocumentEditOperation['op']> = Extract<DocumentEditOperation, { op: N }>
export type XlsxEditOperation = OpOf<'set_cells' | 'append_rows' | 'add_sheet' | 'rename_sheet' | 'delete_sheet' | 'set_number_format' | 'set_column_width' | 'set_style' | 'copy_format'>
export type DocxEditOperation = OpOf<'replace_text' | 'append_markdown' | 'insert_markdown_after_heading' | 'set_paragraph_style'>

/**
 * A file produced from a template (produce_output `template`): the new bytes and notes on what was kept, stripped or
 * left out (OrgAI's sentences; names from the file go in quotes and are fenced by the caller). Template builders
 * (docxTemplate.ts, xlsxTemplate.ts, pptxTemplate.ts) throw EditRefusal with a sentence; they get bytes that already
 * passed templateCommon.ts checkTemplatePackage, and templateCommon.ts finalizeTemplateOutput rewrites document
 * properties afterwards, so the builders leave docProps alone.
 */
export interface TemplateResult {
  buffer: Buffer
  notes: string[]
}
export type PptxEditOperation = OpOf<'replace_text' | 'append_slides' | 'delete_slide' | 'set_notes'>

/** "operation 3 (set_cells)": how refusals name an operation (1-based, as the agent wrote them). */
export const opLabel = (index: number, op: string): string => `operation ${index + 1} (${op})`
