// The Marks list (docs/design/outputs-viewer.md 4.6 item 7, 5.3, 6.2): a disclosure "Marks (n)" over the viewed version's
// kept notes, each as a row with its words, comment, Show and Remove. It is the text alternative to pins and ink and the
// keyboard route for taking a mark away (Delete on a focused row). Descriptions and comments are untrusted document or
// user text: plain text nodes after showHidden, never markup.
//
// Three parts so the pane can lay them out as one bar (PaneMarksBar): `MarksToggle` (the disclosure button, which sits in
// the same row as the request field and Ask the team), `MarksSummary` (the one-line count) and `MarksList` (the rows).
import type { ReactElement, RefObject } from 'react'
import { useId, useMemo, useRef, useState } from 'react'
import { ChevronRight, Eye, Trash2 } from 'lucide-react'
import type { OutputNote } from '@shared/types'
import { Button } from '../../ui/Button'
import { Icon } from '../../ui/Icon'
import { useConfirm } from '../../ui/ConfirmDialog'
import { showHidden } from '../../../lib/hiddenChars'
import { anchorDescription, pinNumbers } from '../../../lib/outputNotes'
import { MARKS_EMPTY, MARKS_FILE_MISSING, MARKS_NO_ROOM, MARK_REMOVED, NO_COMMENT, marksSummaryLine, marksToggleLabel } from '../../../lib/outputMarks'
import { cleanIpcError } from '../../../lib/ipcError'
import { notesOfVersion, useOutputDetail } from '../outputDetailContext'
import '../../../styles/file-sheet-marks.css'

/** Marks still in play on a version: open and sent ones (resolved notes stay in the Notes panel). */
export function marksOf(notes: readonly OutputNote[] | null, version: number): OutputNote[] {
  return notesOfVersion(notes, version).filter((n) => n.status !== 'resolved')
}

/** The viewed version's marks and what is derived from them (shared by the three parts). */
function useMarks(): { marks: OutputNote[]; pins: Map<string, number>; openCount: number; sentCount: number; loaded: boolean } {
  const ctx = useOutputDetail()
  const version = ctx?.version ?? 0
  const all = ctx?.notes ?? null
  const marks = useMemo(() => marksOf(all, version), [all, version])
  const pins = useMemo(() => pinNumbers(notesOfVersion(all, version), version), [all, version])
  const openCount = marks.filter((n) => n.status === 'open').length
  return { marks, pins, openCount, sentCount: marks.length - openCount, loaded: all !== null }
}

/** The disclosure button "Marks (3)". */
export function MarksToggle({ open, onToggle, listId, toggleRef }: { open: boolean; onToggle(): void; listId: string; toggleRef: RefObject<HTMLButtonElement | null> }): ReactElement | null {
  const ctx = useOutputDetail()
  const { marks } = useMarks()
  if (!ctx) return null
  return (
    <button ref={toggleRef} type="button" className="btn sm ghost marks-tray-toggle" aria-expanded={open} aria-controls={listId} data-testid="marks-tray-toggle" onClick={onToggle}>
      <span className="marks-tray-chevron" data-open={open ? 'true' : 'false'}>
        <Icon icon={ChevronRight} size="sm" />
      </span>
      {marks.length === 0 ? marksToggleLabel(0) : `${marks.length} ${marks.length === 1 ? 'mark' : 'marks'}`}
    </button>
  )
}

/** "3 marks ready to send." (visible when the pane has room; spoken-only text in a short pane). */
export function MarksSummary({ note }: { note?: string | null }): ReactElement | null {
  const ctx = useOutputDetail()
  const { openCount, sentCount, loaded } = useMarks()
  if (!ctx) return null
  return (
    <p className="marks-tray-summary" data-testid="marks-tray-summary">
      {!loaded ? 'Loading marks…' : (note ?? marksSummaryLine(openCount, sentCount))}
    </p>
  )
}

export interface MarksListProps {
  open: boolean
  id: string
  toggleRef: RefObject<HTMLButtonElement | null>
  /** The pane has no room for rows beside a draft and the request row: say so instead of a list squeezed to nothing. */
  noRoom: boolean
}

export function MarksList({ open, id, toggleRef, noRoom }: MarksListProps): ReactElement | null {
  const ctx = useOutputDetail()
  const list = useRef<HTMLUListElement>(null)
  const { confirm, dialog } = useConfirm()
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState<string | null>(null)
  const { marks, pins } = useMarks()
  if (!ctx) return null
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
        ;(next?.querySelector<HTMLElement>('[data-testid="mark-row-show"]') ?? toggleRef.current)?.focus({ preventScroll: true })
      })
    } catch (e) {
      const said = cleanIpcError(e, 'Could not remove this mark. Try again.')
      setError(said)
      ctx.announce(said)
    } finally {
      setRemoving(null)
    }
  }

  return (
    <div className="marks-tray-wrap" data-testid="marks-tray-wrap" data-open={open ? 'true' : 'false'}>
      <div id={id} hidden={!open} className="marks-tray" data-testid="marks-tray" data-no-room={noRoom ? 'true' : undefined}>
        {open && noRoom && (
          <p className="marks-tray-note" data-testid="marks-tray-no-room">
            {MARKS_NO_ROOM}
          </p>
        )}
        {open && !noRoom && (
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

/** A stable id pair for the disclosure (the toggle's aria-controls and the list's id). */
export function useMarksListId(): string {
  return `${useId()}-marks`
}
