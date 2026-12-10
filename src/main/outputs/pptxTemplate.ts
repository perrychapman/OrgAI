/**
 * produce_output pptx with a `template`: `pptxFromTemplate(template, deck, images)` returns the template's slide masters,
 * layouts, theme, notes master and slide size with ALL of its own slides removed and the deck's slides added through the
 * template's layouts (the append_slides rules of editPptx.ts: `layoutName`, else the layout that suits the slide kind,
 * text in real placeholders so fonts, colours and bullets come from the template's master; a slide no layout fits is
 * drawn as positioned shapes on the template's blank layout and a note says so).
 *
 * The caller (templateCommon.ts) has already checked the bytes: zipGuard, the main content type, macros / encryption,
 * the template policy (signatures, external links, OLE, labels). The deck's `size` and `theme` do not apply: the template
 * keeps its own slide size and theme (a note says when they were given). Nothing of the template's slides stays in the
 * result: their notes pages, comments, media, charts, custom shows and section lists go with them, and so do the comment
 * authors, change-tracking info and the preview thumbnail; docProps/app.xml loses the old slide titles and gets the new
 * counts. docProps/core.xml and custom properties are not touched here (templateCommon.ts rewrites document properties
 * afterwards). `template` is only read. Throws EditRefusal with a sentence (names from the file go in `data`).
 * UNVERIFIED: that PowerPoint opens the result (only OrgAI's own reader and structural checks were used).
 */
import type { SlideDeckInput } from '@shared/types'
import type { TemplateResult } from './editCommon'
import { EditRefusal } from './editCommon'
import { editPptxFromTemplate } from './editPptx'
import type { DeckImageReader } from './pptxWrite'

export async function pptxFromTemplate(template: Buffer, deck: SlideDeckInput, images: DeckImageReader): Promise<TemplateResult> {
  if (typeof deck !== 'object' || deck === null || Array.isArray(deck) || !Array.isArray(deck.slides)) throw new EditRefusal('The deck must be an object with a slides list.')
  const r = await editPptxFromTemplate(template, deck.slides, images)
  const notes = [...r.notes]
  if (deck.size !== undefined || deck.theme !== undefined) {
    notes.push("The deck's size and theme settings were not used: a deck built from a template keeps the template's own slide size, fonts and colours.")
  }
  return { buffer: r.buffer, notes }
}
