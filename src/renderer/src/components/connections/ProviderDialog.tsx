import type { HTMLAttributes, ReactElement, SyntheticEvent } from 'react'
import { useEffect, useRef } from 'react'
import type { ConnectionInfo } from '@shared/types'
import { isProxyConnection } from '@shared/types'
import { Dialog } from '../ui/Dialog'
import { BuiltinProvider } from './BuiltinProvider'
import ProxyProvider from './ProxyProvider'
import { howOf, providerName } from './providerModel'

/** Why the pop-up opened: Settings focuses its first control, Connect its sign-in action (as the old header Connect did). */
export type OpenIntent = 'settings' | 'connect'

/** React types `onCancel` only on <dialog>; React dispatches it (and lets it bubble) on any element. */
const STOP_NESTED_CANCEL = { onCancel: (e: SyntheticEvent) => e.stopPropagation() } as HTMLAttributes<HTMLDivElement>

/** The first control of the pop-up's left column: the checked sign-in option, a field, a button, a list. */
const FIRST_CONTROL = '.seg input:checked, input:not([type=radio]), button:not(:disabled), select, [tabindex="0"]'

/**
 * The pop-up for one provider (the app's Dialog, size modal). `info` undefined closes it (a removed proxy). Focus lands
 * on the first control of the left column, or on the sign-in action when it was opened from a tile's Connect.
 */
export default function ProviderDialog({
  announcement,
  info,
  intent,
  onClose,
  onRemoved,
  existingNames
}: {
  announcement: string
  info: ConnectionInfo | undefined
  intent: OpenIntent
  onClose: () => void
  onRemoved: (name: string) => void
  existingNames: string[]
}): ReactElement {
  const open = !!info
  const ref = useRef<HTMLDivElement>(null)
  const id = info?.connection.id
  useEffect(() => {
    if (!open) return undefined
    // After the Dialog has shown the modal and mounted its content (its effect runs after this one).
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => {
        const col = ref.current?.querySelector<HTMLElement>('.pp-col')
        if (!col) return
        const target = (intent === 'connect' ? col.querySelector<HTMLElement>('.pp-signin-primary:not(:disabled)') : null) ?? col.querySelector<HTMLElement>(FIRST_CONTROL)
        target?.focus()
      })
    })
    return () => cancelAnimationFrame(raf)
    // Once per opening of a provider, not on every status change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id])
  const name = info ? providerName(info) : ''
  return (
    <Dialog open={open} onClose={onClose} title={name} description={info ? howOf(info) : undefined} size="modal" testId="provider-dialog">
      {/* A confirm or the remap preview inside the pop-up is its own <dialog>: React passes its `cancel` (Escape) up the
          component tree, where the pop-up's Dialog would close too and lose unsaved edits (review M1). The pop-up's own
          cancel fires on its <dialog>, above this element, so stopping it here only affects the nested ones. */}
      <div ref={ref} className="pp-host" {...STOP_NESTED_CANCEL}>
        <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
        {info &&
          (isProxyConnection(info.connection) ? (
            <ProxyProvider key={info.connection.id} info={info} onClose={onClose} onRemoved={onRemoved} existingNames={existingNames} />
          ) : (
            <BuiltinProvider key={info.connection.id} info={info} onClose={onClose} />
          ))}
      </div>
    </Dialog>
  )
}
