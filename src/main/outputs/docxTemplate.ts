/**
 * produce_output docx with a `template` (contract stub; the docx engineer replaces this body and header).
 * `docxFromTemplate(template, markdown)`: the template's package with its body replaced by the Markdown, rendered with
 * the template's own styles (editDocx.ts rules). Throws EditRefusal with OrgAI's sentence.
 */
import type { TemplateResult } from './editCommon'
import { EditRefusal } from './editCommon'

export async function docxFromTemplate(template: Buffer, markdown: string): Promise<TemplateResult> {
  void template
  void markdown
  throw new EditRefusal('Word templates are not supported yet.')
}
