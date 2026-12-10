/**
 * produce_output pptx with a `template` (contract stub; the pptx engineer replaces this body and header).
 * `pptxFromTemplate(template, deck, images)`: the template's masters, layouts, theme and slide size with its own slides
 * removed and the deck's slides added through the deck's layouts (editPptx.ts append_slides rules). Throws EditRefusal.
 */
import type { SlideDeckInput } from '@shared/types'
import type { TemplateResult } from './editCommon'
import { EditRefusal } from './editCommon'
import type { DeckImageReader } from './pptxWrite'

export async function pptxFromTemplate(template: Buffer, deck: SlideDeckInput, images: DeckImageReader): Promise<TemplateResult> {
  void template
  void deck
  void images
  throw new EditRefusal('PowerPoint templates are not supported yet.')
}
