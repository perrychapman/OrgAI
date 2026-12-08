import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { useId, useRef, useState } from 'react'
import { useTriggerAttrs } from './triggerAttrs'
import { ChevronDown, Shield, ShieldAlert, ShieldOff } from 'lucide-react'
import type { PermissionMode } from '@shared/types'
import { Icon } from '../ui/Icon'
import { Popover } from '../ui/Popover'
import { useConfirm } from '../ui/ConfirmDialog'
import { NoteSlot } from './RunSettingsRow'
import { isWideningMode, permissionModeHelp, permissionTone, wideningConfirmOptions } from '../../lib/runSettings'
import { permissionChip, permissionTitle, permissionWords } from '../../lib/permissionWords'
import '../../styles/run-settings.css'

/**
 * The permission chip and its popover, shared by the New run page (a draft) and the live composer (the run's mode).
 *
 * - The chip shows one word per mode (permissionChip: Ask, Edits, Auto, Strict, Plan, Bypass). The full title, the exact
 *   mode name and the help line are in the chip's title and accessible name and in the option list.
 * - The popover is a menu of native buttons (role menuitemradio, the current mode checked) with a roving focus: the arrow
 *   keys, Home and End only move focus. Clicking an option, or Enter / Space on it, applies it and closes the popover;
 *   there is no staged choice and no apply button. Escape closes without a change.
 * - A mode that asks less than `baseline` (isWideningMode) is confirmed first, naming what stops asking (danger for
 *   Bypass), exactly once however the choice is made (click, Enter, Space, key repeat, double click: `inflight`).
 *   Cancel keeps the old value and returns focus to the chip. A narrower mode applies at once.
 * - A permissive current mode shows a tone (warning; danger for Bypass), always with an icon and the name (never colour
 *   alone). An untouched default keeps its tone but shows no "Changed" tag; only a picked change does.
 * - `onChoose` may be async (the live run's runs:setPermissionMode). A refusal or failure stays visible beside the chip
 *   (always in the NoteSlot below the chip, on the live row on its notes line). A narrower mode that fails leaves the popover
 *   open; after a widening the confirmation dialog has already dismissed it, so the note is the only place the error shows.
 * - A key repeat (holding Enter or Space) never activates an option: holding Enter on the chip opens the menu and the
 *   repeats would otherwise re-apply the checked mode and silently end a session grant.
 */
export function PermissionModeControl({
  value,
  choices,
  baseline,
  isDefault,
  defaultMode,
  defaultLabel = 'Project default',
  prefix = '',
  showState = true,
  disabled,
  busy,
  onChoose,
  footer,
  valueSuffix,
  inForce
}: {
  /** The session's accept-edits grant ("edits accepted this session"): in the chip's title and name, not its visible text. */
  valueSuffix?: string
  /**
   * The mode actually in force when it asks less than `value` (Accept edits under a session grant): sets the tone, and
   * re-applying `value` is allowed because a mode below Accept edits ends the grant.
   */
  inForce?: PermissionMode
  /** The mode shown on the chip. */
  value: PermissionMode
  /** The modes offered (newRunPermissionChoices, livePermissionChoices). */
  choices: readonly PermissionMode[]
  /** What a choice is compared against for widening: the project's mode on the start page, the run's mode live. */
  baseline: PermissionMode
  /** True when `value` is the default (the start page shows Default or Changed). */
  isDefault: boolean
  /** The mode marked with `defaultLabel` in the list. */
  defaultMode?: PermissionMode
  defaultLabel?: string
  /** Text before the value on the chip, e.g. "Next message: " for an ended run. */
  prefix?: string
  /** Show the Default / Changed word on the chip. */
  showState?: boolean
  disabled?: boolean
  busy?: boolean
  onChoose: (mode: PermissionMode) => Promise<void> | void
  /** Extra lines at the foot of the popover (live: "Applies at the next idle point"). */
  footer?: ReactNode
}): ReactElement {
  const id = useId()
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  // Bypass is the danger tone, Unattended and Auto-accept edits the warning tone; always with an icon and the name too.
  const tone = permissionTone(inForce ?? value)
  const region = useTriggerAttrs({ 'data-default': isDefault ? 'true' : 'false', 'data-tone': tone })
  const { confirm, dialog } = useConfirm()
  const word = permissionChip(value)
  const title = permissionTitle(value)
  const pending = busy || working
  const focusTrigger = (): void => region.current?.querySelector<HTMLButtonElement>('[data-testid="run-permission-change"]')?.focus()

  // True from the choice until it is settled (the confirmation answered, the change applied): a second click, Enter or a
  // repeated key must not open a second dialog or send a second change. A ref, because state lags behind a key repeat.
  const inflight = useRef(false)

  const choose = async (mode: PermissionMode, close: () => void): Promise<void> => {
    if (disabled || pending || inflight.current) return
    // The current mode needs nothing, except re-applying the run's own mode to end a session grant.
    if (mode === value && !(inForce && inForce !== value)) {
      close()
      requestAnimationFrame(focusTrigger)
      return
    }
    inflight.current = true
    setError('')
    try {
      if (isWideningMode(baseline, mode)) {
        // The modal dismisses the popover; Cancel hands focus back to the chip.
        if (!(await confirm(wideningConfirmOptions(baseline, mode)))) {
          requestAnimationFrame(focusTrigger)
          return
        }
      }
      setWorking(true)
      try {
        await onChoose(mode)
        close()
        requestAnimationFrame(focusTrigger)
      } catch (e) {
        setError(e instanceof Error && e.message ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : 'The permission mode was not changed.')
      } finally {
        setWorking(false)
      }
    } finally {
      inflight.current = false
    }
  }

  // Arrow keys, Home and End only move focus (never apply): applying on focus would open a widening confirmation for every
  // mode the cursor passes.
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
    if (!keys.includes(event.key)) return
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
    if (!items.length) return
    event.preventDefault()
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : event.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length
    items[next].focus()
  }

  return (
    <>
      <span ref={region} className="run-setting run-setting--permission" aria-busy={pending || undefined}>
        <Popover
          placement="bottom-start"
          label="Permission mode for this run"
          triggerTestId="run-permission-change"
          testId="run-permission-picker"
          className="run-permission-picker"
          triggerClassName={tone ? `run-chip run-chip--${tone}` : 'run-chip'}
          triggerTitle={`${title} (${permissionWords(value).engine})${valueSuffix ? ` · ${valueSuffix}` : ''}: ${permissionModeHelp(value)}`}
          triggerLabel={`Permission: ${prefix}${word}, ${title}${valueSuffix ? `, ${valueSuffix}` : ''}${showState && !isDefault ? ', changed' : ''}`}
          trigger={
            <>
              <Icon icon={tone === 'danger' ? ShieldOff : tone ? ShieldAlert : Shield} size="xs" />
              {/* Same order as the model chip ("Model: Next message: …"): label, then the next-message prefix, then the value. */}
              <span className="run-chip__label">Permission:</span>
              {prefix && <span className="run-chip__prefix">{prefix}</span>}
              <span className="run-chip__value" data-testid="run-permission-current">
                {word}
              </span>
              {/* The grant is said by the tone, the icon, the title and the accessible name; no visible text widens the chip. */}
              {valueSuffix && (
                <span className="sr-only" data-testid="run-permission-session">
                  {' '}
                  · {valueSuffix}
                </span>
              )}
              {showState && !isDefault && <span className="run-chip__state">Changed</span>}
              <Icon icon={ChevronDown} size="xs" />
            </>
          }
          onOpenChange={(open) => {
            if (open) setError('')
          }}
        >
          {({ close }) => (
            <div className="run-popover-stack">
              {/* The Popover focuses the checked option first (data-popover-focus). */}
              <p className="run-popover-legend" id={`${id}-legend`}>
                What this run may do without asking
              </p>
              <div className="run-permission-list" role="menu" aria-labelledby={`${id}-legend`} onKeyDown={moveFocus}>
                {choices.map((mode) => {
                  const checked = mode === value
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="menuitemradio"
                      aria-checked={checked}
                      aria-label={defaultMode === mode ? `${permissionTitle(mode)}, ${defaultLabel}` : permissionTitle(mode)}
                      aria-describedby={`${id}-${mode}-help`}
                      aria-disabled={pending || undefined}
                      disabled={disabled}
                      tabIndex={checked ? 0 : -1}
                      data-popover-focus={checked ? 'true' : undefined}
                      className="run-permission-option"
                      data-tone={permissionTone(mode) ?? undefined}
                      data-testid="run-permission-choice"
                      value={mode}
                      onKeyDown={(event) => {
                        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
                      }}
                      onClick={() => void choose(mode, close)}
                    >
                      <span className="run-permission-option__mark" aria-hidden="true">
                        {checked ? '●' : ''}
                      </span>
                      <span>
                        <span className="run-permission-option__name">
                          {/* Never colour alone: a permissive mode also carries the warning icon, as the chip does. */}
                          {permissionTone(mode) && (
                            <span className="run-permission-option__icon" data-testid="run-permission-option-icon">
                              <Icon icon={mode === 'bypassPermissions' ? ShieldOff : ShieldAlert} size="xs" />
                            </span>
                          )}
                          {permissionTitle(mode)}
                          {defaultMode === mode && <span className="run-permission-option__tag"> · {defaultLabel}</span>}
                        </span>
                        <span className="run-permission-option__help" id={`${id}-${mode}-help`}>
                          {permissionModeHelp(mode)} Mode name: {permissionWords(mode).engine}.
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
              {footer}
            </div>
          )}
        </Popover>
      </span>
      <NoteSlot>
        {error && (
          <p className="run-settings-note run-settings-note--warn" role="alert" data-testid="run-permission-error">
            {error}
          </p>
        )}
        {dialog}
      </NoteSlot>
    </>
  )
}
