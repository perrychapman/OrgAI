// The deck viewer: strip + stage (docs/design/outputs-2.md 13.1). The stage is fit-to-pane on both surfaces (no Ctrl+wheel
// zoom yet: usePanZoom is built around a free-pan drawing, a slide is always shown whole).
import { useViewMotion } from '../../lib/useViewMotion'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactElement } from 'react'
import { ChevronLeft, ChevronRight, MessageSquarePlus } from 'lucide-react'
import type { SlideBox, SlidePreview } from '@shared/types'
import { IconButton } from '../ui/IconButton'
import { Button } from '../ui/Button'
import {
  FIDELITY_NOTE,
  labelsInBox,
  openNotesBySlide,
  slideAspect,
  slideCounter,
  slideKey,
  thumbName,
  truncatedSlidesLine
} from '../../lib/slideStage'
import { SegmentedControl } from '../ui/SegmentedControl'
import { BarToggle, PreviewBar, useFilesBar, useFileBarForm } from './PreviewBar'
import SlidePresent from './SlidePresent'
import { useOutputDetail } from './outputDetailContext'
import { useOutputView } from './previewStatus'
import RegionLayer, { useRegionKeys } from './RegionLayer'
import InkLayer from './pane/InkLayer'
import { toolHint } from './pane/useInkTool'
import SlideStage from './SlideStage'
import SlideStrip from './SlideStrip'
import '../../styles/outputs-slides.css'

export interface SlideViewerProps {
  size: { w: number; h: number }
  slides: SlidePreview[]
  truncatedSlides?: number
  title: string
}

const WHOLE: SlideBox = { x: 0, y: 0, w: 1, h: 1 }

const SLIDE_VIEWS: { value: 'slide' | 'grid'; label: string }[] = [
  { value: 'slide', label: 'Slide' },
  { value: 'grid', label: 'Grid' }
]

export default function SlideViewer({ size, slides, truncatedSlides, title }: SlideViewerProps): ReactElement {
  const ctx = useOutputDetail()
  const view = useOutputView()
  const files = useFilesBar()
  const compact = useFileBarForm() === 'compact'
  const [layout, setLayout] = useState<'slide' | 'grid'>('slide')
  const [presenting, setPresenting] = useState(false)
  const surface = ctx?.surface ?? (view.context === 'dialog' ? 'viewer' : 'detail')
  // The panel is narrow: it keeps the stage, Previous / Next and the counter. The filmstrip and the speaker notes are the Larger view's.
  const panel = surface !== 'viewer'
  const [index, setIndex] = useState(0)
  const [wide, setWide] = useState(true)
  const [notesOpen, setNotesOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const count = slides.length
  const at = Math.min(index, Math.max(count - 1, 0))
  const slide = slides[at]
  const viewMotion = useViewMotion(slide ? `${layout}:${at}` : null)

  // The container query's answer, also needed for the strip's orientation.
  useEffect(() => {
    const el = root.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setWide(el.clientWidth >= 700))
    ro.observe(el)
    setWide(el.clientWidth >= 700)
    return () => ro.disconnect()
  }, [count])

  const notes = ctx?.notes ?? null
  const version = ctx?.version ?? 0
  const openNotes = useMemo(() => openNotesBySlide(notes, version), [notes, version])

  const labelsIn = useCallback((box: SlideBox): string[] => (slide ? labelsInBox(slide, box) : []), [slide])
  const regionKeys = useRegionKeys({ slide: slide?.n, labelsIn })

  // A whole-slide selection so a note can attach when no region is drawn. Region drawing replaces it.
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  const slideNo = slide?.n
  useEffect(() => {
    if (!slideNo) return
    ctxRef.current?.setSelection({ anchor: { type: 'slide', slide: slideNo }, description: `Slide ${slideNo}` })
  }, [slideNo])
  useEffect(
    () => () => {
      const sel = ctxRef.current?.selection
      if (sel && sel.anchor.type === 'slide') ctxRef.current?.setSelection(null)
    },
    []
  )

  // Show in output: bring a note's slide into view.
  const shown = ctx?.shownNote ?? null
  useEffect(() => {
    if (!shown) return
    const n = ctxRef.current?.notes?.find((x) => x.id === shown)
    const a = n?.anchor
    const target = a?.type === 'slide' ? a.slide : a?.type === 'region' || a?.type === 'ink' ? a.slide : undefined
    if (!target) return
    const i = slides.findIndex((s) => s.n === target)
    if (i >= 0) setIndex(i)
  }, [shown, slides])

  const go = (i: number): void => setIndex(Math.min(Math.max(i, 0), Math.max(count - 1, 0)))
  // Previous / Next by button: at the first or last slide the pressed button turns disabled and would drop focus to the
  // page, so focus moves to the stage then (spec 14.3).
  const stepButton = (i: number): void => {
    const to = Math.min(Math.max(i, 0), Math.max(count - 1, 0))
    go(to)
    if (to === 0 || to === count - 1) requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[data-testid=slide-stage]')?.focus({ preventScroll: true }))
  }

  const onStageKey = (e: KeyboardEvent): void => {
    if (regionKeys(e, WHOLE)) return
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const next = slideKey(e.key, at, count, false)
    if (next === null) return
    e.preventDefault()
    go(next)
  }

  if (count === 0 || !slide) {
    return (
      <div className="output-slides" data-testid="output-slides" data-state="empty" data-surface={surface} ref={root}>
        <p className="output-preview-note">This deck has no slides.</p>
      </div>
    )
  }

  const truncated = truncatedSlidesLine(truncatedSlides)
  const notesId = 'slide-notes-body'
  // While a tool is on, the stage also says which one and how to use it by keyboard (its name stays).
  const toolText = ctx && ctx.mode === 'preview' ? toolHint(ctx.regionTool) : null
  const toolHintId = `slide-tool-hint-${surface}`
  const slideLabel = slide.title ? `${slideCounter(slide.n, count)}: ${slide.title}` : slideCounter(slide.n, count)

  const stage = (
    <div
      data-view-motion={viewMotion} className="slide-stage"
      data-testid="slide-stage"
      role="group"
      aria-roledescription="slide"
      aria-label={slideLabel}
      aria-describedby={toolText ? toolHintId : undefined}
      tabIndex={0}
      style={{ ['--slide-aspect' as string]: String(slideAspect(size)) }}
      onKeyDown={onStageKey}
    >
      <SlideStage slide={slide} size={size}>
        <div className="slide-region-host">
          <RegionLayer slide={slide.n} naturalW={size.w} naturalH={size.h} labelsIn={labelsIn} />
          <InkLayer slide={slide.n} naturalW={size.w} naturalH={size.h} labelsIn={labelsIn} />
        </div>
      </SlideStage>
      {toolText && (
        <p id={toolHintId} className="sr-only" data-testid="tool-hint">
          {toolText}
        </p>
      )}
    </div>
  )
  const revise = ctx ? (
    <Button
      size="sm"
      variant="ghost"
      icon={MessageSquarePlus}
      testId="slide-revise"
      onClick={() =>
        ctx.openRevise({
          scope: 'selection',
          selection: { anchor: { type: 'slide', slide: slide.n }, description: `Slide ${slide.n}` }
        })
      }
    >
      Revise this slide
    </Button>
  ) : null

  if (files) {
    // The Files page's deck (pages/Files.md section 3 "Deck"): one bar (Previous, the counter, Next, Slide / Grid, Speaker
    // notes, Revise this slide; Present at the end), the stage, then the thumbnails in a row under it.
    const showGrid = (i: number): void => {
      go(i)
      setLayout('slide')
      requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[data-testid=slide-stage]')?.focus({ preventScroll: true }))
    }
    return (
      <div className="output-slides" data-testid="output-slides" data-state="ready" data-surface={surface} data-layout="files" data-view={layout} ref={root}>
        <PreviewBar label="Slide controls" testId="output-pv-bar" end={compact ? <Button size="sm" variant="ghost" onClick={() => setLayout('slide')}>Fit</Button> : <Button size="sm" variant="primary" testId="slide-present" onClick={() => setPresenting(true)}>Present</Button>} extras={compact ? <><BarToggle label="Grid" pressed={layout === 'grid'} onChange={(on) => setLayout(on ? 'grid' : 'slide')} /><BarToggle label="Notes" pressed={notesOpen} onChange={setNotesOpen} testId="slide-notes-toggle" /></> : undefined}>
          <IconButton icon={ChevronLeft} label="Previous slide" size="sm" disabled={at === 0} onClick={() => stepButton(at - 1)} testId="slide-prev" />
          <span className="slide-counter" role="status" data-testid="slide-counter">
            {slideCounter(slide.n, count)}
          </span>
          <IconButton icon={ChevronRight} label="Next slide" size="sm" disabled={at >= count - 1} onClick={() => stepButton(at + 1)} testId="slide-next" />
          {!compact && <><span data-testid="slide-view">
            <SegmentedControl<'slide' | 'grid'> label="Show" value={layout} onChange={setLayout} options={SLIDE_VIEWS} size="sm" />
          </span>
          {layout === 'slide' && <BarToggle label="Speaker notes" pressed={notesOpen} onChange={setNotesOpen} testId="slide-notes-toggle" />}
          {revise}</>}
        </PreviewBar>
        {layout === 'grid' ? (
          <ul data-view-motion={viewMotion} className="slide-grid" aria-label="Slides" data-testid="slide-grid">
            {slides.map((s, i) => (
              <li key={s.n}>
                <button type="button" className={`slide-grid-item${i === at ? ' is-on' : ''}`} aria-current={i === at ? 'true' : undefined} aria-label={thumbName(s, openNotes.get(s.n) ?? 0)} data-testid="slide-grid-item" data-n={s.n} onClick={() => showGrid(i)}>
                  <span className="slide-thumb-num" aria-hidden="true">
                    {s.n}
                  </span>
                  <SlideStage slide={s} size={size} thumbnail />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="slide-main">
            {stage}
            {notesOpen ? (
              <p id={notesId} className="slide-notes-body" data-testid="slide-notes-body">
                {slide.notes?.trim() ? slide.notes : 'This slide has no speaker notes.'}
              </p>
            ) : null}
            {!compact && <SlideStrip slides={slides} size={size} index={at} onSelect={go} openNotes={openNotes} vertical={false} />}
          </div>
        )}
        <p className="output-preview-note slide-fidelity" data-testid="slide-fidelity">
          {FIDELITY_NOTE}
        </p>
        {truncated ? (
          <p className="output-preview-note" data-testid="slide-truncated">
            {truncated}
          </p>
        ) : null}
        {presenting && (
          <SlidePresent
            slides={slides}
            size={size}
            start={at}
            title={title}
            onClose={(i) => {
              setPresenting(false)
              go(i)
            }}
          />
        )}
      </div>
    )
  }

  return (
    <div className="output-slides" data-testid="output-slides" data-state="ready" data-surface={surface} data-wide={wide ? 'true' : 'false'} ref={root}>
     <div className="slide-layout">
      <div className="slide-main">
        <div
          data-view-motion={viewMotion} className="slide-stage"
          data-testid="slide-stage"
          role="group"
          aria-roledescription="slide"
          aria-label={slideLabel}
          aria-describedby={toolText ? toolHintId : undefined}
          tabIndex={0}
          style={{ ['--slide-aspect' as string]: String(slideAspect(size)) }}
          onKeyDown={onStageKey}
        >
          <SlideStage slide={slide} size={size}>
            <div className="slide-region-host">
              <RegionLayer slide={slide.n} naturalW={size.w} naturalH={size.h} labelsIn={labelsIn} />
              <InkLayer slide={slide.n} naturalW={size.w} naturalH={size.h} labelsIn={labelsIn} />
            </div>
          </SlideStage>
          {toolText && (
            <p id={toolHintId} className="sr-only" data-testid="tool-hint">
              {toolText}
            </p>
          )}
        </div>
        <div className="slide-bar">
          <IconButton icon={ChevronLeft} label="Previous slide" size="sm" disabled={at === 0} onClick={() => stepButton(at - 1)} testId="slide-prev" />
          <span className="slide-counter" role="status" data-testid="slide-counter">
            {slideCounter(slide.n, count)}
          </span>
          <IconButton icon={ChevronRight} label="Next slide" size="sm" disabled={at >= count - 1} onClick={() => stepButton(at + 1)} testId="slide-next" />
          <span className="slide-bar-gap" />
          {ctx ? (
            <Button
              size="sm"
              icon={MessageSquarePlus}
              testId="slide-revise"
              onClick={() =>
                ctx.openRevise({
                  scope: 'selection',
                  selection: { anchor: { type: 'slide', slide: slide.n }, description: `Slide ${slide.n}` }
                })
              }
            >
              Revise this slide
            </Button>
          ) : null}
        </div>
        {panel ? null : (
          <div className="slide-notes" data-testid="slide-notes" data-open={notesOpen ? 'true' : 'false'}>
            <button
              type="button"
              className="slide-notes-toggle"
              aria-expanded={notesOpen}
              aria-controls={notesId}
              onClick={() => setNotesOpen((o) => !o)}
            >
              Speaker notes
            </button>
            {notesOpen ? (
              <p id={notesId} className="slide-notes-body" data-testid="slide-notes-body">
                {slide.notes?.trim() ? slide.notes : 'This slide has no speaker notes.'}
              </p>
            ) : null}
          </div>
        )}
        <p className="output-preview-note slide-fidelity" data-testid="slide-fidelity">
          {FIDELITY_NOTE}
        </p>
        {truncated ? (
          <p className="output-preview-note" data-testid="slide-truncated">
            {truncated}
          </p>
        ) : null}
      </div>
      {panel ? null : <SlideStrip slides={slides} size={size} index={at} onSelect={go} openNotes={openNotes} vertical={wide} focusOnMount={surface === 'viewer'} />}
     </div>
    </div>
  )
}
