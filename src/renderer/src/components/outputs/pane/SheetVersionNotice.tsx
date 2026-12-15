import type { ReactElement } from 'react'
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
  const returnFocus = (target: HTMLElement): (() => void) => {
    const sheet = target.closest('[data-testid=output-pane]')
    return () => requestAnimationFrame(() => {
      if (!sheet?.isConnected || sheet.getAttribute('data-state') !== 'open') return
      const stable = sheet.querySelector<HTMLElement>('[data-testid=output-pane-versions]') ?? sheet.querySelector<HTMLElement>('[data-testid=output-pane-title]')
      stable?.focus({ preventScroll: true })
    })
  }
  return (
    <span data-testid="output-pane-stale">
      <Popover trigger={`v${stale.arrived} arrived`} triggerClassName="btn ghost sm output-sheet-version" label={`Version ${stale.arrived} arrived`} role="dialog" triggerTestId="output-pane-stale-open">
        {({ close }) => (
          <div className="output-sheet-version-pop">
            <strong>Version {stale.arrived} arrived</strong>
            <p>{marks === 1 ? 'Your mark is' : `Your ${marks} marks are`} on version {stale.viewed}. {marks === 1 ? 'It stays' : 'They stay'} there.</p>
            <button type="button" className="btn sm primary" data-testid="output-pane-stale-show" onClick={(event) => {
              const focus = returnFocus(event.currentTarget)
              void onShow().then((ok) => { if (ok) { close(); focus() } })
            }}>Show version {stale.arrived}</button>
            <button type="button" className="btn sm ghost" data-testid="output-pane-stale-stay" onClick={(event) => { const focus = returnFocus(event.currentTarget); close(); onStay(); focus() }}>Stay on version {stale.viewed}</button>
          </div>
        )}
      </Popover>
    </span>
  )
}
