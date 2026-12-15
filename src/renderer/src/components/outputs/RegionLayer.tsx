// Drawn note regions and the region tool (docs/design/outputs-2.md 11.2). Hosts (PanZoomSurface for diagram / svg / image,
// the slide viewer's stage) render <RegionLayer> inside their transformed content box, sized to the drawing's natural size,
// so regions follow pan and zoom, and call the key handler from the viewport's onKeyDown first.
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { OutputNoteAnchor, SlideBox } from '@shared/types'
import { anchorDescription, boxFromPoints, cleanLabels, defaultBox, isDeliberate, moveBox, pinNumbers, regionAnchor, resizeBox, stepFractions } from '../../lib/outputNotes'
import { inkFromBox } from '../../lib/outputInk'
import type { RegionTool } from './outputDetailContext'
import { isRegionShape, notesOfVersion, useOutputDetail } from './outputDetailContext'
import '../../styles/outputs-notes.css'

export interface RegionLayerProps {
  /** 1-based slide number on a deck, absent for image / svg / diagram. */
  slide?: number
  /** One-based page in a PDF. */
  page?: number
  /** The drawing's natural size in its own units (viewBox or pixels); regions are stored as fractions of it. */
  naturalW: number
  naturalH: number
  /** Texts of shapes whose bounds intersect a box (fractions); diagrams and slides supply it, images do not. */
  labelsIn?: (box: SlideBox) => string[]
}

/** The toolbar's Add note listens for this to open the composer once a region is confirmed. */
export const NOTE_COMPOSE_EVENT = 'orgai:output-note-compose'

// ---------- the keyboard draft (one at a time: only one surface has focus) ----------

/** The tools that place an area by keyboard: Box and Circle make region anchors, Draw and Highlight make ink anchors. */
type PlaceShape = 'box' | 'ellipse' | 'pen' | 'highlighter'
const isPlaceTool = (t: RegionTool): t is PlaceShape => isRegionShape(t) || t === 'pen' || t === 'highlighter'

const BUSY_TEXT = 'Keep or discard the current mark first.'

interface Draft {
  slide: number
  shape: PlaceShape
  box: SlideBox
}
let draft: Draft | null = null
const listeners = new Set<() => void>()
function setDraft(next: Draft | null): void {
  draft = next
  listeners.forEach((l) => l())
}
function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
const getDraft = (): Draft | null => draft

function Shape({ shape, box, className }: { shape: PlaceShape; box: SlideBox; className: string }): ReactElement {
  return shape === 'ellipse' ? (
    <ellipse className={className} cx={box.x + box.w / 2} cy={box.y + box.h / 2} rx={box.w / 2} ry={box.h / 2} vectorEffect="non-scaling-stroke" />
  ) : (
    <rect className={className} x={box.x} y={box.y} width={box.w} height={box.h} vectorEffect="non-scaling-stroke" />
  )
}

export default function RegionLayer({ slide, page, naturalW, naturalH, labelsIn }: RegionLayerProps): ReactElement | null {
  const ctx = useOutputDetail()
  const root = useRef<HTMLDivElement>(null)
  const live = useDraftState()
  const [drag, setDrag] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null)
  const anyTool = ctx?.regionTool ?? 'off'
  // Only Box and Circle draw regions; the ink tools belong to InkLayer.
  const tool = isRegionShape(anyTool) ? anyTool : 'off'
  const notes = useMemo(() => notesOfVersion(ctx?.notes ?? null, ctx?.version ?? 0), [ctx?.notes, ctx?.version])
  const pins = useMemo(() => pinNumbers(notes, ctx?.version ?? 0), [notes, ctx?.version])

  // A placed area belongs to the tool that placed it: turning the tool off or changing it drops the area.
  useEffect(() => {
    if (draft && draft.shape !== anyTool) setDraft(null)
  }, [anyTool])
  useEffect(() => () => setDraft(null), [])

  const point = useCallback((e: ReactPointerEvent<HTMLDivElement>): { x: number; y: number } => {
    const r = root.current?.getBoundingClientRect()
    if (!r || r.width <= 0 || r.height <= 0) return { x: 0, y: 0 }
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }
  }, [])

  if (!ctx || ctx.mode === 'compare' || naturalW <= 0 || naturalH <= 0) return null
  const here = (anchor: { slide?: number; page?: unknown }): boolean => anchor.slide === slide && anchor.page === page
  const regions = notes.flatMap((n) => (n.anchor.type === 'region' && here(n.anchor) ? [{ note: n, a: n.anchor }] : []))
  const sel = ctx.selection?.anchor.type === 'region' && here(ctx.selection.anchor) ? ctx.selection.anchor : null
  const kd = live && live.slide === (page ? -page : slide ?? 0) ? live : null

  const down = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (tool === 'off' || e.button !== 0) return
    // In the pane one mark is open at a time: keep or discard it before starting another.
    if (ctx.surface === 'pane' && ctx.draft) {
      ctx.announce(BUSY_TEXT)
      return
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // A synthetic pointer id has nothing to capture.
    }
    const p = point(e)
    setDraft(null)
    setDrag({ a: p, b: p })
  }
  const move = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (drag) setDrag({ a: drag.a, b: point(e) })
  }
  const up = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!drag) return
    const box = boxFromPoints(drag.a, point(e))
    setDrag(null)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // Already released.
    }
    if (!isDeliberate(box) || tool === 'off') return
    const anchor = { ...regionAnchor(tool, box, slide, labelsIn?.(box)), ...(page ? { page } : {}) }
    if (ctx.surface === 'pane') {
      ctx.setDraft({ anchor, description: anchorDescription(anchor), text: '', via: 'pointer' })
      ctx.announce('Area marked. Keep it or discard it.')
      return
    }
    ctx.setSelection({ anchor, description: anchorDescription(anchor) })
    ctx.announce('Area marked. Choose Add note to write it.')
  }
  const dragBox = drag ? boxFromPoints(drag.a, drag.b) : null

  return (
    <div
      ref={root}
      className="output-region-layer"
      data-testid="output-region-layer"
      data-tool={tool}
      data-regions={regions.length}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => setDrag(null)}
    >
      <svg className="output-region-svg" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {regions.map(({ note, a }) => (
          <Shape key={note.id} shape={a.shape} box={a} className={`output-region-shape${ctx.shownNote === note.id ? ' shown' : ''}`} />
        ))}
        {sel && <Shape shape={sel.shape} box={sel} className="output-region-shape pending" />}
        {kd && <Shape shape={kd.shape} box={kd.box} className="output-region-shape draft" />}
        {dragBox && tool !== 'off' && <Shape shape={tool} box={dragBox} className="output-region-shape draft" />}
      </svg>
      {regions.map(({ note, a }) => (
        <span
          key={note.id}
          className="output-region-pin"
          data-testid="output-region-pin"
          data-note={note.id}
          data-status={note.status}
          data-shown={ctx.shownNote === note.id ? 'true' : undefined}
          style={{ left: `${a.x * 100}%`, top: `${a.y * 100}%` }}
          onClick={() => ctx.showNote(note.id)}
          aria-hidden="true"
        >
          {pins.get(note.id)}
        </span>
      ))}
    </div>
  )
}

function useDraftState(): Draft | null {
  return useSyncExternalStore(subscribe, getDraft, getDraft)
}

/**
 * The region tool's keyboard path for a focused viewport: Enter places a default box in `visible` (fractions), arrows
 * move it, Shift+arrows resize, Enter confirms, Esc cancels. Returns true when it handled the key (the host then does
 * nothing more with it).
 */
export function useRegionKeys(opts: { slide?: number; page?: number; labelsIn?: (box: SlideBox) => string[] }): (e: KeyboardEvent, visible: SlideBox) => boolean {
  const ctx = useOutputDetail()
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  const optsRef = useRef(opts)
  optsRef.current = opts
  return useCallback((e: KeyboardEvent, visible: SlideBox): boolean => {
    const c = ctxRef.current
    if (!c || c.mode === 'compare') return false
    const t = c.regionTool
    const erasing = t === 'erase'
    const inkTool = t === 'pen' || t === 'highlighter'
    // Draw, Highlight and Erase exist in the pane only.
    if (!isPlaceTool(t) && !erasing) return false
    if ((inkTool || erasing) && c.surface !== 'pane') return false
    if (e.target !== e.currentTarget) return false
    const { page, slide } = optsRef.current
    const key = page ? -page : slide ?? 0
    const pageFields = page ? { page } : {}
    const own = draft && draft.slide === key ? draft : null
    const stop = (): true => {
      e.preventDefault()
      e.stopPropagation()
      return true
    }
    if (e.key === 'Escape') {
      if (!own && c.surface === 'pane') return false
      if (own) {
        setDraft(null)
        c.announce('Area cancelled.')
      } else {
        c.setRegionTool('off')
        if (c.selection?.anchor.type === 'region') c.setSelection(null)
        c.announce(c.surface === 'pane' ? 'Select on.' : 'Area tool off.')
      }
      return stop()
    }
    // Erase has no placement: its keyboard route is the Marks list.
    if (erasing || !isPlaceTool(t)) return false
    if (e.key === 'Enter') {
      if (own) {
        const labelsIn = optsRef.current.labelsIn
        if (c.surface === 'pane') {
          let anchor: OutputNoteAnchor
          if (own.shape === 'pen' || own.shape === 'highlighter') {
            const el = e.currentTarget as HTMLElement
            const heightPx = visible.h > 0 ? (own.box.h / visible.h) * el.clientHeight : 0
            const strokes = inkFromBox(own.box, own.shape, heightPx)
            const labels = cleanLabels(labelsIn?.(own.box) ?? [])
            anchor = { type: 'ink', ...(slide ? { slide } : {}), ...pageFields, tool: own.shape, strokes, ...(labels.length ? { labels } : {}) }
          } else {
            anchor = { ...regionAnchor(own.shape, own.box, slide, labelsIn?.(own.box)), ...pageFields }
          }
          setDraft(null)
          c.setDraft({ anchor, description: anchorDescription(anchor), text: '', via: 'keyboard' })
          c.announce('Area marked. Keep it or discard it.')
        } else if (isRegionShape(own.shape)) {
          const anchor = { ...regionAnchor(own.shape, own.box, slide, labelsIn?.(own.box)), ...pageFields }
          setDraft(null)
          c.setSelection({ anchor, description: anchorDescription(anchor) })
          window.setTimeout(() => window.dispatchEvent(new CustomEvent(NOTE_COMPOSE_EVENT)), 0)
        }
      } else if (c.surface === 'pane' && c.draft) {
        c.announce(BUSY_TEXT)
      } else if (c.surface !== 'pane' && c.selection?.anchor.type === 'region') {
        window.dispatchEvent(new CustomEvent(NOTE_COMPOSE_EVENT))
      } else {
        setDraft({ slide: key, shape: t, box: defaultBox(visible) })
        c.announce('Area placed. Arrow keys move it, Shift with arrows resizes it, Enter confirms, Escape cancels.')
      }
      return stop()
    }
    if (own && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const el = e.currentTarget as HTMLElement
      const { dx, dy } = stepFractions(visible, el.clientWidth, el.clientHeight)
      const sx = e.key === 'ArrowLeft' ? -dx : e.key === 'ArrowRight' ? dx : 0
      const sy = e.key === 'ArrowUp' ? -dy : e.key === 'ArrowDown' ? dy : 0
      setDraft({ ...own, box: e.shiftKey ? resizeBox(own.box, sx, sy) : moveBox(own.box, sx, sy) })
      return stop()
    }
    return false
  }, [])
}
