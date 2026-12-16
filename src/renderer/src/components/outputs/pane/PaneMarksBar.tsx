// The output pane's marks bar (docs/design/outputs-viewer.md 4.6, 5.4-5.6, 6.1): the mark card (draft), the request row (Marks
// toggle, request field, Ask the team) and the Marks list under it. Rendered by OutputPane under the preview, inside the
// detail's context (useOutputDetail).
//
// Layout contract (ux-review-outputs-pane H1/H2): the bar is the last child of the detail's scroller and sticks to its
// bottom, so the action row of the draft and Ask the team are always inside the pane, whatever the stage height. The bar
// has a floor of its own (card + request row); only the Marks list gives way, down to `LIST_MIN` px, and in a pane too short
// for even that the list says so instead of shrinking to nothing. The list's largest height is measured here (the preview
// keeps its floor first), because the chrome above the preview has no fixed height.
import type { CSSProperties, ReactElement } from 'react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { LIST_MAX, MARKS_NOT_MARKABLE, PREVIEW_FLOOR, PREVIEW_FLOOR_DRAFT, listRoom, toolsFor, type ListRoom } from '../../../lib/outputMarks'
import { useOutputDetail } from '../outputDetailContext'
import AskTeamBar from './AskTeamBar'
import MarkDraft, { useHighlightDraft } from './MarkDraft'
import { MarksList, MarksSummary, MarksToggle, useMarksListId } from './MarksTray'
import '../../../styles/file-sheet-marks.css'
import { Pen } from 'lucide-react'
import { Icon } from '../../ui/Icon'

export interface PaneMarksBarProps {
  /** The run in view (Ask the team sends to it when outputs:reviseOptions offers it). */
  runId: string
  marking: boolean
  onMarkingChange: (value: boolean) => void
}

export default function PaneMarksBar({ runId, marking, onMarkingChange }: PaneMarksBarProps): ReactElement | null {
  const ctx = useOutputDetail()
  const root = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const listId = useMarksListId()
  const [open, setOpen] = useState(false)
  const [room, setRoom] = useState<ListRoom>({ max: LIST_MAX, none: false })
  useHighlightDraft(root)

  const measure = useCallback((): void => {
    const bar = root.current
    const section = bar?.closest<HTMLElement>('.output-detail') ?? null
    const body = section?.querySelector<HTMLElement>('.output-detail-body') ?? null
    if (!bar || !section || !body) return
    const wrap = bar.querySelector<HTMLElement>('.marks-tray-wrap')
    const other = bar.offsetHeight - (wrap?.offsetHeight ?? 0)
    const gap = parseFloat(getComputedStyle(section).rowGap) || 0
    const next = listRoom({ scroller: section.clientHeight, chrome: body.offsetTop, other, floor: section.hasAttribute('data-draft') ? PREVIEW_FLOOR_DRAFT : PREVIEW_FLOOR, gap })
    setRoom((r) => (r.max === next.max && r.none === next.none ? r : next))
  }, [])
  const draft = ctx?.draft ? 'draft' : ''
  useLayoutEffect(() => {
    measure()
    const section = root.current?.closest<HTMLElement>('.output-detail')
    if (!section || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(section)
    if (root.current) ro.observe(root.current)
    const body = section.querySelector<HTMLElement>('.output-detail-body')
    if (body) ro.observe(body)
    return () => ro.disconnect()
  }, [measure, open, draft])

  // A new mark card in a pane too short for everything: scroll to the end so the marked part and the card are on screen
  // together (the scroller is the pane's own; nothing outside it moves).
  useEffect(() => {
    if (!draft) return undefined
    const raf = requestAnimationFrame(() => {
      const section = root.current?.closest<HTMLElement>('.output-detail')
      if (section && section.scrollHeight > section.clientHeight + 1) section.scrollTop = section.scrollHeight
    })
    return () => cancelAnimationFrame(raf)
  }, [draft])

  if (!ctx) return null
  const note =toolsFor(ctx.output.kind) === null ? MARKS_NOT_MARKABLE : null
  return (
    <div ref={root} className="pane-marks-bar" data-testid="pane-marks-bar" data-draft={draft ? 'true' : undefined} style={{ '--marks-list-max': `${room.max}px` } as CSSProperties}>
      <MarkDraft />
      <AskTeamBar
        key={`${ctx.output.id}@${ctx.version}`}
        runId={runId}
        marking={marking}
        marks={<MarksToggle open={open} onToggle={() => setOpen((o) => !o)} listId={listId} toggleRef={toggleRef} />}
        above={<MarksSummary note={note} />}
        lead={note === null && !ctx.output.missing && <button type="button" className="icon-btn size-sm" data-testid="output-markup" aria-label="Mark-up" aria-pressed={marking} onClick={(event) => { const keyboard = event.detail === 0; void (async () => { if (marking && !(await ctx.guard())) return; if (marking) { ctx.setRegionTool('off'); ctx.setMarkMode('select') } onMarkingChange(!marking); if (!marking && keyboard) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid=mark-tools] button')?.focus()) })() }}><Icon icon={Pen} size="sm" /></button>}
        trail={<MarksList open={open} id={listId} toggleRef={toggleRef} noRoom={room.none} />}
      />
    </div>
  )
}
