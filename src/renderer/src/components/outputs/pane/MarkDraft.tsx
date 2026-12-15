// The mark card (docs/design/outputs-viewer.md 4.6, 5.5, 6.2): the draft the pane is holding (a highlighted selection, a
// region, ink strokes) with its optional comment, Keep mark and Discard; plus `useHighlightDraft`, which turns a settled
// text / block / cells selection into a draft while Highlight is on. The draft lives in the detail context (ctx.draft) so
// the "Keep this mark?" guard, the tool strip and the drawing layers all see the same one.
import type { ReactElement, RefObject } from 'react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { OUTPUT_NOTE_TEXT_MAX } from '@shared/types'
import { Button } from '../../ui/Button'
import { Textarea } from '../../ui/Textarea'
import { showHidden } from '../../../lib/hiddenChars'
import { NOTE_COUNTER_FROM, noteTextProblem } from '../../../lib/outputNotes'
import { KEEP_FAILED, MARK_DISCARDED, MARK_KEPT, isTextualAnchor, strokeCountLine } from '../../../lib/outputMarks'
import { useOutputDetail } from '../outputDetailContext'
import { isMarkDraftSaving, keepDraft } from '../OutputDetail'
import '../../../styles/file-sheet-marks.css'

const PANE = '[data-testid="output-pane"]'
const VIEWPORT = '[data-testid="diagram-viewport"], [data-testid="slide-stage"], [data-pdf-page][tabindex="0"], [data-testid="output-preview"] [role="group"][tabindex="0"]'

/** The preview's focusable viewport inside the pane that holds `from` (the document when there is none). */
export function previewViewport(from: Element | null): HTMLElement | null {
  const scope: ParentNode = from?.closest(PANE) ?? document
  return scope.querySelector<HTMLElement>(VIEWPORT)
}

/** Takes the selection off the page and out of the context so a kept or discarded highlight is not made again. */
function dropSelection(clear: () => void): void {
  clear()
  window.getSelection()?.removeAllRanges()
}

// ---------- Highlight: a settled selection becomes a draft ----------

const NESTED_CONTROL = 'input, textarea, select, button, a[href], [contenteditable="true"], [popover], dialog, [role="menu"]'

/**
 * While Highlight is on (ctx.markMode === 'highlight'), a selection of text, a docx block or sheet cells becomes the draft
 * once it settles: with a pointer when the button is released (a click on a sheet cell included), with the keyboard when
 * Enter is pressed in the preview after Shift+Arrow (Shift+Arrow only changes the selection). The selection plumbing
 * itself (ctx.setSelection from the text, block and cell views) is untouched. `rootRef` is any element inside the pane.
 */
export function useHighlightDraft(rootRef: RefObject<HTMLElement | null>): void {
  const ctx = useOutputDetail()
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  /** What the person used last in the pane: a selection made while this is 'keyboard' waits for Enter. */
  const input = useRef<'pointer' | 'keyboard'>('pointer')
  const down = useRef(false)
  /** The selection a draft was already made from (so one selection makes one draft). */
  const handled = useRef('')

  const consider = useCallback((via: 'pointer' | 'keyboard'): boolean => {
    const c = ctxRef.current
    if (!c || c.markMode !== 'highlight' || c.mode !== 'preview' || c.tab !== 'preview') return false
    const sel = c.selection
    if (!sel || !isTextualAnchor(sel.anchor)) return false
    const key = JSON.stringify(sel.anchor)
    if (handled.current === key) return false
    // A comment already typed is never replaced by a new selection: keep or discard it first.
    if (c.draft && c.draft.text.trim()) {
      c.announce('Keep or discard the current mark first.')
      return false
    }
    handled.current = key
    c.setDraft({ anchor: sel.anchor, description: sel.description, text: '', via })
    c.announce('Area marked. Choose Keep mark, or add a comment first.')
    return true
  }, [])

  useEffect(() => {
    const inPane = (t: EventTarget | null): boolean => {
      const host = rootRef.current?.closest(PANE)
      return !!host && t instanceof Node && host.contains(t)
    }
    const onDown = (e: PointerEvent): void => {
      if (!inPane(e.target)) return
      input.current = 'pointer'
      down.current = true
    }
    const onUp = (): void => {
      if (!down.current) return
      down.current = false
      // The click that sets a cell range lands just after pointerup.
      window.setTimeout(() => {
        if (input.current === 'pointer') consider('pointer')
      }, 0)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (!inPane(e.target)) return
      input.current = 'keyboard'
      if (e.key !== 'Enter' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      const c = ctxRef.current
      const t = e.target instanceof Element ? e.target : null
      if (!c || c.markMode !== 'highlight' || !t || t.closest(NESTED_CONTROL) || !t.closest('[data-testid="output-preview"]')) return
      if (!c.selection || !isTextualAnchor(c.selection.anchor)) return
      e.preventDefault()
      e.stopPropagation()
      // The same selection already has its draft: Enter takes the person to its comment.
      if (!consider('keyboard')) document.querySelector<HTMLElement>(`${PANE} [data-testid="mark-draft-text"]`)?.focus()
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('pointercancel', onUp, true)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('pointercancel', onUp, true)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [rootRef, consider])

  const selection = ctx?.selection ?? null
  const mode = ctx?.markMode
  useEffect(() => {
    if (!selection) {
      handled.current = ''
      return
    }
    if (mode === 'highlight' && input.current === 'pointer' && !down.current) consider('pointer')
  }, [selection, mode, consider])
}

// ---------- the card ----------

export default function MarkDraft(): ReactElement | null {
  const ctx = useOutputDetail()
  const uid = useId()
  const card = useRef<HTMLDivElement>(null)
  const area = (): HTMLTextAreaElement | null => card.current?.querySelector('textarea') ?? null
  const focusedFor = useRef<unknown>(null)
  const busy = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const draft = ctx?.draft ?? null
  const anchor = draft?.anchor ?? null
  const via = draft?.via

  // A keyboard-made draft takes focus to its comment once (a pointer one never moves focus).
  useEffect(() => {
    if (!anchor) {
      focusedFor.current = null
      setError('')
      return
    }
    if (via === 'keyboard' && focusedFor.current !== anchor) {
      focusedFor.current = anchor
      area()?.focus({ preventScroll: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, via])

  if (!ctx || !draft) return null
  const text = draft.text
  const saving = pending || isMarkDraftSaving(draft)
  const problem = noteTextProblem(text)
  const count = strokeCountLine(draft.anchor)
  const help = problem ?? (text.length >= NOTE_COUNTER_FROM ? `${text.length.toLocaleString('en-US')} of ${OUTPUT_NOTE_TEXT_MAX.toLocaleString('en-US')}` : null)
  const textId = `${uid}-text`
  const describedBy = [help ? `${uid}-help` : '', count ? `${uid}-count` : ''].filter(Boolean).join(' ') || undefined

  const leave = (): void => {
    dropSelection(() => ctx.setSelection(null))
    ctx.setDraft(null)
    // The control that was pressed goes away with the card: land on the preview, not the page.
    window.requestAnimationFrame(() => previewViewport(card.current)?.focus({ preventScroll: true }))
  }

  const keep = async (): Promise<void> => {
    if (busy.current || problem || saving) return
    busy.current = true
    setPending(true)
    setError('')
    try {
      await keepDraft(ctx.output, draft.originVersion ?? ctx.version, draft)
      ctx.reloadNotes()
      ctx.announce(MARK_KEPT)
      leave()
    } catch {
      // The draft stays so the person can try again.
      setError(KEEP_FAILED)
      ctx.announce(KEEP_FAILED)
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  const discard = (): void => {
    if (busy.current || saving) return
    ctx.announce(MARK_DISCARDED)
    leave()
  }

  return (
    <div
      ref={card}
      className="mark-draft"
      role="group"
      aria-label="New mark"
      data-testid="mark-draft"
      data-anchor={draft.anchor.type}
      data-via={draft.via}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target === area()) {
          e.preventDefault()
          void keep()
        }
      }}
    >
      <p className="mark-draft-description" data-testid="mark-draft-description">
        {showHidden(draft.description)}
      </p>
      <label className="mark-draft-label sr-only" htmlFor={textId}>
        Comment (optional)
      </label>
      <Textarea
        id={textId}
        value={text}
        rows={1}
        disabled={saving}
        maxLength={OUTPUT_NOTE_TEXT_MAX + 200}
        placeholder="Comment (optional)"
        invalid={Boolean(problem)}
        aria-describedby={describedBy}
        data-testid="mark-draft-text"
        onChange={(v) => ctx.setDraft({ ...draft, text: v })}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          // Esc leaves the field for the preview and keeps the draft; it does not close the pane.
          e.preventDefault()
          e.stopPropagation()
          previewViewport(card.current)?.focus({ preventScroll: true })
        }}
      />
      {help && (
        <p id={`${uid}-help`} className={`mark-draft-help${problem ? ' is-problem' : ''}`} data-testid="mark-draft-help">
          {help}
        </p>
      )}
      {count && (
        <p id={`${uid}-count`} className="mark-draft-help" data-testid="mark-draft-count">
          {count}
        </p>
      )}
      {error && (
        <p className="mark-draft-error" data-testid="mark-draft-error">
          {error}
        </p>
      )}
      <Button size="sm" variant="ghost" className="mark-draft-discard" testId="mark-draft-discard" disabled={saving} onClick={discard}>
        Discard
      </Button>
      <Button size="sm" variant="primary" className="mark-draft-keep" testId="mark-draft-keep" inert={Boolean(problem) || saving} onClick={() => void keep()}>
        Keep mark
      </Button>
    </div>
  )
}
