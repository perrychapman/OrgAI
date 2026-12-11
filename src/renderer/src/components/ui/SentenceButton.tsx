import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { Popover } from './Popover'
import { SelectorMenu } from './Selector'
import { triggerValue } from './selectorNav'
import type { SelectorGroup } from './selectorNav'

/** Class list of the inline button, pure so a test can read it. */
export function sentenceButtonClass(quiet?: boolean): string {
  return quiet ? 'ui-inl quiet' : 'ui-inl'
}

/** The accessible name of an inline control: its slot and its words ("When: weekdays at 9"). */
export function sentenceButtonName(slot: string, shown: string): string {
  return shown ? `${slot}: ${shown}` : slot
}

/** A sentence with inline controls in it (.og-sent): "Every [weekday at 9] ask [the Reviewer] to ...". */
export function Sentence({ children, label, testId }: { children: ReactNode; label?: string; testId?: string }): ReactElement {
  return (
    <div className="ui-sent" role={label ? 'group' : undefined} aria-label={label} data-testid={testId}>
      {children}
    </div>
  )
}

/**
 * An inline control in a sentence (.og-inl): a button whose accessible name carries the slot ("When: weekdays at 9") and
 * whose visible text is only the current words. It opens a Selector-style menu of options (give `groups`) or your own panel
 * (give `menu`, a node or a function that receives `close()`). Choosing calls `onChange` at once. `quiet` is the 20 px
 * secondary variant for a clause that rarely changes.
 */
export function SentenceButton({
  slot,
  value,
  valueLabel,
  groups,
  onChange,
  menu,
  quiet,
  search,
  footer,
  width,
  testId,
  menuTestId,
  disabled
}: {
  /** What this clause sets ("When"); it is part of the accessible name, never shown. */
  slot: string
  /** The chosen option's value (with `groups`). */
  value?: string
  /** The words shown in the sentence; default the chosen option's label. */
  valueLabel?: string
  groups?: SelectorGroup[]
  onChange?: (value: string) => void
  /** Your own panel instead of the options. */
  menu?: ReactNode | ((api: { close: () => void }) => ReactNode)
  quiet?: boolean
  search?: { placeholder?: string; label: string }
  footer?: ReactNode
  width?: number
  testId?: string
  menuTestId?: string
  disabled?: boolean
}): ReactElement {
  const shown = triggerValue(groups ?? [], value ?? '', valueLabel, '')
  const custom = menu !== undefined && menu !== null
  const plain = !custom && !search && !footer
  const style: CSSProperties | undefined = width ? ({ '--ui-pop-w': `${width}px` } as CSSProperties) : undefined
  return (
    <Popover
      trigger={shown}
      triggerClassName={sentenceButtonClass(quiet)}
      triggerLabel={sentenceButtonName(slot, shown)}
      triggerTestId={testId}
      triggerDisabled={disabled}
      label={slot}
      role={custom ? 'dialog' : plain ? 'listbox' : 'group'}
      hasPopup={custom ? undefined : 'listbox'}
      className="ui-pop"
      panelStyle={style}
      testId={menuTestId}
    >
      {({ close }) =>
        custom ? (
          <div className="ui-pop-body">{typeof menu === 'function' ? menu({ close }) : menu}</div>
        ) : (
          <SelectorMenu
            label={slot}
            groups={groups ?? []}
            value={value ?? ''}
            search={search}
            footer={footer}
            plain={plain}
            onClose={close}
            onChoose={(v) => {
              onChange?.(v)
              close()
            }}
          />
        )
      }
    </Popover>
  )
}
