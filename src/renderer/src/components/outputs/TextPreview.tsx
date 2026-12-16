import type { ReactElement } from 'react'
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { OutputKind } from '@shared/types'
import { Markdown } from '../Markdown'
import { SegmentedControl } from '../ui/SegmentedControl'
import '../../styles/outputs-text.css'
import { columnLetter, looksNumeric, parseCsv, prettyJson } from '../../lib/outputPreview'
import {
  anchorDescription,
  findQuote,
  lineSpans,
  spanRange,
  itemsSentence,
  renderedBlocksRange,
  mapEndByNonWhitespace,
  mapRenderedToSource,
  mapStartByNonWhitespace,
  quoteOf,
  textAnchorRange,
  textRanges,
  type TextRange
} from '../../lib/outputNotes'
import { scrollWithin } from '../../lib/scrollWithin'
import { useOutputDetail } from './outputDetailContext'
import { MarkedText, findNoted, selectedOffsets, useScrollToShown, useTextSelection, useViewedNotes } from './NoteMarks'
import { inRange } from '../../lib/outputNotes'
import { CUT_TITLE_CHARS, useGridNotes } from './SheetView'
import { useBlockCursor } from './useBlockCursor'
import { buildJsonTree, csvCountLine, csvVisibleRows, jsonContainerIds, jsonDefaultOpen } from '../../lib/outputViewTools'
import { Button } from '../ui/Button'
import { SearchField } from '../ui/SearchField'
import JsonTree from './JsonTree'
import { BarToggle, CopyButton, FindTool, PreviewBar, ReadingTools, scaleStyle, useFileBarForm, useFilesBar, useTextScale } from './PreviewBar'

// Mermaid is large: its code loads only when a diagram is opened.
const MermaidView = lazy(() => import('./MermaidView'))

type MdView = 'rendered' | 'source'

/** The text anchor for a selection whose offsets are in the file text. */
function textSelection(raw: string, start: number, end: number): { anchor: { type: 'text'; start: number; end: number; quote: string }; description: string } {
  const anchor = { type: 'text' as const, start, end, quote: quoteOf(raw.slice(start, end)) }
  return { anchor, description: anchorDescription(anchor) }
}

/**
 * Plain text in a focusable region. `display` is what is drawn; `raw` is the file text the notes' offsets are in (they differ
 * only for pretty-printed JSON, where the two agree on every non-blank character).
 */
function Pre({ display, raw, title, testId, what }: { display: string; raw: string; title: string; testId: string; what: string }): ReactElement {
  const ref = useRef<HTMLPreElement>(null)
  const notes = useViewedNotes()
  const same = display === raw
  const lines = useMemo(() => lineSpans(display), [display])
  const cursor = useBlockCursor({ rootRef: ref, itemSelector: '[data-line]', resetKey: display, select: (lo, hi) => {
    const r = spanRange(lines, lo, hi)
    const start = r ? (same ? r.start : mapStartByNonWhitespace(display, raw, r.start)) : 0
    const end = r ? (same ? r.end : mapEndByNonWhitespace(display, raw, r.end)) : 0
    return { selection: end > start ? textSelection(raw, start, end) : null, sentence: itemsSentence('Line', 'Lines', lo, hi) }
  } })
  const ranges = useMemo<TextRange[]>(() => {
    const r = textRanges(notes, raw.length, textAnchorRange)
    if (same) return r
    return r
      .map((x) => ({ ...x, start: mapStartByNonWhitespace(raw, display, x.start), end: mapEndByNonWhitespace(raw, display, x.end) }))
      .filter((x) => x.end > x.start)
  }, [notes, raw, display, same])
  useTextSelection(ref, (root) => {
    const s = selectedOffsets(root)
    if (!s) return null
    const start = same ? s.start : mapStartByNonWhitespace(display, raw, s.start)
    const end = same ? s.end : mapEndByNonWhitespace(display, raw, s.end)
    return end > start ? textSelection(raw, start, end) : null
  })
  useScrollToShown(ref, findNoted, ranges)
  return (
    <pre ref={ref} className="output-scroll output-pre" data-digits={String(String(lines.length).length)} data-testid={testId} role="group" aria-label={`${title} ${what}`} tabIndex={0} onKeyDown={cursor.onKeyDown}>
      {lines.map((line, i) => <span data-line="" key={i}><MarkedText text={display.slice(line.start, line.end)} ranges={ranges.filter((r) => r.start < line.end && r.end > line.start).map((r) => ({ ...r, start: Math.max(0, r.start - line.start), end: Math.min(line.end - line.start, r.end - line.start) }))} />{i < lines.length - 1 ? '\n' : ''}</span>)}
    </pre>
  )
}

/**
 * `visible` (the Files page's Filter rows): rows not in it stay in the table as `hidden` rows, so every cell keeps its own
 * row number and a note keeps its anchor; the header row is always in it.
 */
function CsvTable({ rows, more, title, visible }: { rows: string[][]; more: boolean; title: string; visible?: ReadonlySet<number> }): ReactElement {
  const cols = rows.reduce((n, r) => Math.max(n, r.length), 0)
  const grid = useGridNotes('', rows.length, cols, (r, c) => rows[r]?.[c] ?? '', visible)
  const scroller = useRef<HTMLDivElement>(null)
  useScrollToShown(scroller, findNoted, grid.noted)
  const cell = (r: number, c: number): Record<string, unknown> => {
    const nc = grid.noted.get(`${r},${c}`)
    return {
      id: grid.cellId(r, c),
      title: (rows[r]?.[c] ?? '').length > CUT_TITLE_CHARS ? rows[r][c] : undefined,
      'aria-selected': grid.range ? inRange(grid.range, r, c) : false,
      'data-note-state': nc?.state,
      'data-notes': nc?.ids.join(' '),
      'aria-description': nc ? `Note: ${nc.text}` : undefined,
      onMouseDown: (e: React.MouseEvent) => {
        if (e.shiftKey) e.preventDefault()
      },
      onPointerDown: grid.dragHandlers(r, c).onPointerDown,
      onPointerEnter: grid.dragHandlers(r, c).onPointerEnter,
      onClick: (e: React.MouseEvent) => {
        if (grid.dragHandlers(r, c).consumeDragClick()) return
        if (window.getSelection()?.toString()) return
        grid.choose(r, c, e.shiftKey)
      }
    }
  }
  return (
    <>
      <div ref={scroller} className="output-scroll output-sheet-region" role="group" aria-label={`${title} table`} tabIndex={0} onKeyDown={grid.onKeyDown} aria-activedescendant={grid.cur ? grid.cellId(grid.cur.r, grid.cur.c) : undefined}>
        <table className="output-sheet-table output-csv-table" data-testid="output-csv-table" role="grid" aria-readonly="true" aria-multiselectable="true">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr>
              <td className="output-sheet-corner" aria-hidden="true" />
              {Array.from({ length: cols }, (_, c) => (
                // The band shows the letters; its name carries the file's own column name (row 1) for screen readers.
                <th key={c} scope="col" aria-label={rows[0]?.[c]?.trim() ? `${columnLetter(c)}, ${rows[0][c].trim()}` : columnLetter(c)} data-active-col={grid.range && c >= grid.range.c1 && c <= grid.range.c2 ? '' : undefined}>
                  {columnLetter(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} data-row-head={i === 0 ? '' : undefined} hidden={visible ? !visible.has(i) : undefined}>
                <th scope="row">{i + 1}</th>
                {Array.from({ length: cols }, (_, c) => (
                  <td key={c} data-num={looksNumeric(r[c] ?? '') ? '' : undefined} data-active={grid.cur && grid.cur.r === i && grid.cur.c === c ? '' : undefined} {...cell(i, c)}>
                    {r[c] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more && (
        <p className="output-preview-note" data-testid="output-sheet-more-rows">
          More rows not shown.
        </p>
      )}
    </>
  )
}

/** Marks for the rendered Markdown without touching its tree: the CSS Highlight API over the notes' quotes. */
function useRenderedMarks(rootRef: React.RefObject<HTMLElement | null>, text: string): void {
  const notes = useViewedNotes()
  const shown = useOutputDetail()?.shownNote ?? null
  const byId = useRef(new Map<string, Range>())
  const scrolled = useRef<string | null>(null)
  useEffect(() => {
    byId.current = new Map()
    const root = rootRef.current
    const api = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
    const Hl = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
    if (!root || !api || !Hl) return undefined
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const nodes: { t: Text; start: number }[] = []
    let all = ''
    for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
      nodes.push({ t, start: all.length })
      all += t.data
    }
    const point = (pos: number, end: boolean): [Text, number] | null => {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i]
        if (pos > n.start || (pos === n.start && !end)) return [n.t, Math.min(n.t.data.length, pos - n.start)]
        if (pos === n.start && end && i === 0) return [n.t, 0]
      }
      return null
    }
    const open: Range[] = []
    const done: Range[] = []
    for (const n of notes) {
      const a = n.anchor
      if (a.type !== 'text') continue
      const quote = text
        .slice(a.start, a.end)
        .replace(/[*_`#>[\]()]/g, '')
      const hit = findQuote(all, quote)
      if (!hit) continue
      const s = point(hit.start, false)
      const e = point(hit.end, true)
      if (!s || !e) continue
      const r = document.createRange()
      try {
        r.setStart(s[0], s[1])
        r.setEnd(e[0], e[1])
      } catch {
        continue
      }
      byId.current.set(n.id, r)
      ;(n.status === 'resolved' ? done : open).push(r)
    }
    if (!shown) scrolled.current = null
    else if (scrolled.current !== shown) {
      const target = byId.current.get(shown)
      if (target) {
        scrolled.current = shown
        scrollWithin(target.startContainer.parentElement, 'center')
      }
    }
    if (open.length) api.set('output-note-open', new Hl(...open))
    if (done.length) api.set('output-note-resolved', new Hl(...done))
    return () => {
      api.delete('output-note-open')
      api.delete('output-note-resolved')
    }
  }, [notes, text, rootRef, shown])
}

function RenderedMarkdown({ text, title }: { text: string; title: string }): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  const selector = ':scope > .md > *'
  const cursor = useBlockCursor({ rootRef: ref, itemSelector: selector, resetKey: text, select: (lo, hi) => {
    const texts = Array.from(ref.current?.querySelectorAll<HTMLElement>(selector) ?? [], (el) => el.textContent ?? '')
    const r = renderedBlocksRange(text, texts, lo, hi)
    return { selection: r ? textSelection(text, r.start, r.end) : null, sentence: itemsSentence('Block', 'Blocks', lo, hi) }
  } })
  useRenderedMarks(ref, text)
  useTextSelection(ref, () => {
    const sel = window.getSelection()?.toString() ?? ''
    const r = mapRenderedToSource(text, sel)
    return r && r.end > r.start ? textSelection(text, r.start, r.end) : null
  })
  return (
    <div ref={ref} className="output-scroll output-md" data-testid="output-md-rendered" role="group" aria-label={`${title} text`} tabIndex={0} onKeyDown={cursor.onKeyDown}>
      <Markdown text={text} />
    </div>
  )
}

const MD_VIEWS: { value: MdView; label: string }[] = [
  // "Read" is the board's word (OPEN-QUESTIONS 34); the value stays 'rendered'.
  { value: 'rendered', label: 'Read' },
  { value: 'source', label: 'Source' }
]

/** Markdown, CSV, JSON, plain text and Mermaid source, by the output's kind. */
export default function TextPreview({ kind, text, truncated, title }: { kind: OutputKind; text: string; truncated?: boolean; title: string }): ReactElement {
  const [mdView, setMdView] = useState<MdView>('rendered')
  const csv = useMemo(() => (kind === 'csv' ? parseCsv(text) : null), [kind, text])
  const json = useMemo(() => (kind === 'json' ? prettyJson(text) : null), [kind, text])
  const files = useFilesBar()

  if (kind === 'mermaid') {
    return (
      <Suspense
        fallback={
          <p className="output-preview-note" role="status">
            Loading preview…
          </p>
        }
      >
        <MermaidView text={text} title={title} truncated={truncated} />
      </Suspense>
    )
  }

  if (files) {
    return <FilesText kind={kind} text={text} truncated={truncated} title={title} csv={csv} json={json} mdView={mdView} setMdView={setMdView} />
  }

  let body: ReactElement
  if (kind === 'markdown') {
    body = (
      <>
        <div className="output-toolbar" data-testid="output-md-view">
          <SegmentedControl<MdView> label="View" value={mdView} onChange={setMdView} options={MD_VIEWS} />
        </div>
        {mdView === 'rendered' ? <RenderedMarkdown text={text} title={title} /> : <Pre display={text} raw={text} title={title} testId="output-source" what="source" />}
      </>
    )
  } else if (kind === 'csv' && csv) {
    body = <CsvTable rows={csv.rows} more={csv.more} title={title} />
  } else if (kind === 'json' && json !== null) {
    body = <Pre display={json} raw={text} title={title} testId="output-text" what="text" />
  } else {
    body = <Pre display={text} raw={text} title={title} testId="output-text" what="text" />
  }

  return (
    <div className="output-text" data-testid="output-text-view" data-kind={kind}>
      {body}
      {truncated && (
        <p className="output-preview-note" data-testid="output-text-truncated">
          The preview stops here. Open the file to read the rest.
        </p>
      )}
    </div>
  )
}

type CsvView = 'table' | 'raw'
type JsonView = 'tree' | 'raw'
const CSV_VIEWS: { value: CsvView; label: string }[] = [
  { value: 'table', label: 'Table' },
  { value: 'raw', label: 'Raw' }
]
const JSON_VIEWS: { value: JsonView; label: string }[] = [
  { value: 'tree', label: 'Tree' },
  { value: 'raw', label: 'Raw' }
]

/**
 * The Files page's text kinds (pages/Files.md section 3): a bar per type over one stage. Markdown and plain text: Read /
 * Source (Markdown only), Outline, A− / A+, Find, Copy. CSV: Table / Raw, Filter rows, the counts, Wrap, Copy. JSON: Tree /
 * Raw, Expand all / Collapse all, Wrap, Copy. The file's text stays text: React text nodes, the existing Markdown renderer
 * and the existing grid, never HTML.
 */
function FilesText({
  kind,
  text,
  truncated,
  title,
  csv,
  json,
  mdView,
  setMdView
}: {
  kind: OutputKind
  text: string
  truncated?: boolean
  title: string
  csv: { rows: string[][]; more: boolean } | null
  json: string | null
  mdView: MdView
  setMdView: (v: MdView) => void
}): ReactElement {
  const stage = useRef<HTMLDivElement>(null)
  const compact = useFileBarForm() === 'compact'
  const countId = useId()
  const scale = useTextScale()
  const [csvView, setCsvView] = useState<CsvView>('table')
  const [filter, setFilter] = useState('')
  const [wrap, setWrap] = useState(false)
  const tree = useMemo(() => (kind === 'json' ? buildJsonTree(text, truncated === true) : null), [kind, text, truncated])
  const [jsonView, setJsonView] = useState<JsonView>(() => (tree?.ok ? 'tree' : 'raw'))
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => (tree?.ok ? jsonDefaultOpen(tree.root) : new Set()))
  // A new text (a new version arrived) starts the tree over; a file that no longer parses falls back to Raw.
  const firstTree = useRef(tree)
  useEffect(() => {
    if (firstTree.current === tree) return
    firstTree.current = tree
    setOpenIds(tree?.ok ? jsonDefaultOpen(tree.root) : new Set())
    if (!tree?.ok) setJsonView('raw')
  }, [tree])
  const visibleRows = useMemo(() => (csv ? new Set(csvVisibleRows(csv.rows, filter)) : null), [csv, filter])
  const copy = (): string => text
  const truncatedNote = truncated ? (
    <p className="output-preview-note" data-testid="output-text-truncated">
      The preview stops here. Open the file to read the rest.
    </p>
  ) : null

  let bar: ReactElement
  let body: ReactElement
  if (kind === 'csv' && csv) {
    const shown = visibleRows?.size ?? csv.rows.length
    bar = compact ? (
      <PreviewBar label="Table controls" testId="output-pv-bar" extras={<><span data-testid="output-csv-view"><SegmentedControl<CsvView> label="Show" value={csvView} onChange={setCsvView} options={CSV_VIEWS} size="sm" /></span><FindTool stageRef={stage} resetKey={`${csvView}:${text}`} /></>}>
        <span id={countId} className="output-pv-count" data-testid="output-csv-count">{csvCountLine(csv.rows, csv.rows.length, csv.more)}</span>
      </PreviewBar>
    ) : (
      <PreviewBar label="Table controls" testId="output-pv-bar" end={<><BarToggle label="Wrap" pressed={wrap} onChange={setWrap} testId="output-wrap" /><CopyButton text={copy} partial={truncated === true || csv.more} /></>}>
        <span data-testid="output-csv-view">
          <SegmentedControl<CsvView> label="Show" value={csvView} onChange={setCsvView} options={CSV_VIEWS} size="sm" />
        </span>
        {csvView === 'table' && (
          <SearchField
            value={filter}
            onChange={setFilter}
            label="Filter rows"
            placeholder="Filter rows"
            testId="output-csv-filter"
            describedBy={countId}
            onKeyDown={(e) => {
              // Escape empties the filter first and stays in the field; an empty field lets Escape go back to the list.
              if (e.key === 'Escape' && filter) {
                e.preventDefault()
                e.stopPropagation()
                setFilter('')
              }
            }}
          />
        )}
        <span id={countId} className="output-pv-count" data-testid="output-csv-count">
          {csvCountLine(csv.rows, csvView === 'table' ? shown : csv.rows.length, csv.more)}
        </span>
      </PreviewBar>
    )
    body =
      csvView === 'table' ? (
        <CsvTable rows={csv.rows} more={csv.more} title={title} visible={filter.trim() ? (visibleRows ?? undefined) : undefined} />
      ) : (
        <Pre display={text} raw={text} title={title} testId="output-text" what="text" />
      )
  } else if (kind === 'json') {
    const ids = tree?.ok ? jsonContainerIds(tree.root) : []
    bar = compact ? (
      <PreviewBar label="JSON controls" testId="output-pv-bar" extras={<>{tree?.ok && jsonView === 'tree' && <Button variant="ghost" size="sm" testId="output-json-expand" onClick={() => setOpenIds(new Set(ids))}>Expand all</Button>}<BarToggle label="Wrap" pressed={wrap} onChange={setWrap} testId="output-wrap" /></>} end={<CopyButton text={copy} partial={truncated === true} />}>
        {tree?.ok && <span data-testid="output-json-view"><SegmentedControl<JsonView> label="Show" value={jsonView} onChange={setJsonView} options={JSON_VIEWS} size="sm" /></span>}
        {tree && !tree.ok && <span className="output-pv-count" data-testid="output-json-note">{tree.reason}</span>}
      </PreviewBar>
    ) : (
      <PreviewBar label="JSON controls" testId="output-pv-bar" end={<><BarToggle label="Wrap" pressed={wrap} onChange={setWrap} testId="output-wrap" /><CopyButton text={copy} partial={truncated === true} /></>}>
        {tree?.ok && (
          <span data-testid="output-json-view">
            <SegmentedControl<JsonView> label="Show" value={jsonView} onChange={setJsonView} options={JSON_VIEWS} size="sm" />
          </span>
        )}
        {tree?.ok && jsonView === 'tree' && (
          <>
            <Button variant="ghost" size="sm" testId="output-json-expand" onClick={() => setOpenIds(new Set(ids))}>
              Expand all
            </Button>
            <Button variant="ghost" size="sm" testId="output-json-collapse" onClick={() => setOpenIds(new Set())}>
              Collapse all
            </Button>
          </>
        )}
        {tree && !tree.ok && (
          <span className="output-pv-count" data-testid="output-json-note">
            {tree.reason}
          </span>
        )}
      </PreviewBar>
    )
    body =
      tree?.ok && jsonView === 'tree' ? (
        <JsonTree root={tree.root} open={openIds} onOpenChange={setOpenIds} title={title} />
      ) : (
        <Pre display={json ?? text} raw={text} title={title} testId="output-text" what="text" />
      )
  } else {
    // Markdown and plain text (and any other text kind): the reading tools.
    bar = compact ? (
      <PreviewBar label="Document controls" testId="output-pv-bar" extras={<>{kind === 'markdown' && mdView === 'rendered' && <ReadingTools stageRef={stage} />}<FindTool stageRef={stage} resetKey={`${mdView}:${text}`} />{kind !== 'markdown' && <BarToggle label="Wrap" pressed={wrap} onChange={setWrap} testId="output-wrap" />}</>} end={kind !== 'markdown' ? <CopyButton text={copy} partial={truncated === true} /> : undefined}>
        {kind === 'markdown' ? <span data-testid="output-md-view"><SegmentedControl<MdView> label="View" value={mdView} onChange={setMdView} options={MD_VIEWS} size="sm" /></span> : <span className="output-pv-count">{lineSpans(text).length} lines</span>}
      </PreviewBar>
    ) : (
      <PreviewBar
        label="Document controls"
        testId="output-pv-bar"
        end={
          <>
            <FindTool stageRef={stage} resetKey={`${mdView}:${text}`} />
            <CopyButton text={copy} partial={truncated === true} />
          </>
        }
      >
        {kind === 'markdown' && (
          <span data-testid="output-md-view">
            <SegmentedControl<MdView> label="View" value={mdView} onChange={setMdView} options={MD_VIEWS} size="sm" />
          </span>
        )}
        <ReadingTools stageRef={stage} outline={kind === 'markdown' && mdView === 'rendered'} />
      </PreviewBar>
    )
    body = kind === 'markdown' && mdView === 'rendered' ? <RenderedMarkdown text={text} title={title} /> : <Pre display={text} raw={text} title={title} testId={kind === 'markdown' ? 'output-source' : 'output-text'} what={kind === 'markdown' ? 'source' : 'text'} />
  }

  return (
    <div className="output-text" data-testid="output-text-view" data-kind={kind}>
      {bar}
      <div ref={stage} className="output-pv-stage" data-wrap={wrap ? 'on' : 'off'} style={scaleStyle(scale)}>
        {body}
      </div>
      {truncatedNote}
    </div>
  )
}
