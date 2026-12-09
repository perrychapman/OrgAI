import type { ReactElement, ReactNode } from 'react'
import { useCallback, useMemo, useRef, useState } from 'react'
import { ConfirmDialog } from './Dialog'

export { ConfirmDialog }

export interface ConfirmOptions {
  title: string
  body: ReactNode
  confirmLabel: string
  /** Danger variant for destructive confirms (discard, delete, remove). */
  danger?: boolean
  /** data-testid of the confirm button. */
  confirmTestId?: string
  /** The dismissing button's text (default Cancel). */
  cancelLabel?: string
}

/**
 * Promise-style confirmation that replaces window.confirm().
 *   const { confirm, dialog } = useConfirm()
 *   if (await confirm({ title: 'Discard branch?', body: '...', confirmLabel: 'Discard', danger: true })) ...
 *   return <>{...}{dialog}</>
 * Resolves true on confirm, false on Cancel, Esc or backdrop click. Focus starts on Cancel.
 */
export function useConfirm(): { confirm: (opts: ConfirmOptions) => Promise<boolean>; dialog: ReactElement } {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null)
  const [shown, setShown] = useState<ConfirmOptions | null>(null)
  const resolver = useRef<((ok: boolean) => void) | null>(null)
  const settle = useCallback((ok: boolean): void => {
    resolver.current?.(ok)
    resolver.current = null
    setOpts(null)
  }, [])
  const confirm = useCallback((o: ConfirmOptions): Promise<boolean> => {
    resolver.current?.(false)
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve
      setShown(o)
      setOpts(o)
    })
  }, [])
  // One element per question: a host that re-renders often (a live run's status events) hands React the same element, so
  // an open dialog is not re-rendered by it, and its content (buttons under a pointer, a focused Cancel) never churns.
  const dialog = useMemo(
    () => (
      <ConfirmDialog
        open={opts !== null}
        title={shown?.title ?? ''}
        body={shown?.body}
        confirmLabel={shown?.confirmLabel ?? 'Confirm'}
        danger={shown?.danger}
        confirmTestId={shown?.confirmTestId}
        cancelLabel={shown?.cancelLabel}
        onConfirm={() => settle(true)}
        onCancel={() => settle(false)}
      />
    ),
    [opts, shown, settle]
  )
  return { confirm, dialog }
}
