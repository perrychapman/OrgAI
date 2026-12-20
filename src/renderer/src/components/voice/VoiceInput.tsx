import { useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { DictationControl } from './DictationControl'
import { discardVoice, useVoiceState } from './voiceSession'
import { appendDictation } from './voiceText'

/** Dictate into a single AI request. An action such as approval always remains explicit. */
export function VoiceInput({ value, onChange, disabled, maxLength }: {
  value: string
  onChange: (text: string) => void
  disabled?: boolean
  maxLength?: number
}): ReactElement | null {
  const state = useVoiceState()
  const owner = useMemo(() => ({}), [])
  const current = useRef({ value, onChange })
  const wrapper = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null)
  const [label, setLabel] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [error, setError] = useState('')
  useLayoutEffect(() => {
    const node = wrapper.current
    if (!node) return
    const inputs = node.parentElement?.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input[type="text"]')
    const input = Array.from(inputs ?? []).filter(item => item.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).pop()
    field.current = input ?? null
    setLabel(input?.getAttribute('aria-label') || input?.labels?.[0]?.textContent?.trim() || input?.placeholder || '')
    const stop = () => discardVoice(owner)
    const beforeAction = (event: Event) => {
      if (event.target instanceof Element && !node.contains(event.target) &&
        (event.type === 'submit' || event.target.closest('button, a, [role="button"]'))) stop()
    }
    const beforeKey = (event: KeyboardEvent) => {
      if (event.target === input && event.key === 'Enter' && !event.shiftKey && !event.isComposing) stop()
    }
    document.addEventListener('click', beforeAction, true)
    document.addEventListener('submit', beforeAction, true)
    document.addEventListener('keydown', beforeKey, true)
    window.addEventListener('blur', stop)
    return () => {
      document.removeEventListener('click', beforeAction, true)
      document.removeEventListener('submit', beforeAction, true)
      document.removeEventListener('keydown', beforeKey, true)
      window.removeEventListener('blur', stop)
    }
  }, [owner, state?.phase])
  useLayoutEffect(() => {
    if (disabled || (!value && current.current.value)) discardVoice(owner)
    current.current = { value, onChange }
  }, [disabled, value, onChange, owner])
  if (state?.phase !== 'ready') return null
  return (
    <div className="voice-input" ref={wrapper}>
      <DictationControl owner={owner} disabled={!!disabled} compact fieldLabel={label} onPreview={setPreview} onError={setError}
        onResult={(words, focus) => {
          const next = appendDictation(current.current.value, words)
          if (maxLength !== undefined && next.length > maxLength) {
            setError('Phrase too long. Shorten the draft and try again.')
            discardVoice(owner)
            return
          }
          setError('')
          current.current.value = next
          current.current.onChange(next)
          if (focus) field.current?.focus()
        }} />
      {preview !== null && <span className="voice-input-words">{preview || 'Listening…'}</span>}
      {error && <span role="status" className="voice-reply-error">{error}</span>}
    </div>
  )
}
