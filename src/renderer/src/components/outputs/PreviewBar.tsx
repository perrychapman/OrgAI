// The Files page's per-type preview bar (docs/design/app-design-system/pages/Files.md section 3 "Toolbar and stage per type"):
// one row over the stage, a role=toolbar with one Tab stop (arrow keys move, as the diagram bar), view switch first, then
// tools, copy and export pushed to the end. Shown only in the Files page's viewer (OutputDetail surface 'detail'); the run's
// output pane and the Larger view keep their own controls. Everything here is renderer only: no IPC, no spend.
import type { ReactElement, ReactNode, RefObject } from 'react'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronDown, ChevronUp, Copy, X } from 'lucide-react'
import { COPY_FAILED, SOURCE_COPIED } from '../../lib/diagramExport'
import { FIND_MAX, findCountText, findMatches, outlineFrom, readTextScale, stepMatch, stepTextScale, TEXT_SCALE_KEY, TEXT_SCALES, textScaleText, type OutlineItem } from '../../lib/outputViewTools'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { Popover } from '../ui/Popover'
import { SearchField } from '../ui/SearchField'
import { useRoving } from './diagram/DiagramToolbar'
import { useOutputDetail } from './outputDetailContext'
import { useOutputView } from './previewStatus'

/** True inside the Files page's viewer (not the run's output pane, not the Larger view): the per-type bars show there. */
export function useFilesBar(): boolean {
  const ctx = useOutputDetail()
  const view = useOutputView()
  return ctx?.surface === 'detail' && view.context === 'detail'
}

/** The bar: `role=toolbar` named by `label`, one Tab stop. `end` sits at the right (copy, export, Present). */
export function PreviewBar({ label, children, end, testId }: { label: string; children?: ReactNode; end?: ReactNode; testId?: string }): ReactElement {
  const rov = useRoving()
  return (
    <div ref={rov.ref} className="output-pv-bar" role="toolbar" aria-label={label} data-testid={testId} onKeyDown={rov.onKeyDown} onFocus={rov.onFocus}>
      {children}
      {end && <span className="output-pv-end">{end}</span>}
    </div>
  )
}

/** A two-state bar button (Wrap, Speaker notes): pressed state by aria-pressed, never by weight. */
export function BarToggle({ label, pressed, onChange, testId, expanded, controls }: { label: string; pressed: boolean; onChange: (next: boolean) => void; testId?: string; expanded?: boolean; controls?: string }): ReactElement {
  return (
    <button
      type="button"
      className="btn ghost sm output-pv-toggle"
      aria-pressed={expanded === undefined ? pressed : undefined}
      aria-expanded={expanded}
      aria-controls={controls}
      data-on={pressed ? 'true' : undefined}
      data-testid={testId}
      onClick={() => onChange(!pressed)}
    >
      {label}
    </button>
  )
}

/** Copy `text()` to the clipboard and say so through the detail's live region. Never runs the text. */
export function CopyButton({ text, testId = 'output-pv-copy' }: { text: () => string | null; testId?: string }): ReactElement {
  const ctx = useOutputDetail()
  const copy = (): void => {
    const t = text()
    if (t === null) return
    navigator.clipboard.writeText(t).then(
      () => ctx?.announce(SOURCE_COPIED),
      () => ctx?.announce(COPY_FAILED)
    )
  }
  return (
    <Button variant="ghost" size="sm" icon={Copy} testId={testId} onClick={copy}>
      Copy
    </Button>
  )
}

// ---------- Text size: one per-user view preference (not per file), kept in localStorage ----------

const scaleListeners = new Set<() => void>()
let scaleNow: number | null = null
function readScale(): number {
  if (scaleNow === null) {
    try {
      scaleNow = readTextScale(localStorage.getItem(TEXT_SCALE_KEY))
    } catch {
      scaleNow = 1
    }
  }
  return scaleNow
}
function writeScale(next: number): void {
  scaleNow = next
  try {
    localStorage.setItem(TEXT_SCALE_KEY, String(next))
  } catch {
    /* storage unavailable: the size lasts for this window */
  }
  for (const l of scaleListeners) l()
}
export function useTextScale(): number {
  return useSyncExternalStore(
    (l) => {
      scaleListeners.add(l)
      return () => scaleListeners.delete(l)
    },
    readScale
  )
}

/** A− and A+: the reading stage's text size, said once per change ("Text size 108%"). */
function TextSizeButtons(): ReactElement {
  const scale = useTextScale()
  const ctx = useOutputDetail()
  const step = (dir: -1 | 1): void => {
    const next = stepTextScale(scale, dir)
    if (next === scale) return
    writeScale(next)
    ctx?.announce(textScaleText(next))
  }
  const min = scale === TEXT_SCALES[0]
  const max = scale === TEXT_SCALES[TEXT_SCALES.length - 1]
  return (
    <>
      <Button variant="secondary" size="sm" ariaLabel="Smaller text" title="Smaller text" testId="output-text-smaller" inert={min} onClick={() => step(-1)}>
        A−
      </Button>
      <Button variant="secondary" size="sm" ariaLabel="Larger text" title="Larger text" testId="output-text-larger" inert={max} onClick={() => step(1)}>
        A+
      </Button>
    </>
  )
}

// ---------- Outline ----------

function headingsOf(root: HTMLElement | null): HTMLElement[] {
  return root ? Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')) : []
}

/** The Outline menu: the stage's headings (read when it opens); choosing one scrolls it to the top and focuses the stage. */
function Outline({ stageRef }: { stageRef: RefObject<HTMLElement | null> }): ReactElement {
  const [items, setItems] = useState<OutlineItem[]>([])
  const read = (open: boolean): void => {
    if (!open) return
    setItems(outlineFrom(headingsOf(stageRef.current).map((h) => ({ level: Number(h.tagName.slice(1)), text: h.textContent ?? '' }))))
  }
  const go = (index: number, close: () => void): void => {
    close()
    const h = headingsOf(stageRef.current)[index]
    if (!h) return
    h.scrollIntoView({ block: 'start', inline: 'nearest' })
    // The reading region is the focus stop (the heading itself is not focusable); it names the file.
    const region = h.closest<HTMLElement>('[tabindex="0"]') ?? stageRef.current
    requestAnimationFrame(() => region?.focus({ preventScroll: true }))
  }
  return (
    <Popover trigger="Outline" triggerClassName="btn ghost sm" label="Outline" role="menu" placement="bottom-start" triggerTestId="output-outline" testId="output-outline-menu" onOpenChange={read}>
      {({ close }) => (
        <div className="output-menu output-outline" role="presentation" onKeyDown={onOutlineKey}>
          {items.length === 0 ? (
            <p className="output-menu-hint">This file has no headings.</p>
          ) : (
            items.map((it) => (
              <button key={it.index} type="button" role="menuitem" className="output-menuitem" data-level={it.level} data-testid="output-outline-item" onClick={() => go(it.index, close)}>
                {it.text}
              </button>
            ))
          )}
        </div>
      )}
    </Popover>
  )
}

function onOutlineKey(e: React.KeyboardEvent<HTMLDivElement>): void {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitem]'))
  if (items.length === 0) return
  e.preventDefault()
  const at = items.indexOf(document.activeElement as HTMLButtonElement)
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length
  items[next]?.focus()
}

// ---------- Find ----------

type HighlightApi = { set(name: string, h: unknown): void; delete(name: string): void }
type HighlightCtor = new (...r: Range[]) => unknown
const FIND_ALL = 'output-find'
const FIND_NOW = 'output-find-current'

/** Text nodes under `root` with their start offsets in the joined text. */
function textNodes(root: HTMLElement): { nodes: { t: Text; start: number }[]; all: string } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: { t: Text; start: number }[] = []
  let all = ''
  for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
    nodes.push({ t, start: all.length })
    all += t.data
  }
  return { nodes, all }
}

function rangeAt(nodes: { t: Text; start: number }[], start: number, end: number): Range | null {
  const point = (pos: number, isEnd: boolean): [Text, number] | null => {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i]
      if (pos > n.start || (pos === n.start && !isEnd)) return [n.t, Math.min(n.t.data.length, pos - n.start)]
    }
    return null
  }
  const s = point(start, false)
  const e = point(end, true)
  if (!s || !e) return null
  const r = document.createRange()
  try {
    r.setStart(s[0], s[1])
    r.setEnd(e[0], e[1])
  } catch {
    return null
  }
  return r
}

/**
 * Find in the stage text: a plain-text, case-insensitive search (no pattern syntax) marked with the CSS Highlight API, so
 * the document's own tree is never changed. Enter and Shift+Enter step, Escape closes and returns to the Find button.
 */
function Find({ stageRef, resetKey }: { stageRef: RefObject<HTMLElement | null>; resetKey: unknown }): ReactElement {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const [total, setTotal] = useState(0)
  const ranges = useRef<Range[]>([])
  const button = useRef<HTMLSpanElement>(null)
  const api = (CSS as unknown as { highlights?: HighlightApi }).highlights
  const Hl = (window as unknown as { Highlight?: HighlightCtor }).Highlight

  const clear = useCallback((): void => {
    api?.delete(FIND_ALL)
    api?.delete(FIND_NOW)
  }, [api])

  // Recompute the matches when the text, the query or the shown file changes.
  useEffect(() => {
    const root = stageRef.current
    ranges.current = []
    if (!open || !root || !query.trim()) {
      setTotal(0)
      clear()
      return undefined
    }
    const { nodes, all } = textNodes(root)
    const found = findMatches(all, query, FIND_MAX)
    ranges.current = found.map((m) => rangeAt(nodes, m.start, m.end)).filter((r): r is Range => r !== null)
    setTotal(ranges.current.length)
    setAt(0)
    if (api && Hl && ranges.current.length) api.set(FIND_ALL, new Hl(...ranges.current))
    else clear()
    return clear
  }, [open, query, resetKey, stageRef, api, Hl, clear])

  // Mark and scroll to the current match.
  useEffect(() => {
    const r = ranges.current[at]
    if (!open || !r) {
      api?.delete(FIND_NOW)
      return
    }
    if (api && Hl) api.set(FIND_NOW, new Hl(r))
    r.startContainer.parentElement?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [at, total, open, api, Hl])

  const close = (): void => {
    setOpen(false)
    setQuery('')
    clear()
    requestAnimationFrame(() => button.current?.querySelector('button')?.focus({ preventScroll: true }))
  }
  if (!open) {
    return (
      <span ref={button} className="output-pv-find-btn">
        <Button variant="ghost" size="sm" testId="output-find-open" onClick={() => setOpen(true)}>
          Find
        </Button>
      </span>
    )
  }
  const count = findCountText(at, total, query)
  return (
    <span className="output-pv-find" data-testid="output-find" role="search" aria-label="Find in this file">
      <SearchField
        value={query}
        onChange={setQuery}
        label="Find in this file"
        placeholder="Find"
        testId="output-find-input"
        autoFocus
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            setAt((n) => stepMatch(n, total, e.shiftKey ? -1 : 1))
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            close()
          }
        }}
      />
      <span className="output-pv-count" role="status" data-testid="output-find-count">
        {count}
      </span>
      <IconButton icon={ChevronUp} size="sm" label="Previous match" testId="output-find-prev" disabled={total === 0} onClick={() => setAt((n) => stepMatch(n, total, -1))} />
      <IconButton icon={ChevronDown} size="sm" label="Next match" testId="output-find-next" disabled={total === 0} onClick={() => setAt((n) => stepMatch(n, total, 1))} />
      <IconButton icon={X} size="sm" label="Close Find" testId="output-find-close" onClick={close} />
    </span>
  )
}

/** Outline (for a rendered document) and A− / A+: the reading tools of Markdown, Word and text. Find sits at the bar's end. */
export function ReadingTools({ stageRef, outline = true }: { stageRef: RefObject<HTMLElement | null>; outline?: boolean }): ReactElement {
  return (
    <>
      {outline && <Outline stageRef={stageRef} />}
      <TextSizeButtons />
    </>
  )
}

export { Find as FindTool }

/** The stage's text size as an inline custom property (a number this code chose, never file text). */
export function scaleStyle(scale: number): React.CSSProperties {
  return { ['--read-scale' as string]: String(scale) }
}
