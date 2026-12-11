import type { CSSProperties, KeyboardEvent, ReactElement, ReactNode } from 'react'
import { useRef } from 'react'
import { isRadioKey, nextRadioIndex, tabStopIndex } from './radioNav'

export interface ChoiceOption<T extends string = string> {
  value: T
  /** The title of a card; the accessible name of a swatch. */
  label: string
  /** Mono line under the title (an exact model id, a path). */
  detail?: string
  /** A plain sentence under the title. */
  note?: ReactNode
  /** 0 to 4 filled bars: the relative cost of a model tier. Unknown is simply left off, never 0. */
  costMarks?: 0 | 1 | 2 | 3 | 4
  /** Swatch variant: the circle's colour, a hex colour (#rgb, #rrggbb, #rrggbbaa) or `var(--token-name)`. Anything else draws no colour. */
  color?: string
  disabled?: boolean
  testId?: string
}

/** The swatch colour to apply: a hex colour or a `var(--token)` reference, else undefined (no custom colour). */
export function swatchColor(color: string | undefined): string | undefined {
  if (!color) return undefined
  const c = color.trim()
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(c)) return c
  if (/^var\(--[a-z0-9_-]+\)$/i.test(c)) return c
  return undefined
}

/** The cost marks as a sentence for assistive technology. */
export function costMarksLabel(marks: number): string {
  return `Cost ${marks} of 4`
}

/**
 * A radio group of cards (the model tier cards and kind tiles, `.og-tier-card`) or of colour circles (`variant="swatch"`,
 * `.og-swatch`). Semantics are a `radiogroup` of `radio` buttons: one Tab stop (the chosen card), the arrow keys, Home and
 * End move and choose, disabled options are skipped. Choosing calls `onChange` at once.
 */
export function ChoiceCards<T extends string>({
  label,
  value,
  options,
  onChange,
  variant = 'cards',
  columns,
  testId
}: {
  /** Accessible name of the group. */
  label: string
  value: T | null | undefined
  options: ChoiceOption<T>[]
  onChange: (value: T) => void
  variant?: 'cards' | 'swatch'
  /** Card columns (default 2). */
  columns?: 1 | 2 | 3
  testId?: string
}): ReactElement {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const disabled = options.map((o) => !!o.disabled)
  const checked = options.findIndex((o) => o.value === value)
  const stop = tabStopIndex(checked, disabled)
  const onKeyDown = (e: KeyboardEvent<HTMLElement>, index: number): void => {
    if (!isRadioKey(e.key)) return
    const next = nextRadioIndex(index, e.key, disabled)
    if (next < 0) return
    e.preventDefault()
    refs.current[next]?.focus()
    onChange(options[next].value)
  }
  const style: CSSProperties | undefined = variant === 'cards' && columns ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined
  return (
    <div className={variant === 'swatch' ? 'ui-swatches' : 'ui-choices'} role="radiogroup" aria-label={label} data-testid={testId} style={style}>
      {options.map((o, i) =>
        variant === 'swatch' ? (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={i === checked}
            aria-label={o.label}
            title={o.label}
            tabIndex={i === stop ? 0 : -1}
            disabled={o.disabled}
            className="ui-swatch"
            style={swatchColor(o.color) ? ({ '--swatch': swatchColor(o.color) } as CSSProperties) : undefined}
            data-testid={o.testId}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
          />
        ) : (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={i === checked}
            tabIndex={i === stop ? 0 : -1}
            disabled={o.disabled}
            className="ui-choice"
            data-testid={o.testId}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            <span className="ui-choice-head">
              <span className="ui-choice-title">{o.label}</span>
              {o.costMarks !== undefined && (
                <span className="ui-costmarks" role="img" aria-label={costMarksLabel(o.costMarks)}>
                  {[0, 1, 2, 3].map((n) => (
                    <i key={n} className={n < (o.costMarks ?? 0) ? 'is-on' : undefined} />
                  ))}
                </span>
              )}
            </span>
            {o.detail && <span className="ui-choice-detail">{o.detail}</span>}
            {o.note && <span className="ui-choice-note">{o.note}</span>}
          </button>
        )
      )}
    </div>
  )
}
