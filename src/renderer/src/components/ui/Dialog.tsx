import type { ReactElement, ReactNode } from 'react'
import { useEffect, useId, useRef } from 'react'
import { exitProps, useExitPresence } from '../../lib/useExitPresence'
import { X } from 'lucide-react'
import { IconButton } from './IconButton'
import { Button } from './Button'

/** Dialog widths: `sm` 440, `md` 600 (the default), `lg` 720, `modal` 920 and `wide` 1080 (the large pop-ups). */
export type DialogSize = 'sm' | 'md' | 'lg' | 'modal' | 'wide'

/** The class list of the dialog element, pure so a test can read it. */
export function dialogClass(size: DialogSize = 'md'): string {
  return `dialog size-${size}`
}

/**
 * Modal dialog on the native <dialog> element: focus trap, Esc and inert background come from the platform.
 * Children mount only while open, plus one exit duration while it closes (the last content stays rendered and inert so
 * the CSS exit in overlays.css plays on real content). A control with data-autofocus (Button autoFocusDialog) takes initial focus.
 * `nav` makes the two-column modal: a 190 px navigation column beside the body, one column with the nav as a scrolling row
 * under 760 px; pair it with `size="modal"` or `"wide"`.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  size = 'md',
  children,
  footer,
  nav,
  navLabel,
  testId
}: {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  size?: DialogSize
  children: ReactNode
  footer?: ReactNode
  /** The navigation column of a two-column modal (a list of buttons or links). The active item should carry aria-current="page" or "true". */
  nav?: ReactNode
  /** Accessible name of the nav landmark; defaults to "Sections" when `nav` is given. */
  navLabel?: string
  testId?: string
}): ReactElement {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const exit = useExitPresence(open)
  // What the panel showed last while open, so the exit fades real content even when the caller already cleared its state.
  const last = useRef({ title, description, children, footer, nav })
  if (open) last.current = { title, description, children, footer, nav }
  const shown = open ? { title, description, children, footer, nav } : last.current
  useEffect(() => {
    const el = ref.current
    if (!el || !open) return undefined
    const opener = document.activeElement as HTMLElement | null
    if (!el.open) el.showModal()
    el.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => {
      if (el.open) el.close()
      // Passive cleanups can run after the caller already moved focus on (a save that focuses the new row): give focus
      // back to the opener only when it is still on nothing or inside the closed dialog.
      const now = document.activeElement
      if (!now || now === document.body || el.contains(now)) opener?.focus?.()
      // The panel stays mounted (inert) for its exit: if the opener could not take focus (it was <body> or is gone),
      // never leave focus on a control inside the leaving dialog; drop it to the document instead.
      const still = document.activeElement
      if (still && still !== document.body && el.contains(still)) (still as HTMLElement).blur?.()
    }
  }, [open])
  return (
    <dialog
      ref={ref}
      className={dialogClass(size)}
      aria-labelledby={titleId}
      data-testid={testId}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      {exit.mounted && (
        <div className="dialog-panel" {...exitProps(exit.state)}>
          <div className="dialog-head">
            <div>
              <h2 id={titleId}>{shown.title}</h2>
              {shown.description && <p>{shown.description}</p>}
            </div>
            <IconButton icon={X} label="Close dialog" size="sm" onClick={onClose} />
          </div>
          {shown.nav ? (
            <div className="dialog-split">
              <nav className="dialog-nav" aria-label={navLabel ?? 'Sections'}>
                {shown.nav}
              </nav>
              <div className="dialog-body">{shown.children}</div>
            </div>
          ) : (
            <div className="dialog-body">{shown.children}</div>
          )}
          {shown.footer && <div className="dialog-foot">{shown.footer}</div>}
        </div>
      )}
    </dialog>
  )
}

/** Confirmation on Dialog. Focus starts on Cancel. */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  danger,
  confirmTestId,
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel
}: {
  /** The dismissing button's text, for a confirm where "Cancel" could mean the very thing being confirmed. */
  cancelLabel?: string
  open: boolean
  title: string
  body: ReactNode
  confirmLabel: string
  danger?: boolean
  /** data-testid of the confirm button (e2e hooks for confirms whose label is not unique). */
  confirmTestId?: string
  onConfirm: () => void
  onCancel: () => void
}): ReactElement {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={
        <>
          <Button autoFocusDialog onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} testId={confirmTestId} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {body}
    </Dialog>
  )
}
