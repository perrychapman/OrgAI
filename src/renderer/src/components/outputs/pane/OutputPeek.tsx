import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { RunOutput } from '@shared/types'
import { X } from 'lucide-react'
import { IconButton } from '../../ui/IconButton'
import { exitProps, useExitPresence } from '../../../lib/useExitPresence'
import { FileCard } from './FileCard'

export interface PeekArrival {
  outputs: RunOutput[]
  sequence: number
}

export function addPeekArrival(previous: PeekArrival | null, output: RunOutput, fresh: boolean): PeekArrival {
  const outputs = fresh ? [] : previous?.outputs ?? []
  return {
    outputs: [...outputs.filter((item) => item.id !== output.id), output],
    sequence: (previous?.sequence ?? 0) + 1
  }
}

export function OutputPeek({ arrival, suppressed, onFile, onFiles }: {
  arrival: PeekArrival | null
  suppressed: boolean
  onFile(output: RunOutput, keyboard: boolean): void
  onFiles(): void
}): ReactElement | null {
  const [dismissed, dismiss] = useState(-1)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const remaining = useRef(8000)
  const sequence = arrival?.sequence
  const visible = !suppressed && sequence !== undefined && sequence !== dismissed
  const exit = useExitPresence(visible)

  useEffect(() => { remaining.current = 8000 }, [sequence])
  useEffect(() => {
    if (!visible || hovered || focused || sequence === undefined) return
    const started = performance.now()
    const timer = window.setTimeout(() => dismiss(sequence), remaining.current)
    return () => {
      window.clearTimeout(timer)
      remaining.current = Math.max(0, remaining.current - (performance.now() - started))
    }
  }, [visible, hovered, focused, sequence])
  useEffect(() => {
    if (!visible) {
      setHovered(false)
      setFocused(false)
    }
    if (suppressed && sequence !== undefined) dismiss(sequence)
  }, [visible, suppressed, sequence])

  if (!arrival || !exit.mounted) return null
  const [output] = arrival.outputs
  const stack = arrival.outputs.length > 1
  const message = stack ? `${arrival.outputs.length} new files` : `New file: ${output.title}`
  return (
    <div className="output-file-peek" data-testid="output-peek" {...exitProps(exit.state)}
      onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false) }}>
      <span className="sr-only" role="status">{visible ? message : ''}</span>
      {stack
        ? <button type="button" className="output-file-card" data-testid="output-peek-open" onClick={onFiles}>
            <span className="output-file-card-copy"><strong>{message}</strong><span>{arrival.outputs.map((item) => item.title).join(', ')}</span></span>
            <span className="output-file-card-state">Files</span>
          </button>
        : <FileCard output={output} testId="output-peek-open" onOpen={(keyboard) => onFile(output, keyboard)} />}
      <IconButton icon={X} size="sm" label="Dismiss" testId="output-peek-dismiss" onClick={() => {
        document.querySelector<HTMLElement>('[data-testid=side-tab-outputs], .live-drawer-toggle')?.focus({ preventScroll: true })
        dismiss(arrival.sequence)
      }} />
    </div>
  )
}
