/**
 * Pure rules for taking an image paste that did not land in a message box (Composer `pasteAnywhere`: the New run page and
 * the project Home dock). A paste whose target is a text field is never taken: that field gets it as usual, so a text
 * paste is never swallowed.
 */

/** The part of an element these rules read (structural, so the rules are testable without a DOM). */
export interface PasteTargetLike {
  tagName?: string
  type?: string
  isContentEditable?: boolean
}

/** Input types that do not take typed or pasted text. */
const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'])

/** True when the element takes typed or pasted text: a textarea, a text-like input, a select or editable content. */
export function isTextEntry(el: PasteTargetLike | null | undefined): boolean {
  if (!el) return false
  if (el.isContentEditable) return true
  const tag = (el.tagName ?? '').toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') return !NON_TEXT_INPUTS.has((el.type ?? 'text').toLowerCase())
  return false
}

/**
 * Whether a paste aimed at `target` belongs to the message box: not the box itself (its own handler runs), not another
 * text field, and either inside the box's scope (the page) or on the page body (nothing has focus).
 */
export function pasteBelongsToBox(input: { target: PasteTargetLike | null; isField: boolean; isBody: boolean; inScope: boolean; inDialog: boolean; handled: boolean }): boolean {
  // A dialog or popover rendered inside the page (the schedule editor, a confirm) is its own place: nothing is taken there.
  if (input.handled || input.isField || input.inDialog) return false
  if (isTextEntry(input.target)) return false
  return input.isBody || input.inScope
}

/** The clipboard items a paste carries, reduced to what these rules read. */
export interface ClipItemLike {
  kind: string
  type: string
  getAsFile(): File | null
}

/** Image files among the clipboard items (a screenshot on the clipboard is one `image/png` file item). */
export function imageFilesFrom(items: ArrayLike<ClipItemLike>): File[] {
  return Array.from(items)
    .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
    .map((it) => it.getAsFile())
    .filter((f): f is File => !!f)
}
