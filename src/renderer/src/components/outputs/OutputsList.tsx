import type { FocusEvent, KeyboardEvent, MouseEvent as ReactMouseEvent, ReactElement, Ref } from 'react'
import { useCallback, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { OutputKind, RunOutput } from '@shared/types'
import { isTypeAheadKey, nextTypeAhead, type TypeAhead } from '../../lib/knowledgeList'
import { Check, ExternalLink, FileText, FolderOpen, Link2 } from 'lucide-react'
import { canOpenOutput } from '../../lib/outputs'
import { cleanIpcError } from '../../lib/ipcError'
import { ContextMenu, useContextMenu, type MenuEntry } from '../ui/ContextMenu'
import { OUTPUT_OPEN_HINT } from './OutputActions'
import { OUTPUTS_PAGE, isNewVersion, outputGroups, titleTypeAhead, type OutputsSort } from '../../lib/outputsList'
import { factKey, kindTag, rowFactLine } from '../../lib/outputViewTools'
import { showHidden } from '../../lib/hiddenChars'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { rowClass } from '../ui/Row'
import { useOutputFact } from './outputFacts'

export interface OutputsListHandle {
  /** Focus the row (growing the shown page when it is past it); falls back to the current row. */
  focusRow(id: string | null): void
}

/**
 * The right-click / Menu key menu of the list and grid (docs/design/context-menus.md): Open, Open in default app, Show in
 * folder, Copy path. One menu per list; answers go to `onNotice` (the view's announcer). Off in select mode.
 */
export function useOutputRowMenu(rows: readonly RunOutput[], selectMode: boolean, onOpen: (id: string) => void, onNotice?: (text: string) => void): {
  onContextMenu: (e: ReactMouseEvent<HTMLElement>) => void
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => boolean
  menu: ReactElement
} {
  const control = useContextMenu<string>()
  const optionOf = (e: { target: EventTarget | null }): HTMLElement | null => (e.target instanceof Element ? e.target.closest<HTMLElement>('[role=option]') : null)
  const say = (text: string): void => onNotice?.(text)
  const shell = (call: () => Promise<string>): void => {
    void call().then(
      (answer) => {
        if (answer) say(answer)
      },
      (e: unknown) => say(cleanIpcError(e))
    )
  }
  const items = (id: string): MenuEntry[] => {
    const o = rows.find((r) => r.id === id)
    if (!o) return []
    const ref = { projectId: o.projectId, outputId: o.id }
    const canOpen = canOpenOutput(o)
    return [
      { id: 'open', label: 'Open', icon: FileText, onSelect: () => onOpen(o.id), testId: 'output-row-open' },
      ...(o.missing ? [] : [{ id: 'open-app', label: 'Open in default app', icon: ExternalLink, onSelect: () => shell(() => window.orgai.outputs.open(ref)), disabled: !canOpen, disabledReason: canOpen ? undefined : OUTPUT_OPEN_HINT, testId: 'output-row-open-app' }]),
      ...(o.missing ? [] : [{ id: 'reveal', label: 'Show in folder', icon: FolderOpen, onSelect: () => shell(() => window.orgai.outputs.reveal(ref)), testId: 'output-row-reveal' }]),
      {
        id: 'copy-path',
        label: 'Copy path',
        icon: Link2,
        onSelect: () => {
          void navigator.clipboard.writeText(o.path).then(
            () => say('Copied the path.'),
            (e: unknown) => say(cleanIpcError(e))
          )
        },
        testId: 'output-row-copy-path'
      }
    ]
  }
  return {
    onContextMenu: (e) => {
      if (selectMode) return
      const el = optionOf(e)
      const id = el?.dataset.id
      if (el && id) control.onContextMenu(e, id, { invoker: el })
    },
    onKeyDown: (e) => {
      if (selectMode) return false
      const el = optionOf(e)
      const id = el?.dataset.id
      return !!el && !!id && control.onKeyDown(e, id, { anchor: el, invoker: el })
    },
    menu: <ContextMenu control={control} label={(id) => `Actions for ${plainName(rows.find((r) => r.id === id)?.title)}`} items={items} testId="output-row-menu" />
  }
}

const plainName = (t: string | undefined): string => (t ? showHidden(t) : 'this output')

/** The row's kind tile ("MD", "DECK"): decorative, the meta line names the kind in words (FOUNDATIONS 2.5 "File kind tag"). */
export function FileKindTag({ kind }: { kind: OutputKind }): ReactElement {
  return (
    <span className="output-ficon" data-testid="output-kind-tag" aria-hidden="true">
      {kindTag(kind)}
    </span>
  )
}

/**
 * The Files page's list (pages/Files.md section 3 "List card"): one `role=listbox`, so the whole list is one Tab stop (a
 * roving tabindex). Up / Down / Home / End move focus, letters type ahead on the title, Space shows the item without
 * moving focus, Enter or a click opens it and moves focus to the viewer's heading. The list is flat; only "By kind" keeps
 * a heading per kind (a `role=group` named by it). Rows past OUTPUTS_PAGE render behind "Show 300 more".
 */
export function OutputsList({
  ref,
  rows,
  now,
  selectedId,
  seen,
  selectMode = false,
  checked,
  onToggle,
  onSelect,
  onOpen,
  onNotice,
  sort = 'newest'
}: {
  /** The view's sort order: "By kind" groups the rows under kind headings, every other order is one flat list. */
  sort?: OutputsSort
  /** Answers of the row menu (Open in default app, Copy path). */
  onNotice?: (text: string) => void
  ref?: Ref<OutputsListHandle>
  rows: readonly RunOutput[]
  /** A minute-level clock for the ages in the meta lines. */
  now: number
  selectedId: string | null
  /** The version the user last saw per output (drives "New"). */
  seen: Readonly<Record<string, number>>
  /** Select mode: Space and a click toggle `checked` instead of showing the item. */
  selectMode?: boolean
  checked?: ReadonlySet<string>
  onToggle?: (id: string) => void
  /** Space: show the item without moving focus. */
  onSelect: (id: string) => void
  /** Enter or a click: select and move focus to the viewer's heading. */
  onOpen: (id: string) => void
}): ReactElement {
  const onClick = (id: string): void => (selectMode ? onToggle?.(id) : onOpen(id))
  const uid = useId()
  const listRef = useRef<HTMLUListElement>(null)
  const [limit, setLimit] = useState(OUTPUTS_PAGE)
  const rowDomId = useCallback((id: string): string => `${uid}-row-${id}`, [uid])
  // The shown page always reaches the selected row (a deep link or a removal may select one far down).
  const selectedAt = selectedId ? rows.findIndex((r) => r.id === selectedId) : -1
  const shownCount = Math.min(rows.length, Math.max(limit, selectedAt >= 0 ? selectedAt + 1 : 0))
  const shown = useMemo(() => rows.slice(0, shownCount), [rows, shownCount])
  const groups = useMemo(() => (sort === 'kind' ? outputGroups(shown, sort, now) : null), [shown, sort, now])

  // ---- roving focus (one Tab stop) ----
  const current = useRef<string | null>(null)
  const [pendingFocus, setPendingFocus] = useState<string | null>(null)
  const lastSelected = useRef<string | null>(null)
  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    // A selection made elsewhere (a deep link, a removal) moves the roving stop with it.
    if (selectedId !== lastSelected.current) {
      lastSelected.current = selectedId
      if (selectedId && shown.some((r) => r.id === selectedId)) current.current = selectedId
    }
    if (!current.current || !shown.some((r) => r.id === current.current)) current.current = selectedId && shown.some((r) => r.id === selectedId) ? selectedId : (shown[0]?.id ?? null)
    for (const o of Array.from(el.querySelectorAll<HTMLElement>('[role=option]'))) o.tabIndex = o.dataset.id === current.current ? 0 : -1
  })
  useLayoutEffect(() => {
    if (!pendingFocus) return
    const el = document.getElementById(rowDomId(pendingFocus))
    if (el) {
      el.focus({ preventScroll: false })
      setPendingFocus(null)
    }
  }, [pendingFocus, shown, rowDomId])

  const goTo = useCallback(
    (index: number): void => {
      const r = rows[index]
      if (!r) return
      if (index + 1 > shownCount) setLimit(Math.ceil((index + 1) / OUTPUTS_PAGE) * OUTPUTS_PAGE)
      current.current = r.id
      setPendingFocus(r.id)
    },
    [rows, shownCount]
  )

  useImperativeHandle(
    ref,
    () => ({
      focusRow: (id) => {
        const i = id ? rows.findIndex((r) => r.id === id) : -1
        if (i >= 0) goTo(i)
        else {
          const c = current.current ? rows.findIndex((r) => r.id === current.current) : -1
          goTo(c >= 0 ? c : 0)
        }
      }
    }),
    [rows, goTo]
  )

  // ---- keys ----
  const typeAhead = useRef<TypeAhead | null>(null)
  const rowMenu = useOutputRowMenu(rows, selectMode, onOpen, onNotice)
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>): void => {
    if (rowMenu.onKeyDown(e)) return
    const id = (e.target as HTMLElement).closest<HTMLElement>('[role=option]')?.dataset.id
    if (!id) return
    const from = rows.findIndex((r) => r.id === id)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      e.preventDefault()
      const to = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, from + (e.key === 'ArrowDown' ? 1 : -1)))
      if (to !== from) goTo(to)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      onOpen(id)
      return
    }
    if (e.key === ' ') {
      e.preventDefault()
      if (selectMode) onToggle?.(id)
      else onSelect(id)
      return
    }
    if (isTypeAheadKey(e)) {
      typeAhead.current = nextTypeAhead(typeAhead.current, e.key, Date.now())
      const hit = titleTypeAhead(rows, from, typeAhead.current.text)
      if (hit >= 0) {
        e.preventDefault()
        goTo(hit)
      }
    }
  }
  const onFocus = (e: FocusEvent<HTMLUListElement>): void => {
    const target = e.target as HTMLElement
    if (target === e.currentTarget) {
      // The skip link lands on the listbox itself: hand focus to the roving row.
      const i = current.current ? rows.findIndex((r) => r.id === current.current) : 0
      goTo(Math.max(0, i))
      return
    }
    const id = target.closest<HTMLElement>('[role=option]')?.dataset.id
    if (id) current.current = id
  }

  const row = (o: RunOutput): ReactElement => (
    <OutputRow
      key={o.id}
      output={o}
      now={now}
      shown={o.id === selectedId}
      isNew={isNewVersion(o, seen)}
      selectMode={selectMode}
      checked={checked?.has(o.id) ?? false}
      domId={rowDomId(o.id)}
      onClick={onClick}
    />
  )
  const more = Math.min(OUTPUTS_PAGE, rows.length - shownCount)
  return (
    <div className="outputs-scroll">
      <ul ref={listRef} className="ui-list is-flush outputs-list" role="listbox" aria-label="Files" aria-multiselectable={selectMode || undefined} data-select={selectMode ? 'true' : undefined} data-testid="outputs-list" tabIndex={-1} onKeyDown={onKeyDown} onFocus={onFocus} onContextMenu={rowMenu.onContextMenu}>
        {groups
          ? groups.map((g) => (
              <li key={g.key} role="presentation" className="outputs-group" data-testid="outputs-group">
                {/* Hidden from the tree (a listbox owns options and groups only); aria-labelledby still reads it as the group's name. */}
                <span id={`${uid}-g-${g.key}`} className="ui-group" data-testid="outputs-group-title" aria-hidden="true">
                  <span>{g.label}</span>
                  <span className="ui-group-total">{g.items.length}</span>
                </span>
                <ul role="group" aria-labelledby={`${uid}-g-${g.key}`} className="outputs-group-rows">
                  {g.items.map(row)}
                </ul>
              </li>
            ))
          : shown.map(row)}
      </ul>
      {rowMenu.menu}
      {more > 0 && (
        <div className="outputs-more">
          <Button size="sm" testId="outputs-more" onClick={() => setLimit(shownCount + OUTPUTS_PAGE)}>
            {`Show ${more} more`}
          </Button>
        </div>
      )}
    </div>
  )
}

function OutputRow({
  output,
  now,
  shown,
  isNew,
  selectMode,
  checked,
  domId,
  onClick
}: {
  output: RunOutput
  now: number
  shown: boolean
  isNew: boolean
  selectMode: boolean
  checked: boolean
  domId: string
  onClick: (id: string) => void
}): ReactElement {
  const fact = useOutputFact(factKey(output))
  const meta = rowFactLine(output, fact, now)
  return (
    <li
      id={domId}
      role="option"
      className={rowClass({ selected: !selectMode && shown, className: 'outputs-row' })}
      data-testid="output-row"
      data-id={output.id}
      data-kind={output.kind}
      data-missing={output.missing ? 'true' : 'false'}
      data-shown={shown ? 'true' : undefined}
      aria-selected={selectMode ? checked : shown}
      tabIndex={-1}
      onClick={() => onClick(output.id)}
    >
      {selectMode && <SelectBox checked={checked} />}
      <span className="ui-row-lead">
        <FileKindTag kind={output.kind} />
      </span>
      <span className="ui-row-main">
        <span className="ui-row-title" data-testid="output-row-title" title={output.title}>
          {showHidden(output.title)}
        </span>
        <span className="ui-row-meta outputs-row-meta" data-testid="output-row-meta" title={meta}>
          {meta}
        </span>
      </span>
      {(output.missing || isNew) && (
        <span className="ui-row-end">
          {output.missing && <Badge tone="attention">Missing</Badge>}
          {isNew && (
            <Badge tone="success" testId="output-new-version">
              New
            </Badge>
          )}
        </span>
      )}
    </li>
  )
}

/** The visual checkbox of select mode: the option itself is the control (aria-selected carries the state). */
export function SelectBox({ checked }: { checked: boolean }): ReactElement {
  return (
    <span className="output-select" data-testid="output-select" data-checked={checked ? 'true' : 'false'} aria-hidden="true">
      {checked && <Icon icon={Check} size="sm" />}
    </span>
  )
}
