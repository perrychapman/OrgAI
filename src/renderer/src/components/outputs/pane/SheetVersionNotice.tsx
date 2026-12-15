import type { ReactElement } from 'react'
import { Button } from '../../ui/Button'
import { Popover } from '../../ui/Popover'
import { useOutputDetail } from '../outputDetailContext'

export interface PaneStale {
  arrived: number
  viewed: number
}

export function SheetVersionNotice({ stale, onShow, onStay }: {
  stale: PaneStale
  onShow(): Promise<boolean>
  onStay(): void
}): ReactElement {
  const detail = useOutputDetail()
  const count = detail?.notes?.filter((note) => note.version === stale.viewed && note.status === 'open').length ?? 0
  const marks = count + Number(Boolean(detail?.draft))
  return (
    <span data-testid="output-pane-stale">
      <Popover trigger={`v${stale.arrived} arrived`} triggerClassName="btn ghost sm output-sheet-version" label={`Version ${stale.arrived} arrived`} role="dialog" triggerTestId="output-pane-stale-open">
        {({ close }) => (
          <div className="output-sheet-version-pop">
            <strong>Version {stale.arrived} arrived</strong>
            <p>{marks === 1 ? 'Your mark is' : `Your ${marks} marks are`} on version {stale.viewed}. {marks === 1 ? 'It stays' : 'They stay'} there.</p>
            <Button size="sm" testId="output-pane-stale-show" onClick={() => void onShow().then((ok) => { if (ok) close() })}>Show version {stale.arrived}</Button>
            <Button size="sm" variant="ghost" testId="output-pane-stale-stay" onClick={() => { close(); onStay() }}>Stay on version {stale.viewed}</Button>
          </div>
        )}
      </Popover>
    </span>
  )
}
