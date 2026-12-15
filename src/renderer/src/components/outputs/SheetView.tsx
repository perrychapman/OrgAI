import type { KeyboardEvent, PointerEvent as ReactPointerEvent, ReactElement } from 'react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { OutputNote, SheetPreview } from '@shared/types'
import { Tabs, tabDomId, panelDomId } from '../ui/Tabs'
import { columnLetter, formulaText, isNumericCell, sheetCellText } from '../../lib/outputPreview'
import { cellsAnchor, cellsDescription, inRange, normalizeRange, type CellRange } from '../../lib/outputNotes'
import { useOutputDetail } from './outputDetailContext'
import { findNoted, useScrollToShown, useViewedNotes } from './NoteMarks'
import { FindTool, PreviewBar, useFileBarForm } from './PreviewBar'
import { Button } from '../ui/Button'
import '../../styles/outputs-sheet.css'

const CELLS_PER_NOTE_MAX = 4000
/** Text longer than this may be cut by the column's width, so the cell carries it whole as its title. */
export const CUT_TITLE_CHARS = 30

export interface NotedCell {
  state: 'open' | 'resolved'
  ids: string[]
  text: string
}

/** Cells of one sheet that carry notes (the viewed version's), keyed "r,c". Ranges past a sane size are cut. */
export function notedCells(notes: readonly OutputNote[], sheet: string): Map<string, NotedCell> {
  const out = new Map<string, NotedCell>()
  for (const n of notes) {
    const a = n.anchor
    if (a.type !== 'cells' || a.sheet !== sheet) continue
    let count = 0
    for (let r = a.r1; r <= a.r2 && count < CELLS_PER_NOTE_MAX; r++) {
      for (let c = a.c1; c <= a.c2 && count < CELLS_PER_NOTE_MAX; c++, count++) {
        const key = `${r},${c}`
        const prev = out.get(key)
        const open = n.status !== 'resolved'
        if (prev) {
          prev.ids.push(n.id)
          prev.text += ` ${n.text}`
          if (open) prev.state = 'open'
        } else out.set(key, { state: open ? 'open' : 'resolved', ids: [n.id], text: n.text })
      }
    }
  }
  return out
}

/**
 * Cell selection for a grid (a sheet or a csv): click, Shift+click, Shift+arrows (plain arrows move once a cell is chosen,
 * Esc clears). The range goes to ctx.setSelection as a `cells` anchor; noted cells come back for the corner marks.
 */
/**
 * `visible` (the Files page's CSV Filter rows): the rows the filter leaves. The cursor then steps over hidden rows, a range is
 * never built across them (Shift and a drag pick one cell), and a change of filter lets go of the cursor, so a note or a
 * Revise selection never covers a cell the reader cannot see.
 */
export function useGridNotes(sheetName: string, rowCount: number, colCount: number, textAt: (r: number, c: number) => string, visible?: ReadonlySet<number>) {
  const ctx = useOutputDetail()
  const ctxRef = useRef(ctx)
  ctxRef.current = ctx
  const textRef = useRef(textAt)
  textRef.current = textAt
  const notes = useViewedNotes()
  const noted = useMemo(() => notedCells(notes, sheetName), [notes, sheetName])
  const [cur, setCur] = useState<{ r: number; c: number } | null>(null)
  const [anc, setAnc] = useState<{ r: number; c: number } | null>(null)
  const range: CellRange | null = cur && anc ? normalizeRange(anc, cur) : null
  const key = range ? `${range.r1},${range.c1},${range.r2},${range.c2}` : ''
  const pushed = useRef(false)
  const prevSel = useRef(ctx?.selection ?? null)
  const id = `cell-${useId().replace(/:/g, '')}`
  const cellId = (r: number, c: number): string => `${id}-${r}-${c}`

  useEffect(() => {
    const c = ctxRef.current
    if (!c) return
    if (range) {
      pushed.current = true
      c.setSelection({ anchor: cellsAnchor(sheetName, range, textRef.current(range.r1, range.c1)), description: cellsDescription(sheetName, range) })
    } else if (pushed.current) {
      pushed.current = false
      if (c.selection?.anchor.type === 'cells') c.setSelection(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, sheetName])

  useEffect(() => {
    if (!range) return undefined
    const timer = setTimeout(() => ctxRef.current?.announce(`${cellsDescription(sheetName, range)} selected`), 300)
    return () => clearTimeout(timer)
  }, [key, sheetName])

  // The composer clears the selection after a note is added: the grid lets go of its range too.
  const sel = ctx?.selection ?? null
  useEffect(() => {
    if (prevSel.current !== null && sel === null && pushed.current) {
      pushed.current = false
      setCur(null)
      setAnc(null)
    }
    prevSel.current = sel
  }, [sel])

  const filtered = visible !== undefined
  const firstVisible = useRef(true)
  useEffect(() => {
    // A change of filter lets go of the cursor and the range (never on mount).
    if (firstVisible.current) {
      firstVisible.current = false
      return
    }
    setCur(null)
    setAnc(null)
  }, [visible])
  const choose = useCallback(
    (r: number, c: number, extend: boolean): void => {
      setCur({ r, c })
      setAnc((a) => (extend && a && !filtered ? a : { r, c }))
    },
    [filtered]
  )

  // A mouse drag from one cell to another selects the range between them (M2), like a drag over text or a slide does. The
  // native text selection is switched off while the button is down (`data-dragging`), so a drag never selects unrelated
  // cell text and a row header; a click, Shift+click and the keyboard work as before.
  const dragFrom = useRef<{ r: number; c: number } | null>(null)
  const dragged = useRef(false)
  const dragHandlers = useCallback(
    (r: number, c: number) => ({
      onPointerDown: (e: ReactPointerEvent<HTMLElement>): void => {
        dragged.current = false
        if (e.button !== 0 || e.shiftKey || e.pointerType === 'touch') return
        dragFrom.current = { r, c }
        const region = e.currentTarget.closest<HTMLElement>('.output-sheet-region')
        region?.setAttribute('data-dragging', 'true')
        const end = (): void => {
          dragFrom.current = null
          region?.removeAttribute('data-dragging')
          window.removeEventListener('pointerup', end, true)
          window.removeEventListener('pointercancel', end, true)
        }
        window.addEventListener('pointerup', end, true)
        window.addEventListener('pointercancel', end, true)
      },
      onPointerEnter: (e: ReactPointerEvent<HTMLElement>): void => {
        const from = dragFrom.current
        if (filtered || !from || (e.buttons & 1) === 0 || (from.r === r && from.c === c && !dragged.current)) return
        dragged.current = true
        window.getSelection()?.removeAllRanges()
        setAnc(from)
        setCur({ r, c })
      },
      /** A click that ends a drag must not collapse the range to the cell it landed on. */
      consumeDragClick: (): boolean => {
        const was = dragged.current
        dragged.current = false
        return was
      }
    }),
    [filtered]
  )

  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'Escape' && cur) {
      e.preventDefault()
      e.stopPropagation()
      setCur(null)
      setAnc(null)
      return
    }
    const d = e.key === 'ArrowLeft' ? [0, -1] : e.key === 'ArrowRight' ? [0, 1] : e.key === 'ArrowUp' ? [-1, 0] : e.key === 'ArrowDown' ? [1, 0] : null
    if (!d || rowCount === 0 || colCount === 0) return
    e.preventDefault()
    if (!visible) {
      const base = cur ?? { r: 0, c: 0 }
      const next = cur ? { r: Math.max(0, Math.min(rowCount - 1, base.r + d[0])), c: Math.max(0, Math.min(colCount - 1, base.c + d[1])) } : base
      setCur(next)
      setAnc(e.shiftKey ? (anc ?? base) : next)
      return
    }
    // Filtered: Up / Down step to the next row the filter shows (staying put at the edge); no range is built.
    const rows = Array.from({ length: rowCount }, (_, r) => r).filter((r) => visible.has(r))
    if (rows.length === 0) return
    const base = cur && visible.has(cur.r) ? cur : { r: rows[0], c: 0 }
    const at = rows.indexOf(base.r)
    const r = cur ? rows[Math.max(0, Math.min(rows.length - 1, at + d[0]))] : base.r
    const next = cur ? { r, c: Math.max(0, Math.min(colCount - 1, base.c + d[1])) } : base
    setCur(next)
    setAnc(next)
  }

  return { range, noted, choose, onKeyDown, cur, cellId, dragHandlers }
}

function SheetTable({ sheet }: { sheet: SheetPreview }): ReactElement {
  const cols = sheet.rows.reduce((n, r) => Math.max(n, r.length), 0)
  const hasFormulaText = sheet.rows.some((row) => row.some((cell) => sheetCellText(cell).startsWith('=')))
  const grid = useGridNotes(sheet.name, sheet.rows.length, cols, (r, c) => sheetCellText(sheet.rows[r]?.[c]))
  const scroller = useRef<HTMLDivElement>(null)
  useScrollToShown(scroller, findNoted, grid.noted)
  return (
    <>
      <div ref={scroller} className="output-scroll output-sheet-region" role="group" aria-label={`${sheet.name} cells`} tabIndex={0} data-testid="output-sheet-region" onKeyDown={grid.onKeyDown} aria-activedescendant={grid.cur ? grid.cellId(grid.cur.r, grid.cur.c) : undefined}>
        <table className="output-sheet-table" data-testid="output-sheet-table" role="grid" aria-readonly="true" aria-multiselectable="true">
          <caption className="sr-only">{sheet.name}</caption>
          <thead>
            <tr>
              <td className="output-sheet-corner" aria-hidden="true" />
              {Array.from({ length: cols }, (_, c) => (
                <th key={c} scope="col" data-active-col={grid.range && c >= grid.range.c1 && c <= grid.range.c2 ? '' : undefined}>
                  {columnLetter(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row, r) => (
              <tr key={r}>
                <th scope="row">{r + 1}</th>
                {Array.from({ length: cols }, (_, c) => {
                  const cell = row[c]
                  const text = sheetCellText(cell)
                  const nc = grid.noted.get(`${r},${c}`)
                  return (
                    <td
                      key={c}
                      id={grid.cellId(r, c)}
                      data-num={isNumericCell(cell) ? '' : undefined}
                      title={cell?.f ? formulaText(cell.f) : text.length > CUT_TITLE_CHARS ? text : undefined}
                      aria-selected={grid.range ? inRange(grid.range, r, c) : false}
                      data-active={grid.cur && grid.cur.r === r && grid.cur.c === c ? '' : undefined}
                      data-note-state={nc?.state}
                      data-notes={nc?.ids.join(' ')}
                      aria-description={nc ? `Note: ${nc.text}` : undefined}
                      onMouseDown={(e) => {
                        if (e.shiftKey) e.preventDefault()
                      }}
                      onPointerDown={grid.dragHandlers(r, c).onPointerDown}
                      onPointerEnter={grid.dragHandlers(r, c).onPointerEnter}
                      onClick={(e) => {
                        if (grid.dragHandlers(r, c).consumeDragClick()) return
                        if (window.getSelection()?.toString()) return
                        grid.choose(r, c, e.shiftKey)
                      }}
                    >
                      {text}
                      {cell?.f ? <span className="sr-only"> formula {formulaText(cell.f)}</span> : null}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hasFormulaText ? (
        <p className="output-preview-note" data-testid="output-sheet-formula-note">
          Formulas show as text, not calculated.
        </p>
      ) : null}
      {sheet.truncatedRows ? (
        <p className="output-preview-note" data-testid="output-sheet-more-rows">
          More rows not shown.
        </p>
      ) : null}
      {sheet.truncatedCols ? (
        <p className="output-preview-note" data-testid="output-sheet-more-cols">
          {sheet.truncatedCols} more {sheet.truncatedCols === 1 ? 'column' : 'columns'} not shown.
        </p>
      ) : null}
    </>
  )
}

/** A workbook as real tables, one tab per sheet. */
export default function SheetView({ sheets, truncatedSheets }: { sheets: SheetPreview[]; truncatedSheets?: number }): ReactElement {
  const prefix = `output-sheets-${useId().replace(/:/g, '')}`
  const [picked, setPicked] = useState(0)
  const compact = useFileBarForm() === 'compact'
  const [zoom, setZoom] = useState(100)
  const stageRef = useRef<HTMLDivElement>(null)
  const index = Math.min(picked, Math.max(0, sheets.length - 1))
  const sheet = sheets[index]
  const tabIds = sheets.map((_, i) => String(i))
  const multi = sheets.length > 1
  return (
    <div ref={stageRef} className="output-sheets" data-testid="output-sheets" data-tabs={multi ? '' : undefined} style={compact ? { zoom: `${zoom}%` } : undefined}>
      {compact && sheet && <PreviewBar label="Workbook controls" testId="output-pv-bar" extras={<FindTool stageRef={stageRef} resetKey={index} />} end={<><Button size="sm" variant="ghost" ariaLabel="Zoom out" disabled={zoom <= 50} onClick={() => setZoom((z) => Math.max(50, z - 10))}>−</Button><span>{zoom}%</span><Button size="sm" variant="ghost" ariaLabel="Zoom in" disabled={zoom >= 150} onClick={() => setZoom((z) => Math.min(150, z + 10))}>+</Button></>}>
        <Tabs tabs={sheets.map((s, i) => ({ id: tabIds[i], label: s.name || `Sheet ${i + 1}`, testId: 'output-sheet-tab' }))} value={tabIds[index]} onChange={(id) => setPicked(Number(id))} label="Sheets" idPrefix={prefix} compact />
      </PreviewBar>}
      {sheet ? (
        multi || compact ? (
          <div role="tabpanel" id={panelDomId(prefix, tabIds[index])} aria-labelledby={tabDomId(prefix, tabIds[index])} className="output-sheet-panel">
            <SheetTable key={index} sheet={sheet} />
          </div>
        ) : (
          <div className="output-sheet-panel">
            <SheetTable sheet={sheet} />
          </div>
        )
      ) : (
        <p className="output-preview-note">This workbook has no sheets.</p>
      )}
      {multi && !compact ? (
        <div className="output-sheet-footer">
          <Tabs
            tabs={sheets.map((s, i) => ({ id: tabIds[i], label: s.name || `Sheet ${i + 1}`, testId: 'output-sheet-tab' }))}
            value={tabIds[index]}
            onChange={(id) => setPicked(Number(id))}
            label="Sheets"
            idPrefix={prefix}
            compact
          />
          {truncatedSheets ? (
            <p className="output-preview-note" data-testid="output-sheets-more">
              {truncatedSheets} more {truncatedSheets === 1 ? 'sheet' : 'sheets'} not shown.
            </p>
          ) : null}
        </div>
      ) : truncatedSheets ? (
        <p className="output-preview-note" data-testid="output-sheets-more">
          {truncatedSheets} more {truncatedSheets === 1 ? 'sheet' : 'sheets'} not shown.
        </p>
      ) : null}
    </div>
  )
}
