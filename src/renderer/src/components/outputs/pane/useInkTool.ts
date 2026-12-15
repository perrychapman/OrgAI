// The pointer side of the ink tools (docs/design/outputs-viewer.md 4.4): capture a stroke, thin it while it is drawn,
// simplify it when it ends, make or extend the pane's mark draft, and erase draft strokes. The keyboard path is
// useRegionKeys (RegionLayer.tsx). Pure maths lives in lib/outputInk.ts.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import type { OutputNoteAnchor, SlideBox } from '@shared/types'
import { OUTPUT_NOTE_INK_POINTS_MAX } from '@shared/types'
import { anchorDescription, cleanLabels } from '../../../lib/outputNotes'
import { INK_MIN_STEP, boundsOf, countPoints, fitsCaps, hitStroke, pathLength, simplifyStroke, thinAppend } from '../../../lib/outputInk'
import type { InkStroke, InkTool } from '../../../lib/outputInk'
import type { RegionTool } from '../outputDetailContext'
import { useOutputDetail } from '../outputDetailContext'

export const INK_FULL_TEXT = 'This mark is full. Keep it or discard it, then start a new one.'
export const INK_BUSY_TEXT = 'Keep or discard the current mark first.'
/** Erase reaches this far (screen px) from the pointer. */
export const ERASE_REACH_PX = 8

type InkAnchor = Extract<OutputNoteAnchor, { type: 'ink' }>

/** The sr-only sentence a drawing viewport carries while a tool is on (null when Select is on). */
export function toolHint(tool: RegionTool): string | null {
  const place = 'Press Enter to place an area, arrow keys move it, Shift with arrows resizes it, Enter confirms, Escape cancels.'
  switch (tool) {
    case 'pen':
      return `Draw tool on. Drag to draw. ${place} Escape twice returns to Select.`
    case 'highlighter':
      return `Highlight tool on. Drag to highlight. ${place} Escape twice returns to Select.`
    case 'erase':
      return 'Erase tool on. Drag across a mark you have not kept yet to remove it. To remove a kept mark, use the Marks list. Escape returns to Select.'
    case 'box':
      return `Box tool on. Drag to draw a box. ${place} Escape twice returns to Select.`
    case 'ellipse':
      return `Circle tool on. Drag to draw a circle. ${place} Escape twice returns to Select.`
    default:
      return null
  }
}

export interface InkToolState {
  /** A pointer ink tool is on in the pane (pen, highlighter or erase). */
  active: boolean
  tool: 'off' | 'pen' | 'highlighter' | 'erase'
  /** The stroke being drawn right now (not yet in the draft). */
  current: InkStroke | null
  /** The draft's strokes on this slide (empty when the draft is not ink here). */
  draftStrokes: InkStroke[]
  draftTool: InkTool | null
  handlers: {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void
    onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void
    onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => void
    onLostPointerCapture: (e: ReactPointerEvent<HTMLDivElement>) => void
  }
}

function sameSurface(anchor: { slide?: number; page?: unknown }, surface: { slide?: number; page?: number }): boolean {
  return anchor.slide === surface.slide && anchor.page === surface.page
}

export function useInkTool(opts: { slide?: number; page?: number; labelsIn?: (box: SlideBox) => string[]; root: RefObject<HTMLElement | null> }): InkToolState {
  const ctx = useOutputDetail()
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  const optsRef = useRef(opts)
  optsRef.current = opts
  const [current, setCurrent] = useState<InkStroke | null>(null)
  // The stroke in progress lives in a ref too: pointer events can arrive faster than React renders.
  const strokeRef = useRef<InkStroke | null>(null)
  const eraseRef = useRef(false)

  const draftAnchor = ctx?.draft?.anchor
  const inkDraft: InkAnchor | null = draftAnchor && draftAnchor.type === 'ink' && sameSurface(draftAnchor, opts) ? draftAnchor : null
  const draftStrokes: InkStroke[] = inkDraft ? inkDraft.strokes : []
  const draftRef = useRef<InkStroke[]>(draftStrokes)
  draftRef.current = draftStrokes

  const regionTool = ctx?.regionTool ?? 'off'
  const tool: InkToolState['tool'] = regionTool === 'pen' || regionTool === 'highlighter' || regionTool === 'erase' ? regionTool : 'off'
  const active = ctx !== null && ctx.surface === 'pane' && ctx.mode === 'preview' && tool !== 'off'

  // Switching tool, mode or surface drops a stroke in progress.
  useEffect(() => {
    if (!active) {
      strokeRef.current = null
      eraseRef.current = false
      setCurrent(null)
    }
  }, [active, tool])

  const point = useCallback((clientX: number, clientY: number): [number, number] | null => {
    const r = optsRef.current.root.current?.getBoundingClientRect()
    if (!r || r.width <= 0 || r.height <= 0) return null
    return [(clientX - r.left) / r.width, (clientY - r.top) / r.height]
  }, [])

  /** Every point an event carries: the coalesced ones when the browser has them, else the event itself. */
  const pointsOf = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>): Array<[number, number]> => {
      const native = e.nativeEvent as PointerEvent
      const list = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : []
      const source = list.length ? list : [native]
      const out: Array<[number, number]> = []
      for (const ev of source) {
        const p = point(ev.clientX, ev.clientY)
        if (p) out.push(p)
      }
      return out
    },
    [point]
  )

  /** Makes the pane draft from these strokes (one draft: the text typed so far is kept). */
  const writeDraft = useCallback((strokes: InkStroke[], inkTool: InkTool): void => {
    const c = ctxRef.current
    if (!c) return
    if (!strokes.length) {
      c.setDraft(null)
      return
    }
    const b = boundsOf(strokes)
    const raw = b ? (optsRef.current.labelsIn?.(b) ?? []) : []
    const labels = cleanLabels(raw)
    const { slide, page } = optsRef.current
    const anchor: OutputNoteAnchor = { type: 'ink', ...(slide ? { slide } : {}), ...(page ? { page } : {}), tool: inkTool, strokes, ...(labels.length ? { labels } : {}) }
    c.setDraft({ anchor, description: anchorDescription(anchor), text: c.draft?.text ?? '', via: 'pointer' })
  }, [])

  const erase = useCallback(
    (pts: Array<[number, number]>): void => {
      const r = optsRef.current.root.current?.getBoundingClientRect()
      const c = ctxRef.current
      if (!r || !c || !c.draft) return
      const a = c.draft.anchor
      if (a.type !== 'ink' || !sameSurface(a, optsRef.current)) return
      const reach = { x: ERASE_REACH_PX / Math.max(1, r.width), y: ERASE_REACH_PX / Math.max(1, r.height) }
      let strokes = draftRef.current
      let changed = false
      for (const p of pts) {
        const i = hitStroke(strokes, { x: p[0], y: p[1] }, reach)
        if (i < 0) continue
        strokes = strokes.filter((_, j) => j !== i)
        changed = true
      }
      if (!changed) return
      draftRef.current = strokes
      writeDraft(strokes, a.tool)
      if (!strokes.length) c.announce('Mark discarded.')
    },
    [writeDraft]
  )

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const c = ctxRef.current
    if (!active || !c || e.button !== 0) return
    const capture = (): void => {
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // A synthetic pointer id has nothing to capture.
      }
    }
    if (tool === 'erase') {
      capture()
      eraseRef.current = true
      erase(pointsOf(e))
      return
    }
    const d = c.draft
    if (d) {
      const a = d.anchor
      const same = a.type === 'ink' && a.tool === tool && sameSurface(a, optsRef.current)
      if (!same) {
        c.announce(INK_BUSY_TEXT)
        return
      }
    }
    if (!fitsCaps([...draftRef.current, [[0, 0]]])) {
      c.announce(INK_FULL_TEXT)
      return
    }
    const first = pointsOf(e)[0]
    if (!first) return
    capture()
    const stroke = thinAppend([], first)
    strokeRef.current = stroke
    setCurrent(stroke)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (eraseRef.current) {
      erase(pointsOf(e))
      return
    }
    const s = strokeRef.current
    if (!s) return
    let next = s
    const room = OUTPUT_NOTE_INK_POINTS_MAX - countPoints(draftRef.current)
    for (const p of pointsOf(e)) {
      if (next.length >= room) break
      next = thinAppend(next, p)
    }
    if (next !== s) {
      strokeRef.current = next
      setCurrent(next)
    }
  }

  const finish = (e: ReactPointerEvent<HTMLDivElement>, keep: boolean): void => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // Already released.
    }
    if (eraseRef.current) {
      eraseRef.current = false
      return
    }
    const s = strokeRef.current
    strokeRef.current = null
    setCurrent(null)
    const c = ctxRef.current
    if (!s || !keep || !c || tool === 'off' || tool === 'erase') return
    const last = pointsOf(e)[0]
    const simple = simplifyStroke(last ? thinAppend(s, last) : s)
    // A tap, or a stroke that came to one point (or a jitter shorter than two thin steps), is not a mark.
    if (simple.length < 2 || pathLength(simple) < INK_MIN_STEP * 2) return
    const strokes = [...draftRef.current, simple]
    if (!fitsCaps(strokes)) {
      c.announce(INK_FULL_TEXT)
      return
    }
    draftRef.current = strokes
    writeDraft(strokes, tool)
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => finish(e, true)
  const onPointerCancel = (e: ReactPointerEvent<HTMLDivElement>): void => finish(e, false)
  // Capture lost without an up (the window lost focus): end like an up, once.
  const onLostPointerCapture = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (strokeRef.current || eraseRef.current) finish(e, true)
  }

  return {
    active,
    tool,
    current,
    draftStrokes,
    draftTool: inkDraft ? inkDraft.tool : null,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture }
  }
}
