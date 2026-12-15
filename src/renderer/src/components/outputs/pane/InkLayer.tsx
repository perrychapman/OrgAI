// Ink over a drawing (docs/design/outputs-viewer.md 4.4): kept pen and highlighter notes of the shown version, the pane's
// draft and the stroke being drawn. Mounts beside RegionLayer inside the host's transformed content box, so it follows pan
// and zoom with the same fraction mapping. Everything drawn is built from validated numbers (lib/outputInk.ts inkPath); no
// string from a note reaches the DOM. Only the pane draws (ctx.surface === 'pane'); other surfaces show kept ink.
import type { ReactElement } from 'react'
import { useMemo, useRef } from 'react'
import type { OutputNote, SlideBox } from '@shared/types'
import { boundsOf, clampStroke, countPoints, inkPath } from '../../../lib/outputInk'
import type { InkStroke, InkTool } from '../../../lib/outputInk'
import { notesOfVersion, useOutputDetail } from '../outputDetailContext'
import { pinNumbers } from '../../../lib/outputNotes'
import { useInkTool } from './useInkTool'
import '../../../styles/outputs-notes.css'
import '../../../styles/output-ink.css'

export interface InkLayerProps {
  /** 1-based slide number on a deck, absent for image / svg / diagram. */
  slide?: number
  page?: number
  /** The drawing's natural size; ink is stored as fractions of it. */
  naturalW: number
  naturalH: number
  /** Texts of shapes whose bounds intersect a box (fractions); diagrams and slides supply it, images do not. */
  labelsIn?: (box: SlideBox) => string[]
}

interface Drawn {
  key: string
  tool: InkTool
  stroke: InkStroke
  draft: boolean
  /** Kept notes only. */
  note?: OutputNote
  pin?: number
}

export default function InkLayer({ slide, page, naturalW, naturalH, labelsIn }: InkLayerProps): ReactElement | null {
  const ctx = useOutputDetail()
  const root = useRef<HTMLDivElement>(null)
  const ink = useInkTool({ slide, page, labelsIn, root })
  const notes = useMemo(() => notesOfVersion(ctx?.notes ?? null, ctx?.version ?? 0), [ctx?.notes, ctx?.version])
  const pins = useMemo(() => pinNumbers(notes, ctx?.version ?? 0), [notes, ctx?.version])

  const kept = useMemo(() => {
    const out: Drawn[] = []
    for (const n of notes) {
      const a = n.anchor
      if (a.type !== 'ink' || a.slide !== slide || ('page' in a ? a.page : undefined) !== page) continue
      a.strokes.forEach((s, i) => {
        const stroke = clampStroke(s)
        if (stroke.length) out.push({ key: `${n.id}:${i}`, tool: a.tool, stroke, draft: false, note: n, pin: pins.get(n.id) })
      })
    }
    return out
  }, [notes, pins, slide, page])

  if (!ctx || ctx.mode === 'compare' || naturalW <= 0 || naturalH <= 0) return null

  const drawn: Drawn[] = [...kept]
  const draftTool = ink.draftTool ?? (ink.tool === 'pen' || ink.tool === 'highlighter' ? ink.tool : null)
  ink.draftStrokes.forEach((stroke, i) => {
    if (ink.draftTool) drawn.push({ key: `draft:${i}`, tool: ink.draftTool, stroke, draft: true })
  })
  if (ink.current && draftTool) drawn.push({ key: 'current', tool: draftTool, stroke: ink.current, draft: true })

  // The highlighter sits under the pen.
  const ordered = [...drawn.filter((d) => d.tool === 'highlighter'), ...drawn.filter((d) => d.tool === 'pen')]
  const draftOnly = drawn.filter((d) => d.draft)
  const shownId = ctx.shownNote

  // One pin per kept note, at the top left of its strokes.
  const pinned = new Map<string, { note: OutputNote; box: SlideBox }>()
  for (const d of kept) {
    if (!d.note || pinned.has(d.note.id)) continue
    const a = d.note.anchor
    const b = a.type === 'ink' ? boundsOf(a.strokes) : null
    if (b) pinned.set(d.note.id, { note: d.note, box: b })
  }

  return (
    <div
      ref={root}
      className="output-ink-layer"
      data-testid="ink-layer"
      data-tool={ink.active ? ink.tool : 'off'}
      data-strokes={draftOnly.length}
      data-points={countPoints(draftOnly.map((d) => d.stroke))}
      {...ink.handlers}
    >
      <svg className="output-ink-svg" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {ordered.map((d) => {
          const path = inkPath(d.stroke)
          if (!path) return null
          const shown = d.note !== undefined && d.note.id === shownId
          return (
            <g key={d.key}>
              {d.tool === 'pen' && <path className="output-ink-halo" d={path} vectorEffect="non-scaling-stroke" />}
              <path
                className={`output-ink-stroke${shown ? ' shown' : ''}`}
                data-testid="ink-stroke"
                data-tool={d.tool}
                data-draft={d.draft ? 'true' : undefined}
                data-status={d.note ? (d.note.status === 'resolved' ? 'resolved' : 'open') : undefined}
                d={path}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          )
        })}
      </svg>
      {[...pinned.values()].map(({ note, box }) => (
        <span
          key={note.id}
          className="output-region-pin output-ink-pin"
          data-testid="output-ink-pin"
          data-status={note.status === 'resolved' ? 'resolved' : 'open'}
          data-shown={shownId === note.id ? 'true' : undefined}
          style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%` }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => ctx.showNote(note.id)}
          aria-hidden="true"
        >
          {pins.get(note.id)}
        </span>
      ))}
    </div>
  )
}
