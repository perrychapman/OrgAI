// The output pane's marks bar (docs/design/outputs-viewer.md 4.6, 5.4-5.6, 6.1): the mark card (draft), the Marks list
// and Ask the team. Rendered by OutputPane under the preview, inside the detail's context (useOutputDetail).
// STUB: filled in by the marks slice.
import type { ReactElement } from 'react'

export interface PaneMarksBarProps {
  /** The run in view (Ask the team sends to it when outputs:reviseOptions offers it). */
  runId: string
}

export default function PaneMarksBar(_props: PaneMarksBarProps): ReactElement | null {
  return null
}
