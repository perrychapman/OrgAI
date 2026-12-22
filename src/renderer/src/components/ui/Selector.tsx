import type { CSSProperties, KeyboardEvent, ReactElement, ReactNode } from 'react'
import { useRef, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Check, ChevronDown } from 'lucide-react'
import { Icon } from './Icon'
import { Popover } from './Popover'
import type { PopoverPlacement } from './Popover'
import { SearchField } from './SearchField'
import { useSettingsBar } from './SettingsBar'
import { typeAheadIndex } from '../../lib/contextMenu'
import { filterGroups, flattenGroups, initialOptionIndex, isRepeatActivation, rovingTabStop, selectorKeyAction, triggerValue, typeAheadLabels } from './selectorNav'
import type { SelectorTabContext } from './selectorNav'
import type { SelectorFocus, SelectorGroup, SelectorOption } from './selectorNav'

export type { SelectorGroup, SelectorOption } from './selectorNav'

/** The Popover placement for a Selector: `up` opens above its trigger, `end` aligns the menu to the trigger's right edge. */
export function selectorPlacement(up: boolean, align: 'start' | 'end'): PopoverPlacement {
  return `${up ? 'top' : 'bottom'}-${align}` as PopoverPlacement
}

/** Class list of the trigger, pure so a test can read it. */
export function selectorTriggerClass(compact?: boolean): string {
  return compact ? 'ui-sel compact' : 'ui-sel'
}

/** The accessible name of the trigger. A compact trigger shows no label, so its name carries label and value. */
export function selectorTriggerName(label: string, shown: string, compact?: boolean): string | undefined {
  return compact ? (shown ? `${label}: ${shown}` : label) : undefined
}

const TABBABLE = 'a[href], button, input, select, textarea, [tabindex], [contenteditable]:not([contenteditable="false"])'

/** Whether a tabbable element lies after / before the focused one inside the menu body, in DOM order. */
function tabContext(e: KeyboardEvent<HTMLElement>): SelectorTabContext {
  const body = e.currentTarget
  const active = document.activeElement
  const ctx: SelectorTabContext = { shift: e.shiftKey }
  if (!active || !body.contains(active)) return ctx
  for (const el of Array.from(body.querySelectorAll<HTMLElement>(TABBABLE))) {
    if (el === active || el.tabIndex < 0 || el.closest('[hidden], [inert]')) continue
    if ((el as HTMLButtonElement).disabled) continue
    const pos = active.compareDocumentPosition(el)
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) ctx.hasTabbableAfter = true
    else if (pos & Node.DOCUMENT_POSITION_PRECEDING) ctx.hasTabbableBefore = true
  }
  return ctx
}

/**
 * The menu of a Selector, without the popover around it: an optional search field, the grouped options as a listbox and an
 * optional footer. Focus moves with the keys (real focus, one Tab stop), choosing calls `onChoose` once. Exported so tests can
 * render it and Selector can host it.
 */
export function SelectorMenu({
  label,
  groups,
  value,
  onChoose,
  onClose,
  search,
  footer,
  plain,
  emptyLabel = 'No matches'
}: {
  label: string
  groups: SelectorGroup[]
  value: string
  onChoose: (value: string) => void
  /** Closes the menu without a choice (Tab). */
  onClose: () => void
  search?: { placeholder?: string; label: string }
  footer?: ReactNode
  /** True when the panel itself is the listbox (no search or footer): then no inner listbox role. */
  plain?: boolean
  emptyLabel?: string
}): ReactElement {
  const [query, setQuery] = useState('')
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const searchWrap = useRef<HTMLDivElement>(null)
  const shown = search ? filterGroups(groups, query) : groups
  const flat = flattenGroups(shown)
  const disabled = flat.map((o) => !!o.disabled)
  const stop = initialOptionIndex(flat, value)
  // The roving tab stop follows focus, so Tab from any option goes to the footer (or closes), never to the chosen option.
  const [focused, setFocused] = useState<number | null>(null)
  const tabStop = rovingTabStop(focused, stop, flat.length)

  const choose = (o: SelectorOption): void => {
    if (o.disabled) return
    onChoose(o.value)
  }
  const focusAt = (): SelectorFocus => {
    const active = document.activeElement
    if (searchWrap.current && active && searchWrap.current.contains(active)) return { in: 'search' }
    return { in: 'option', index: refs.current.indexOf(active as HTMLButtonElement) }
  }
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (isRepeatActivation(e.key, e.repeat)) {
      e.preventDefault()
      return
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return
    const at = focusAt()
    if (at.in === 'search' && e.key === 'Enter') {
      const first = flat.find((o) => !o.disabled)
      if (first) {
        e.preventDefault()
        choose(first)
      }
      return
    }
    if (at.in === 'option' && at.index < 0 && e.key !== 'Tab') return
    const action = selectorKeyAction(e.key, at, disabled, !!search, e.key === 'Tab' ? tabContext(e) : undefined)
    if (action.type === 'focus-option') {
      e.preventDefault()
      e.stopPropagation()
      refs.current[action.index]?.focus()
    } else if (action.type === 'focus-search') {
      e.preventDefault()
      e.stopPropagation()
      searchWrap.current?.querySelector<HTMLElement>('input')?.focus()
    } else if (action.type === 'close') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'Tab') {
      // Focus moves natively (into or out of the footer); nothing to do.
    } else if (!search && at.in === 'option' && e.key.length === 1 && !e.shiftKey) {
      const i = typeAheadIndex(
        at.index,
        e.key,
        typeAheadLabels(flat)
      )
      if (i >= 0) {
        e.preventDefault()
        refs.current[i]?.focus()
      }
    }
  }

  let n = 0
  return (
    <div className="ui-pop-body" onKeyDown={onKeyDown}>
      {search && (
        <div className="ui-pop-search" ref={searchWrap}>
          <SearchField value={query} onChange={(q) => {
              setQuery(q)
              setFocused(null)
            }} label={search.label} placeholder={search.placeholder} />
        </div>
      )}
      <div className="ui-pop-list" role={plain ? undefined : 'listbox'} aria-label={plain ? undefined : `${label} options`}>
        {shown.map((g, gi) => (
          <div key={`${g.label ?? ''}-${gi}`} className="ui-pop-group" role={g.label ? 'group' : undefined} aria-label={g.label}>
            {g.label && (
              <div className="ui-pop-g" aria-hidden="true">
                {g.label}
              </div>
            )}
            {g.options.map((o) => {
              const idx = n++
              const selected = o.value === value
              return (
                <button
                  key={o.value}
                  ref={(el) => {
                    refs.current[idx] = el
                  }}
                  type="button"
                  role="option"
                  className="ui-opt"
                  aria-selected={selected}
                  aria-disabled={o.disabled ? 'true' : undefined}
                  tabIndex={idx === tabStop ? 0 : -1}
                  data-popover-focus={idx === stop ? 'true' : undefined}
                  onFocus={() => setFocused(idx)}
                  data-value={o.value}
                  data-testid={o.testId}
                  data-tone={o.tone}
                  onClick={() => choose(o)}
                >
                  {o.preview && <span className="ui-opt-preview" aria-hidden="true">{o.preview}</span>}
                  {o.icon && (
                    <span className="ui-opt-icon" aria-hidden="true">
                      <Icon icon={o.icon} size="sm" />
                    </span>
                  )}
                  <span className="ui-opt-t">
                    <span className="ui-opt-name">{o.label}</span>
                    {o.description && <span className="ui-opt-desc">{o.description}</span>}
                  </span>
                  <span className="ui-opt-tick" aria-hidden="true">
                    <Icon icon={Check} size="sm" />
                  </span>
                </button>
              )
            })}
          </div>
        ))}
      </div>
      {flat.length === 0 && (
        <div className="ui-pop-empty" role="status">
          {emptyLabel}
        </div>
      )}
      {footer && <div className="ui-pop-foot">{footer}</div>}
    </div>
  )
}

/**
 * Selector (.og-sel): a button that shows `label` and the chosen value and opens a menu of options on Popover. Choosing calls
 * `onChange(value)` at once and closes (there is no apply button); a caller whose choice needs a confirmation (a permission
 * mode that asks less) does that in `onChange`. The trigger is `aria-haspopup="listbox"` with `aria-expanded`; arrows, Home
 * and End move, Enter and Space choose, Escape closes and returns focus to the trigger, Tab closes. `search` puts a search
 * field first. A function or node as `children` replaces the built-in options (the model picker list) and the panel is then
 * a dialog. Inside a SettingsBar the menu opens upward when the bar says `up`.
 */
export function Selector({
  label,
  value,
  valueLabel,
  groups,
  onChange,
  icon,
  compact,
  search,
  footer,
  placement,
  align = 'start',
  width,
  testId,
  menuTestId,
  disabled,
  emptyLabel,
  onOpenChange,
  valueTestId,
  note,
  name,
  title,
  panelClassName,
  children
}: {
  /** F7: data-testid of the value text on the trigger (e2e reads the shown value). */
  valueTestId?: string
  /** F7: a short tertiary word after the value ("Changed"), part of the visible text. */
  note?: string
  /** F7: the trigger's accessible name when it must say more than "<label>: <value>" (the exact model id). */
  name?: string
  /** F7: the trigger's tooltip (default: the label on a compact trigger). */
  title?: string
  /** F7: an extra class on the menu panel (the model picker's taller panel). */
  panelClassName?: string
  /** What this setting is ("Model"). The visible label (hidden on a compact trigger, which carries it in its name). */
  label: string
  /** The chosen option's value. */
  value: string
  /** What the trigger shows when it differs from the option's label (a friendly name for a raw id). */
  valueLabel?: string
  groups: SelectorGroup[]
  onChange: (value: string) => void
  /** Compact only: the leading 14 px glyph. */
  icon?: LucideIcon
  /** 28 px: a leading icon and the value, no visible label (the dock and card title rows). */
  compact?: boolean
  search?: { placeholder?: string; label: string }
  /** A line under the options (12/16 tertiary): a hint, a link to settings. */
  footer?: ReactNode
  /** `up` opens above the trigger. Default: the SettingsBar's choice, else `down`. */
  placement?: 'down' | 'up'
  /** `end` aligns the menu's right edge to the trigger's. */
  align?: 'start' | 'end'
  /** Menu width in px (default 300; 280 in a dock bar). */
  width?: number
  /** data-testid of the trigger. */
  testId?: string
  /** data-testid of the menu panel. */
  menuTestId?: string
  disabled?: boolean
  emptyLabel?: string
  onOpenChange?: (open: boolean) => void
  /** Replaces the built-in options; a function receives `close()`. */
  children?: ReactNode | ((api: { close: () => void }) => ReactNode)
}): ReactElement {
  const bar = useSettingsBar()
  const up = (placement ?? (bar.up ? 'up' : 'down')) === 'up'
  const shown = triggerValue(groups, value, valueLabel)
  const slot = children !== undefined && children !== null
  const plain = !slot && !search && !footer
  const style: CSSProperties | undefined = width ? ({ '--ui-pop-w': `${width}px` } as CSSProperties) : undefined
  return (
    <Popover
      trigger={
        <>
          {compact && icon && (
            <span className="ui-sel-icon">
              <Icon icon={icon} size="sm" />
            </span>
          )}
          {!compact && <span className="ui-sel-label">{label}</span>}
          <span className="ui-sel-value" data-testid={valueTestId}>
            {shown}
          </span>
          {note && <span className="ui-sel-note">{note}</span>}
          <span className="ui-sel-chevron" aria-hidden="true">
            <Icon icon={ChevronDown} size="xs" />
          </span>
        </>
      }
      triggerClassName={selectorTriggerClass(compact)}
      triggerLabel={name ?? selectorTriggerName(label, shown, compact)}
      triggerTitle={title ?? (compact ? label : undefined)}
      triggerTestId={testId}
      triggerDisabled={disabled}
      label={label}
      role={slot ? 'dialog' : plain ? 'listbox' : 'group'}
      hasPopup={slot ? undefined : 'listbox'}
      placement={selectorPlacement(up, align)}
      className={panelClassName ? `ui-pop ${panelClassName}` : 'ui-pop'}
      panelStyle={style}
      testId={menuTestId}
      onOpenChange={onOpenChange}
    >
      {({ close }) => (
        <>
          {slot ? (
            <div className="ui-pop-body">
              {typeof children === 'function' ? children({ close }) : children}
              {footer && <div className="ui-pop-foot">{footer}</div>}
            </div>
          ) : (
            <SelectorMenu
              label={label}
              groups={groups}
              value={value}
              search={search}
              footer={footer}
              plain={plain}
              emptyLabel={emptyLabel}
              onClose={close}
              onChoose={(v) => {
                onChange(v)
                close()
              }}
            />
          )}
        </>
      )}
    </Popover>
  )
}
