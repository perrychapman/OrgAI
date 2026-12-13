import type { KeyboardEvent } from 'react'
import { useCallback } from 'react'

/**
 * Key-repeat guard for the box's primary button (Send / Stop), as a capture-phase keydown handler on the box's wrapper.
 * A held Enter on a focused button repeats its click: the first press may Stop the reply, and the repeats would then press
 * Send (the button changes label in place). Only a fresh press acts; a repeated Enter or Space on the button is swallowed.
 * The text field has its own guard inside the message box (Composer: e.repeat, an Enter that began elsewhere).
 */
export function isRepeatOnPrimary(e: { repeat: boolean; key: string; target: unknown }): boolean {
  if (!e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return false
  const el = e.target as { closest?: (selector: string) => unknown } | null
  return typeof el?.closest === 'function' && !!el.closest('.composer-send')
}

export function useSendKeyGuard(): (e: KeyboardEvent<HTMLElement>) => void {
  return useCallback((e: KeyboardEvent<HTMLElement>) => {
    if (isRepeatOnPrimary({ repeat: e.repeat, key: e.key, target: e.target })) {
      e.preventDefault()
      e.stopPropagation()
    }
  }, [])
}
