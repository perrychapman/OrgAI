import { useRef } from 'react'
import type { ReactElement } from 'react'
import { ChevronDown, ClipboardCopy, Download } from 'lucide-react'
import { ContextMenu, useContextMenu } from '../ui/ContextMenu'
import { Icon } from '../ui/Icon'
import { buttonClass } from '../ui/Button'

/**
 * One "Export" button that opens a menu with "Copy as CSV" and "Save CSV..." (Usage.md section 3, Trends.md section 4).
 * The app's menu pattern: a menu button (`aria-haspopup="menu"`, `aria-expanded`), `role="menu"` items with roving focus,
 * Escape closes and returns focus to the button. Disabled while there is nothing to export; inert while a CSV call runs.
 */
export function ExportMenu({
  onCopy,
  onSave,
  disabled,
  busy,
  testId,
  copyTestId,
  saveTestId
}: {
  onCopy: () => void
  onSave: () => void
  disabled: boolean
  busy: boolean
  testId: string
  copyTestId: string
  saveTestId: string
}): ReactElement {
  const menu = useContextMenu<'export'>()
  const ref = useRef<HTMLButtonElement>(null)
  const open = menu.state !== null
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={buttonClass('secondary', 'sm', 'usage-export')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-busy={busy || undefined}
        disabled={disabled}
        data-testid={testId}
        onClick={(e) => {
          if (busy) return
          menu.openFrom(e.currentTarget, 'export', 'end', { fallbackFocus: () => ref.current })
        }}
      >
        Export
        <Icon icon={ChevronDown} size="sm" />
      </button>
      <ContextMenu
        control={menu}
        label="Export"
        testId={`${testId}-menu`}
        items={() => [
          { id: 'copy', label: 'Copy as CSV', icon: ClipboardCopy, onSelect: onCopy, testId: copyTestId, disabled: busy },
          { id: 'save', label: 'Save CSV...', icon: Download, onSelect: onSave, testId: saveTestId, disabled: busy }
        ]}
      />
    </>
  )
}
