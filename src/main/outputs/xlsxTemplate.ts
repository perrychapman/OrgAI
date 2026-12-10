/**
 * produce_output xlsx with a `template` (contract stub; the xlsx engineer replaces this body and header).
 * `xlsxFromTemplate(template, workbook)`: the template workbook with the given sheets written into it (a sheet named
 * like a template sheet fills it from its header row down keeping cell styles; others are added). Throws EditRefusal.
 */
import type { OutputWorkbookInput } from '@shared/types'
import type { TemplateResult } from './editCommon'
import { EditRefusal } from './editCommon'

export async function xlsxFromTemplate(template: Buffer, workbook: OutputWorkbookInput): Promise<TemplateResult> {
  void template
  void workbook
  throw new EditRefusal('Excel templates are not supported yet.')
}
