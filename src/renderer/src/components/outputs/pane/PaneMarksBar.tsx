// The output pane's marks bar (docs/design/outputs-viewer.md 4.6, 5.4-5.6, 6.1): the mark card (draft), the Marks list and
// Ask the team. Rendered by OutputPane under the preview, inside the detail's context (useOutputDetail).
import type { ReactElement } from 'react'
import { useRef } from 'react'
import { useOutputDetail } from '../outputDetailContext'
import AskTeamBar from './AskTeamBar'
import MarkDraft, { useHighlightDraft } from './MarkDraft'
import MarksTray from './MarksTray'
import '../../../styles/output-marks.css'

export interface PaneMarksBarProps {
  /** The run in view (Ask the team sends to it when outputs:reviseOptions offers it). */
  runId: string
}

export default function PaneMarksBar({ runId }: PaneMarksBarProps): ReactElement | null {
  const ctx = useOutputDetail()
  const root = useRef<HTMLDivElement>(null)
  useHighlightDraft(root)
  if (!ctx) return null
  return (
    <div ref={root} className="pane-marks-bar" data-testid="pane-marks-bar">
      <MarkDraft />
      <MarksTray />
      <AskTeamBar runId={runId} />
    </div>
  )
}
