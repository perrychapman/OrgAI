// The pane's two strips (docs/design/outputs-viewer.md 2.2, 5.4): "N more files arrived" with Show, and the stale banner
// "Version 3 arrived. Your marks are on version 2." with Show version 3 / Stay on version 2. Rendered inside the detail's
// context. Neither is a live region: the pane's one `output-pane-live` speaks them.
import type { ReactElement } from 'react'
import { Button } from '../../ui/Button'
import { newFilesText, staleText } from '../../../lib/outputPane'

export interface PaneStale {
  arrived: number
  viewed: number
}

export default function PaneBanners({
  newCount,
  onShowNew,
  stale,
  onStaleShow,
  onStaleStay
}: {
  newCount: number
  onShowNew(): void
  stale: PaneStale | null
  onStaleShow(): void
  onStaleStay(): void
}): ReactElement | null {
  if (newCount <= 0 && !stale) return null
  return (
    <div className="output-pane-strips">
      {stale && (
        <div className="output-pane-strip" data-testid="output-pane-stale" role="group" aria-label="New version">
          <p>{staleText(stale.arrived, stale.viewed)}</p>
          <div className="output-pane-strip-actions">
            <Button size="sm" testId="output-pane-stale-show" onClick={onStaleShow}>
              Show version {stale.arrived}
            </Button>
            <Button size="sm" variant="ghost" testId="output-pane-stale-stay" onClick={onStaleStay}>
              Stay on version {stale.viewed}
            </Button>
          </div>
        </div>
      )}
      {newCount > 0 && (
        <div className="output-pane-strip" data-testid="output-pane-new" role="group" aria-label="New files">
          <p>{newFilesText(newCount)}</p>
          <div className="output-pane-strip-actions">
            <Button size="sm" testId="output-pane-new-show" onClick={onShowNew}>
              Show
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
