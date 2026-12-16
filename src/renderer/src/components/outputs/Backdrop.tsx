// The image backdrop of the Files page (pages/Files.md section 3 "Image and SVG"): Checker, Dark or Light behind a picture
// or drawing. A per-user view preference kept in localStorage, never saved with the file.
import type { ReactElement } from 'react'
import { useSyncExternalStore } from 'react'
import { IMAGE_BACKDROP_KEY, readBackdrop, type ImageBackdrop } from '../../lib/outputViewTools'
import { SegmentedControl } from '../ui/SegmentedControl'

const OPTIONS: { value: ImageBackdrop; label: string }[] = [
  { value: 'checker', label: 'Checker' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' }
]

const listeners = new Set<() => void>()
let now: ImageBackdrop | null = null
function read(): ImageBackdrop {
  if (now === null) {
    try {
      now = readBackdrop(localStorage.getItem(IMAGE_BACKDROP_KEY))
    } catch {
      now = 'checker'
    }
  }
  return now
}
function write(next: ImageBackdrop): void {
  now = next
  try {
    localStorage.setItem(IMAGE_BACKDROP_KEY, next)
  } catch {
    /* storage unavailable: the choice lasts for this window */
  }
  for (const l of listeners) l()
}

export function useBackdrop(): [ImageBackdrop, (next: ImageBackdrop) => void] {
  const value = useSyncExternalStore((l) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, read)
  return [value, write]
}

export function BackdropSwitch({ value, onChange }: { value: ImageBackdrop; onChange: (next: ImageBackdrop) => void }): ReactElement {
  return (
    <span data-testid="output-backdrop">
      <SegmentedControl<ImageBackdrop> label="Background" value={value} onChange={onChange} options={OPTIONS} size="sm" />
    </span>
  )
}
