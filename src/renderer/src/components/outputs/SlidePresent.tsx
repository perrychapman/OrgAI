// Present (pages/Files.md section 3 "Deck"): the deck as a full-window slide show inside the app window. It is the shared
// Dialog (a native modal <dialog>), so Escape always leaves it, focus is held inside while it is open and goes back to the
// Present button when it closes, and the page behind is inert. Keys: Right, Down, PageDown, Space and Enter go on; Left, Up,
// PageUp and Backspace go back; Home and End jump. The slide is drawn by SlideStage (React elements, never HTML).
import type { KeyboardEvent, ReactElement } from 'react'
import { useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { SlidePreview } from '@shared/types'
import { presentKey } from '../../lib/outputViewTools'
import { slideAspect, slideCounter } from '../../lib/slideStage'
import { Dialog } from '../ui/Dialog'
import { IconButton } from '../ui/IconButton'
import SlideStage from './SlideStage'

export default function SlidePresent({ slides, size, start, title, onClose }: { slides: SlidePreview[]; size: { w: number; h: number }; start: number; title: string; onClose: (at: number) => void }): ReactElement {
  const [at, setAt] = useState(Math.min(Math.max(start, 0), Math.max(slides.length - 1, 0)))
  const stage = useRef<HTMLDivElement>(null)
  const slide = slides[at]
  const count = slides.length
  // A button press that reaches the first or last slide disables that button: focus moves to the stage, never the page.
  const stepButton = (to: number): void => {
    setAt(to)
    if (to === 0 || to === count - 1) requestAnimationFrame(() => stage.current?.focus({ preventScroll: true }))
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    // A focused button keeps Enter and Space for itself.
    if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).closest('button')) return
    const next = presentKey(e.key, at, count)
    if (next === null) return
    e.preventDefault()
    setAt(next)
  }
  return (
    <Dialog open onClose={() => onClose(at)} title={`Presenting ${title}`} size="wide" testId="slide-present-dialog">
      <div className="slide-present" onKeyDown={onKeyDown}>
        <div
          ref={stage}
          className="slide-present-stage"
          data-testid="slide-present-stage"
          role="group"
          aria-roledescription="slide"
          aria-label={slide?.title ? `${slideCounter(slide.n, count)}: ${slide.title}` : slideCounter(slide?.n ?? 1, count)}
          tabIndex={0}
          data-autofocus=""
          style={{ ['--slide-aspect' as string]: String(slideAspect(size)) }}
        >
          {slide && <SlideStage slide={slide} size={size} />}
        </div>
        <div className="slide-present-bar">
          <IconButton icon={ChevronLeft} label="Previous slide" size="sm" disabled={at === 0} onClick={() => stepButton(Math.max(0, at - 1))} testId="slide-present-prev" />
          <span className="slide-counter" role="status" data-testid="slide-present-counter">
            {slideCounter(slide?.n ?? at + 1, count)}
          </span>
          <IconButton icon={ChevronRight} label="Next slide" size="sm" disabled={at >= count - 1} onClick={() => stepButton(Math.min(count - 1, at + 1))} testId="slide-present-next" />
          <span className="slide-present-hint">Esc to stop presenting</span>
        </div>
      </div>
    </Dialog>
  )
}
