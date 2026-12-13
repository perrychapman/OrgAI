import type { ReactElement } from 'react'
import { useEffect, useId, useMemo, useRef } from 'react'
import { Wallet } from 'lucide-react'
import { formatUsdCompact } from '@shared/view/cost'
import { Selector } from '../ui/Selector'
import { Input } from '../ui/Input'
import { useTriggerAttrs } from '../runSettings/triggerAttrs'
import { SPEND_CUSTOM, parseRunLimit, spendLimitChoice, spendLimitOptions } from './newRunData'

/**
 * The Spending limit selector of the New run banner (pages/NewRun.md): the project's own limit, amounts below it, and
 * "Custom", which opens the amount field beside the selector. Every choice only writes this draft's per-run limit (the
 * text main parses as `maxBudgetUsd`); the project's cap is never removed or raised: the presets are all lower than it, and
 * a typed figure above it is refused with its reason (`parseRunLimit`), never silently capped.
 */
export function SpendLimitSelector({
  text,
  custom,
  projectCapUsd,
  errorId,
  onPick
}: {
  /** The per-run amount as typed ('' = none: the project's limit applies). */
  text: string
  /** The amount field is open ("Custom"). */
  custom: boolean
  projectCapUsd?: number
  /** Id of the error line shown under the banner while the amount is refused. */
  errorId: string
  onPick: (next: { text: string; custom: boolean }) => void
}): ReactElement {
  const options = useMemo(() => spendLimitOptions(projectCapUsd), [projectCapUsd])
  const value = spendLimitChoice(options, text, custom)
  const parsed = parseRunLimit(text, projectCapUsd)
  const capped = typeof projectCapUsd === 'number' && projectCapUsd > 0
  // The trigger says what the run will start with: nothing typed (Custom open or not) is the project's own limit.
  const typed = text.trim() !== ''
  const attrs = useTriggerAttrs({ 'data-default': typed ? 'false' : 'true' })
  const shown = !typed ? options[0].label : value === SPEND_CUSTOM ? (parsed.ok && parsed.usd !== null ? formatUsdCompact(parsed.usd) : 'Custom') : (options.find((o) => o.value === value)?.label ?? 'Custom')
  // The amount field shows while Custom is chosen, and whenever the typed amount is no preset (a cap lowered under it): a
  // figure the run would be refused for is always visible and editable beside its error.
  const fieldShown = custom || (value === SPEND_CUSTOM && typed)
  const fieldId = useId()
  const focusInput = (): void => document.getElementById(fieldId)?.focus()
  // Choosing Custom puts the cursor in the amount field (it mounts on that choice).
  const focusField = useRef(false)
  useEffect(() => {
    if (custom && focusField.current) {
      focusField.current = false
      // After the menu has closed and handed focus back to its trigger.
      requestAnimationFrame(focusInput)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [custom])
  const footer = capped ? `Pauses and asks at the limit. Only lower than the project’s ${formatUsdCompact(projectCapUsd)}.` : 'Pauses and asks at the limit. This project sets no limit of its own.'
  return (
    <>
      <span ref={attrs} className="run-setting run-setting--limit" data-testid="new-run-limit-setting">
        <Selector
          label="Spending limit"
          value={value}
          valueLabel={shown}
          valueTestId="new-run-limit-current"
          note={typed ? 'Changed' : undefined}
          testId="new-run-limit-change"
          menuTestId="new-run-limit-picker"
          groups={[{ options: options.map((o) => ({ value: o.value, label: o.label, description: o.description, testId: 'new-run-limit-choice' })) }]}
          footer={<span data-testid="new-run-limit-help">{footer}</span>}
          onChange={(v) => {
            if (v === SPEND_CUSTOM) {
              focusField.current = true
              // Keep a typed amount when the field opens again; a preset's amount stays as the starting figure.
              onPick({ text, custom: true })
              if (custom) requestAnimationFrame(focusInput)
              return
            }
            const o = options.find((x) => x.value === v)
            onPick({ text: o?.text ?? '', custom: false })
          }}
        />
      </span>
      {fieldShown && (
        <span className="nr-limit-field">
          <span className="nr-limit-unit" aria-hidden="true">
            $
          </span>
          <Input
            id={fieldId}
            type="number"
            inputMode="decimal"
            min="0.01"
            step="any"
            value={text}
            onChange={(t) => onPick({ text: t, custom: true })}
            aria-label="Limit for this run ($)"
            placeholder={capped ? `Up to ${formatUsdCompact(projectCapUsd)}` : 'Amount'}
            invalid={!parsed.ok}
            aria-describedby={parsed.ok ? undefined : errorId}
            data-testid="new-run-limit"
          />
        </span>
      )}
    </>
  )
}
