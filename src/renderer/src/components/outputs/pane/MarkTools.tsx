// The output pane's mark-up tool strip (docs/design/outputs-viewer.md 4.1, 4.2, 6.2): six icon buttons in one toolbar, one
// Tab stop with arrows / Home / End (useRovingFocus), exactly one pressed. A tool that does not work on the kind stays
// focusable (aria-disabled), says why through data-disabled-reason, its tooltip and a described-by sentence, and speaks
// the reason when pressed. Rendered by OutputPane inside the detail's context (useOutputDetail) in place of Add note.
//
// Raw `icon-btn` buttons rather than IconButton: the shared wrapper has no aria-pressed, aria-describedby or data attribute.
import type { LucideIcon } from 'lucide-react'
import { Circle, Eraser, Highlighter, MousePointer2, Pen, Square } from 'lucide-react'
import type { ReactElement, RefObject } from 'react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Icon } from '../../ui/Icon'
import { useRovingFocus } from '../../connectors/useRovingFocus'
import { activeTool, loadingTools, toolAnnouncement, toolChangeNeedsGuard, toolState, toolsFor, type MarkToolId, type MarkToolSpec } from '../../../lib/outputMarks'
import { useOutputDetail } from '../outputDetailContext'
import '../../../styles/file-sheet-marks.css'

const ICONS: Record<MarkToolId, LucideIcon> = {
  select: MousePointer2,
  highlight: Highlighter,
  draw: Pen,
  erase: Eraser,
  box: Square,
  circle: Circle
}

const ERASE_HINT = 'Erasing is by pointer. To take a mark away with the keyboard, use Remove in the Marks list.'

type PreviewState = 'loading' | 'error' | 'ready'

/** What the pane's preview is doing, read from its own data-state (the context does not carry it). */
function usePreviewState(active: boolean, outputKey: string): PreviewState {
  const [state, setState] = useState<PreviewState>('ready')
  useEffect(() => {
    if (!active) return undefined
    const root = document.querySelector('[data-testid="output-pane"]')
    if (!root) return undefined
    let raf = 0
    const read = (): void => {
      const v = root.querySelector('[data-testid="output-preview"]')?.getAttribute('data-state')
      setState(v === 'loading' ? 'loading' : v === 'error' ? 'error' : 'ready')
    }
    read()
    const mo = new MutationObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(read)
    })
    mo.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] })
    return () => {
      cancelAnimationFrame(raf)
      mo.disconnect()
    }
  }, [active, outputKey])
  return state
}

export default function MarkTools(): ReactElement | null {
  const ctx = useOutputDetail()
  const uid = useId()
  const bar = useRef<HTMLDivElement>(null)
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  const roving = useRovingFocus(bar as RefObject<HTMLElement | null>, 'button[data-mark-tool]')
  // The reason a dimmed tool is off, drawn under the strip on hover and focus (M8): also spoken through its description.
  const [tip, setTip] = useState<{ text: string; left: number } | null>(null)
  const showTip = useCallback((btn: HTMLElement, text: string | null): void => {
    const strip = bar.current
    if (!strip || !text) {
      setTip(null)
      return
    }
    const pane = strip.closest<HTMLElement>('[data-testid="output-pane"]')
    const s = strip.getBoundingClientRect()
    const b = btn.getBoundingClientRect()
    const p = pane?.getBoundingClientRect() ?? { left: 0, right: window.innerWidth, width: window.innerWidth }
    const w = Math.min(260, p.width - 16)
    const left = Math.max(p.left + 8, Math.min(p.right - 8 - w, b.left + b.width / 2 - w / 2))
    setTip({ text, left: Math.round(left - s.left) })
  }, [])

  const kind = ctx?.output.kind
  const shown = !!ctx && ctx.mode === 'preview' && ctx.tab === 'preview' && ctx.output.missing !== true && kind !== undefined && toolsFor(kind) !== null
  const preview = usePreviewState(shown, `${ctx?.output.id ?? ''}@${ctx?.version ?? 0}`)

  const choose = useCallback(async (spec: MarkToolSpec): Promise<void> => {
    const c = ctxRef.current
    if (!c) return
    if (!spec.enabled) {
      if (spec.reason) c.announce(spec.reason)
      return
    }
    const next = toolState(spec.id, c.output.kind)
    if (next.regionTool === c.regionTool && next.markMode === c.markMode) return
    // A tool change that would drop the draft asks "Keep this mark?" first (5.5); Cancel leaves the tool as it was.
    if (toolChangeNeedsGuard(c.draft?.anchor ?? null, c.regionTool, next.regionTool) && !(await c.guard())) return
    const now = ctxRef.current ?? c
    now.setRegionTool(next.regionTool)
    now.setMarkMode(next.markMode)
    now.announce(toolAnnouncement(spec.id, c.output.kind))
  }, [])

  if (!ctx || !shown || kind === undefined || preview === 'error') return null
  const tools = (preview === 'loading' ? loadingTools(kind) : toolsFor(kind)) ?? []
  const pressed = activeTool(kind, ctx.regionTool, ctx.markMode)
  const reasons = [...new Set(tools.map((t) => t.reason).filter((r): r is string => r !== null))]
  const reasonId = (r: string): string => `${uid}-reason-${reasons.indexOf(r)}`
  const eraseHintId = `${uid}-erase-hint`

  return (
    <div
      ref={bar}
      className="mark-tools"
      role="group"
      aria-label="Mark-up tools"
      data-testid="mark-tools"
      data-kind={kind}
      data-loading={preview === 'loading' ? 'true' : undefined}
      onKeyDown={(e) => {
        // Escape first dismisses a shown reason (it must be dismissible without moving the pointer or focus).
        if (e.key === 'Escape' && tip) {
          e.preventDefault()
          e.stopPropagation()
          setTip(null)
          return
        }
        roving.onKeyDown(e)
      }}
      onFocus={roving.onFocus}
      onMouseLeave={() => setTip(null)}
      onBlur={() => setTip(null)}
    >
      {tools.filter((t) => t.enabled).map((t) => {
        const on = t.id === pressed
        const describedBy = t.reason ? reasonId(t.reason) : t.id === 'erase' ? eraseHintId : undefined
        return (
          <button
            key={t.id}
            type="button"
            className="icon-btn size-sm mark-tool"
            data-mark-tool={t.id}
            data-testid={`mark-tool-${t.id}`}
            aria-label={t.label}
            aria-pressed={on}
            aria-disabled={t.enabled ? undefined : 'true'}
            aria-describedby={describedBy}
            data-disabled-reason={t.reason ?? undefined}
            title={t.reason ? undefined : t.tooltip}
            onMouseEnter={(e) => showTip(e.currentTarget, t.reason)}
            onFocus={(e) => showTip(e.currentTarget, t.reason)}
            onClick={(e) => {
              if (t.reason) showTip(e.currentTarget, t.reason)
              void choose(t)
            }}
          >
            <Icon icon={ICONS[t.id]} size="sm" />
          </button>
        )
      })}
      {tip && (
        <span className="mark-tool-tip" data-testid="mark-tool-tip" aria-hidden="true" style={{ left: tip.left }}>
          {tip.text}
        </span>
      )}
      {reasons.length > 0 && (
        <span className="sr-only" data-testid="mark-tool-reason">
          {reasons.map((r) => (
            <span key={r} id={reasonId(r)}>
              {r}{' '}
            </span>
          ))}
        </span>
      )}
      {tools.some((t) => t.id === 'erase' && t.enabled) && (
        <span id={eraseHintId} className="sr-only" data-testid="mark-tool-erase-hint">
          {ERASE_HINT}
        </span>
      )}
    </div>
  )
}
