// The Marks list (docs/design/outputs-viewer.md 4.6 item 7, 5.3, 6.2): a disclosure "Marks (n)" over the viewed version's
// kept notes, each as a row with its words, comment, Show and Remove. It is the text alternative to pins and ink and the
// keyboard route for taking a mark away (Delete on a focused row). Descriptions and comments are untrusted document or
// user text: plain text nodes after showHidden, never markup.
import type { ReactElement } from 'react'
import { useId, useMemo, useRef, useState } from 'react'
import { ChevronRight, Eye, Trash2 } from 'lucide-react'
import type { OutputNote } from '@shared/types'
import { Button } from '../../ui/Button'
import { Icon } from '../../ui/Icon'
import { useConfirm } from '../../ui/ConfirmDialog'
import { showHidden } from '../../../lib/hiddenChars'
import { anchorDescription, pinNumbers } from '../../../lib/outputNotes'
import { MARKS_EMPTY, MARKS_FILE_MISSING, MARK_REMOVED, NO_COMMENT, marksSummaryLine, marksToggleLabel } from '../../../lib/outputMarks'
import { cleanIpcError } from '../../../lib/ipcError'
import { notesOfVersion, useOutputDetail } from '../outputDetailContext'
import '../../../styles/output-marks.css'

/** Marks still in play on a version: open and sent ones (resolved notes stay in the Notes panel). */
export function marksOf(notes: readonly OutputNote[] | null, version: number): OutputNote[] {
  return notesOfVersion(notes, version).filter((n) => n.status !== 'resolved')
}

export default function MarksTray(): ReactElement | null {
  const ctx = useOutputDetail()
  const uid = useId()
  const list = useRef<HTMLUListElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const { confirm, dialog } = useConfirm()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState<string | null>(null)

  const version = ctx?.version ?? 0
  const all = ctx?.notes ?? null
  const marks = useMemo(() => marksOf(all, version), [all, version])
  const pins = useMemo(() => pinNumbers(notesOfVersion(all, version), version), [all, version])
  if (!ctx) return null

  const openCount = marks.filter((n) => n.status === 'open').length
  const sentCount = marks.length - openCount
  const missing = ctx.output.missing === true

  const show = (n: OutputNote): void => {
    ctx.announce(`Showing mark ${pins.get(n.id) ?? 1}.`)
    ctx.showNote(null)
    window.requestAnimationFrame(() => ctx.showNote(n.id))
  }

  const remove = async (n: OutputNote, index: number): Promise<void> => {
    if (removing) return
    // A mark that went to the team asks first; one that did not is simply taken away (it can be made again).
    if (n.status === 'sent') {
      const yes = await confirm({
        title: 'Remove this mark?',
        body: 'It was sent to the team. Removing it here does not take back the request.',
        confirmLabel: 'Remove mark',
        danger: true,
        confirmTestId: 'mark-row-remove-confirm'
      })
      if (!yes) return
    }
    setRemoving(n.id)
    setError('')
    try {
      await window.orgai.outputs.noteRemove({ projectId: ctx.output.projectId, outputId: ctx.output.id, noteId: n.id })
      ctx.reloadNotes()
      ctx.announce(MARK_REMOVED)
      if (ctx.shownNote === n.id) ctx.showNote(null)
      // The row is gone: focus goes to the next row's Show, else the previous one's, else the toggle.
      window.requestAnimationFrame(() => {
        const rows = list.current?.querySelectorAll<HTMLElement>('[data-testid="mark-row"]') ?? []
        const next = Array.from(rows).filter((r) => r.getAttribute('data-id') !== n.id)[Math.min(index, rows.length - 2)]
        ;(next?.querySelector<HTMLElement>('[data-testid="mark-row-show"]') ?? toggle.current)?.focus({ preventScroll: true })
      })
    } catch (e) {
      const said = cleanIpcError(e, 'Could not remove this mark. Try again.')
      setError(said)
      ctx.announce(said)
    } finally {
      setRemoving(null)
    }
  }

  const bodyId = `${uid}-tray`
  return (
    <div className="marks-tray-wrap" data-testid="marks-tray-wrap">
      <div className="marks-tray-head">
        <button
          ref={toggle}
          type="button"
          className="btn sm ghost marks-tray-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          data-testid="marks-tray-toggle"
          onClick={() => setOpen((o) => !o)}
        >
          <span className="marks-tray-chevron" data-open={open ? 'true' : 'false'}>
            <Icon icon={ChevronRight} size="sm" />
          </span>
          {marksToggleLabel(marks.length)}
        </button>
        <p className="marks-tray-summary" data-testid="marks-tray-summary">
          {all === null ? 'Loading marks…' : marksSummaryLine(openCount, sentCount)}
        </p>
      </div>
      <div id={bodyId} hidden={!open} className="marks-tray" data-testid="marks-tray">
        {open && (
          <>
            {missing && (
              <p className="marks-tray-note" data-testid="marks-tray-missing">
                {MARKS_FILE_MISSING}
              </p>
            )}
            {marks.length === 0 ? (
              <p className="marks-tray-empty" data-testid="marks-tray-empty">
                {MARKS_EMPTY}
              </p>
            ) : (
              <ul ref={list} className="marks-tray-list" aria-label="Marks on this version">
                {marks.map((n, i) => {
                  const pin = pins.get(n.id)
                  const sent = n.status === 'sent'
                  return (
                    <li
                      key={n.id}
                      className="mark-row"
                      data-testid="mark-row"
                      data-id={n.id}
                      data-anchor={n.anchor.type}
                      data-status={n.status}
                      aria-current={ctx.shownNote === n.id ? 'true' : undefined}
                      onKeyDown={(e) => {
                        // Delete on a focused row (or on one of its buttons) removes the mark.
                        if (e.key !== 'Delete' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
                        e.preventDefault()
                        void remove(n, i)
                      }}
                    >
                      <span className="mark-row-pin" aria-hidden="true">
                        {pin}
                      </span>
                      <div className="mark-row-body">
                        <p className="mark-row-description" data-testid="mark-row-description">
                          <span className="sr-only">Mark {pin}: </span>
                          {showHidden(anchorDescription(n.anchor))}
                          {sent && (
                            <span className="badge mark-row-sent" data-testid="mark-row-sent">
                              Sent to the team
                            </span>
                          )}
                        </p>
                        {n.text ? (
                          <p className="mark-row-comment" data-testid="mark-row-comment">
                            {showHidden(n.text)}
                          </p>
                        ) : (
                          <p className="mark-row-comment is-empty" data-testid="mark-row-comment">
                            {NO_COMMENT}
                          </p>
                        )}
                      </div>
                      <div className="mark-row-actions">
                        <Button size="sm" variant="ghost" icon={Eye} testId="mark-row-show" ariaLabel={`Show mark ${pin ?? ''}`.trim()} title="Show in the file" onClick={() => show(n)} inert={missing}>
                          Show
                        </Button>
                        <Button size="sm" variant="ghost" icon={Trash2} testId="mark-row-remove" ariaLabel={`Remove mark ${pin ?? ''}`.trim()} title="Remove this mark (Delete)" inert={removing === n.id} onClick={() => void remove(n, i)}>
                          Remove
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
            {error && (
              <p className="marks-tray-error" data-testid="marks-tray-error">
                {error}
              </p>
            )}
          </>
        )}
      </div>
      {dialog}
    </div>
  )
}
