import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Download, FolderPlus, LayoutGrid, Check, Undo2 } from 'lucide-react'
import { Icon } from '../ui/Icon'
import { Popover } from '../ui/Popover'
import { PageContext } from '../ui/PageContext'
import { buttonClass } from '../ui/Button'
import { chipClass } from '../ui/Chip'
import StartFromMenu, { type StartFromMenuProps } from './StartFromMenu'
import TeamFilesChip, { type TeamFilesChipProps } from './TeamFilesChip'
import type { TeamLayoutDirection } from '../../lib/teamPrefs'

/**
 * Under this row width the context-row buttons and chips keep their icon only (label in title and aria-label; SPEC 6e).
 * SPEC 6e names 800 px; the app's row holds seven labelled controls (about 870 px with the summary), so it folds at the
 * width where they stop fitting on one line instead (a 1024 px window with the full sidebar gives the row about 910 px).
 */
export const HEADER_COMPACT_BELOW = 1000

/** The chip-with-caret look of Theme, Layout and Start from (`.og-chip` with a caret in the board). */
export const CTX_CHIP = chipClass('neutral', false, 'chip-btn team-ctx-pick')

const LAYOUT_CHOICES: { id: TeamLayoutDirection; label: string; testId: string }[] = [
  { id: 'top-down', label: 'Top to bottom', testId: 'team-layout-top-down' },
  { id: 'left-right', label: 'Left to right', testId: 'team-layout-left-right' }
]

/** "4 roles", "1 role"; and " in 1 group" / " in 2 groups" only when there are groups. Pure. */
export function teamCountText(roleCount: number, groupCount: number): { roles: string; groups: string | null } {
  return {
    roles: `${roleCount} ${roleCount === 1 ? 'role' : 'roles'}`,
    groups: groupCount > 0 ? `in ${groupCount} ${groupCount === 1 ? 'group' : 'groups'}` : null
  }
}

/** Arrow keys, Home and End move between a menu's items; a disabled item stays reachable to read its reason. */
function onMenuKey(e: KeyboardEvent<HTMLDivElement>): void {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitem], [role=menuitemradio]'))
  if (items.length === 0) return
  e.preventDefault()
  const at = items.indexOf(document.activeElement as HTMLButtonElement)
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length
  items[next]?.focus()
}

/** The Layout menu: the Team chart's own direction (radio items), then "Arrange automatically". */
function LayoutMenu({ layout, compact, onLayoutChange, onArrange }: { layout: TeamLayoutDirection; compact: boolean; onLayoutChange: (value: TeamLayoutDirection) => void; onArrange: () => void }): ReactElement {
  return (
    <Popover
      label="Layout"
      role="menu"
      placement="bottom-end"
      triggerClassName={CTX_CHIP}
      triggerTestId="team-layout"
      testId="team-layout-menu"
      className="team-menu"
      triggerLabel={compact ? 'Layout' : undefined}
      triggerTitle={compact ? 'Layout' : undefined}
      trigger={
        <>
          <Icon icon={LayoutGrid} size="sm" />
          {!compact && (
            <>
              <span>Layout</span>
              <Icon icon={ChevronDown} size="xs" />
            </>
          )}
        </>
      }
    >
      {({ close }) => <LayoutMenuBody layout={layout} onLayoutChange={onLayoutChange} onArrange={onArrange} close={close} />}
    </Popover>
  )
}

function LayoutMenuBody({ layout, onLayoutChange, onArrange, close }: { layout: TeamLayoutDirection; onLayoutChange: (value: TeamLayoutDirection) => void; onArrange: () => void; close: () => void }): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  // The checked direction takes focus, as a native radio group does (the popover would otherwise land on the first item).
  useEffect(() => {
    const frame = requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[aria-checked=true]')?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <div className="team-menu-list" role="presentation" ref={ref} onKeyDown={onMenuKey}>
      {LAYOUT_CHOICES.map((c) => (
        <button
          key={c.id}
          type="button"
          role="menuitemradio"
          aria-checked={layout === c.id}
          className="ctx-menu-item"
          data-testid={c.testId}
          onClick={() => {
            close()
            if (c.id !== layout) onLayoutChange(c.id)
          }}
        >
          <span className="team-menu-check" aria-hidden="true">
            {layout === c.id && <Icon icon={Check} size="xs" />}
          </span>
          {c.label}
        </button>
      ))}
      <div className="ctx-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitem"
        className="ctx-menu-item"
        data-testid="team-layout-arrange"
        onClick={() => {
          close()
          onArrange()
        }}
      >
        <span className="team-menu-check" aria-hidden="true" />
        Arrange automatically
      </button>
    </div>
  )
}

/**
 * The chart's theme (owner decision 4: themes are a dropdown because more are coming). The Team page draws the org
 * chart only (Pocket Office and the Factory floor are Live presentations), so it lists one checked choice and says where
 * the others are.
 */
function ThemeMenu({ compact }: { compact: boolean }): ReactElement {
  return (
    <Popover
      label="Chart theme"
      role="menu"
      placement="bottom-end"
      triggerClassName={CTX_CHIP}
      triggerTestId="team-theme"
      testId="team-theme-menu"
      className="team-menu"
      triggerLabel={compact ? 'Theme: Org chart' : undefined}
      triggerTitle={compact ? 'Theme: Org chart' : undefined}
      trigger={
        <>
          <span className="team-theme-swatch" aria-hidden="true" />
          {!compact && (
            <>
              <span>Theme · Org chart</span>
              <Icon icon={ChevronDown} size="xs" />
            </>
          )}
        </>
      }
    >
      {({ close }) => (
        <div className="team-menu-list" role="presentation" onKeyDown={onMenuKey}>
          <button type="button" role="menuitemradio" aria-checked="true" aria-describedby="team-theme-note" className="ctx-menu-item" data-testid="team-theme-org-chart" onClick={close}>
            <span className="team-menu-check" aria-hidden="true">
              <Icon icon={Check} size="xs" />
            </span>
            Org chart
          </button>
          {/* Read as the item's description; hidden from the menu's own children (a menu holds only items). */}
          <p className="team-menu-note" id="team-theme-note" aria-hidden="true">
            Pocket Office and Factory floor show a running team.
          </p>
        </div>
      )}
    </Popover>
  )
}

export interface TeamHeaderProps {
  roleCount: number
  /** Root reports that lead at least one role ("in N groups"); 0 hides the phrase. */
  groupCount?: number
  /** Add group: the Add role popover with the root as the manager. */
  onAddGroup?: () => void
  /** Import agent files (the same dialog as Start from > Import). */
  onImport?: () => void
  layout: TeamLayoutDirection
  onLayoutChange: (value: TeamLayoutDirection) => void
  /** "Arrange automatically": lay every role out again, then fit. */
  onArrange: () => void
  startFrom: Omit<StartFromMenuProps, 'compact'>
  files: Omit<TeamFilesChipProps, 'compact'>
  /** The Add role control (AddRolePopover): the one primary button of the page. */
  addRole: ReactNode
  /**
   * Engagements: the latest change's Undo as a context-row button and the tag that says the Team saves as you edit (there
   * is no Save button). `undo` is null while no change has an Undo to offer.
   */
  engagement?: { undo: { label: string; busy?: boolean; onUndo: () => void } | null }
}

/**
 * The Team page's context row (Team.md section 3, `PageContext`): the role and group count on the left, the page's
 * actions on the right. The project top bar holds the page's one h1, so there is no title here. Under
 * HEADER_COMPACT_BELOW the buttons and chips keep only their icon.
 */
export default function TeamHeader({ roleCount, groupCount = 0, onAddGroup, onImport, layout, onLayoutChange, onArrange, startFrom, files, addRole, engagement }: TeamHeaderProps): ReactElement {
  const rootRef = useRef<HTMLDivElement>(null)
  // The row's own width (it follows the page, not the window): measured, not guessed from a media query.
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    const el = rootRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver((entries) => setWidth(Math.round(entries[0]?.contentRect.width ?? el.clientWidth)))
    ro.observe(el)
    setWidth(Math.round(el.clientWidth))
    return () => ro.disconnect()
  }, [])
  const compact = width !== null && width < HEADER_COMPACT_BELOW
  const count = teamCountText(roleCount, groupCount)
  return (
    <div className="team-ctx" ref={rootRef} data-compact={compact ? 'true' : undefined} data-testid="team-header">
      <PageContext
        summary={
          <>
            <b data-testid="team-role-count">{count.roles}</b>
            {count.groups && <span data-testid="team-group-count">{` ${count.groups}`}</span>}
            {engagement && (
              <span className="team-saves-hint" data-testid="team-saves-hint" title="Every change saves as you make it, so there is no Save button. Undo reverses the latest one.">
                Saves as you edit
              </span>
            )}
          </>
        }
        actions={
          <>
            {engagement?.undo && (
              <button
                type="button"
                className={buttonClass('secondary', 'sm')}
                data-testid="team-undo"
                aria-label={compact ? `Undo: ${engagement.undo.label}` : undefined}
                title={engagement.undo.label}
                disabled={engagement.undo.busy}
                onClick={engagement.undo.onUndo}
              >
                <Icon icon={Undo2} size="sm" />
                {!compact && <span>Undo</span>}
              </button>
            )}
            {onAddGroup && (
              <button
                type="button"
                className={buttonClass('secondary', 'sm')}
                data-testid="team-add-group"
                aria-label={compact ? 'Add group' : undefined}
                title={compact ? 'Add group: a lead who reports to the top of the team' : 'A lead who reports to the top of the team'}
                onClick={onAddGroup}
              >
                <Icon icon={FolderPlus} size="sm" />
                {!compact && <span>Add group</span>}
              </button>
            )}
            {onImport && (
              <button
                type="button"
                className={buttonClass('secondary', 'sm')}
                data-testid="team-import"
                aria-label={compact ? 'Import agents' : undefined}
                title={compact ? 'Import agents' : 'Import agent files into this team'}
                onClick={onImport}
              >
                <Icon icon={Download} size="sm" />
                {!compact && <span>Import</span>}
              </button>
            )}
            <ThemeMenu compact={compact} />
            <LayoutMenu layout={layout} compact={compact} onLayoutChange={onLayoutChange} onArrange={onArrange} />
            <StartFromMenu {...startFrom} compact={compact} />
            <TeamFilesChip {...files} compact={compact} />
            {addRole}
          </>
        }
      />
    </div>
  )
}
