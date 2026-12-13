import type { ReactElement, ReactNode } from 'react'
import { useRef, useState } from 'react'
import type { PermissionMode } from '@shared/types'
import { useTriggerAttrs } from './triggerAttrs'
import { Selector } from '../ui/Selector'
import { useSettingsBar } from '../ui/SettingsBar'
import { useConfirm } from '../ui/ConfirmDialog'
import { NoteSlot } from './RunSettingsRow'
import { permissionGroups, permissionIcon } from './selectorOptions'
import { isWideningMode, permissionModeHelp, permissionTone, wideningConfirmOptions } from '../../lib/runSettings'
import { permissionChip, permissionTitle, permissionWords } from '../../lib/permissionWords'
import { cleanIpcError } from '../../lib/ipcError'
import '../../styles/run-selectors.css'

/**
 * The text a permissions trigger shows. The full title ("Edit freely, ask for commands") where there is room (the start bar);
 * the one-word name (Ask, Edits, Auto, Strict, Plan, Bypass) in the dock, which is about 290 px beside the canvas at 1024 px
 * with Model, Effort, Permissions and Goal to fit. The trigger's title and accessible name carry the full title either way,
 * and the options list it, so nothing is hidden.
 */
export function permissionValueText(mode: PermissionMode, dock: boolean): string {
  return dock ? permissionChip(mode) : permissionTitle(mode)
}

/** The start page's footer lines: where the shown mode comes from. */
export const PERMISSION_FOOT_DEFAULT = 'From this project’s settings.'
export const PERMISSION_FOOT_CHANGED = 'Changed for this run only.'

/**
 * The permissions selector and its menu, shared by the New run page (a draft) and the live composer (the run's mode).
 *
 * - The trigger shows the label and the mode's full title (permissionTitle: "Ask before risky actions"); in the narrow
 *   dock it is compact: a shield icon and the one word (permissionValueText). The full title, the exact mode name and the help line are in the
 *   trigger's title and accessible name and in each option.
 * - The menu is the shared Selector listbox: arrows, Home and End move focus only (a widening is never opened by passing
 *   over it), Enter or Space on an option applies it and closes the menu; there is no staged choice and no apply button.
 *   Escape closes without a change.
 * - A mode that asks less than `baseline` (isWideningMode) is confirmed first, naming what stops asking (danger for
 *   Bypass), exactly once however the choice is made (click, Enter, Space, key repeat, double click: `inflight`).
 *   Cancel keeps the old value and returns focus to the trigger. A narrower mode applies at once.
 * - A permissive current mode shows a tone (warning; danger for Bypass), always with the mode's words (never colour
 *   alone) and, in the compact dock trigger and in the menu, a warning shield. An untouched default keeps its tone but shows no "Changed" word; only a picked change does.
 * - `onChoose` may be async (the live run's runs:setPermissionMode). A refusal or failure stays visible beside the
 *   selector (always in the NoteSlot below it, on the live bar on its notes line). The menu has already closed when the
 *   choice is made, so the note is the only place the error shows.
 * - A key repeat (holding Enter or Space) never chooses an option (the Selector's own guard): holding Enter on the trigger
 *   opens the menu and the repeats would otherwise re-apply the checked mode and silently end a session grant.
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
  /** The session's accept-edits grant ("edits accepted this session"): in the trigger's title and name, not its visible text. */
  valueSuffix?: string
  /**
   * The mode actually in force when it asks less than `value` (Accept edits under a session grant): sets the tone, and
   * re-applying `value` is allowed because a mode below Accept edits ends the grant.
   */
  inForce?: PermissionMode
  /** The mode shown on the trigger. */
  value: PermissionMode
  /** The modes offered (newRunPermissionChoices, livePermissionChoices). */
  choices: readonly PermissionMode[]
  /** What a choice is compared against for widening: the project's mode on the start page, the run's mode live. */
  baseline: PermissionMode
  /** True when `value` is the default (the start page shows Changed otherwise). */
  isDefault: boolean
  /** The mode marked with `defaultLabel` in the list. */
  defaultMode?: PermissionMode
  defaultLabel?: string
  /** Text before the value on the trigger, e.g. "Next message: " for an ended run. */
  prefix?: string
  /** Show the Changed word on the trigger. */
  showState?: boolean
  disabled?: boolean
  busy?: boolean
  onChoose: (mode: PermissionMode) => Promise<void> | void
  /** The line at the foot of the menu (live: "Applies at the next idle point"). Default on the start page: where the mode comes from. */
  footer?: ReactNode
}): ReactElement {
  const { dock } = useSettingsBar()
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  // Bypass is the danger tone, Unattended and Auto-accept edits the warning tone; always with an icon and the name too.
  const tone = permissionTone(inForce ?? value)
  const region = useTriggerAttrs({ 'data-default': isDefault ? 'true' : 'false', 'data-tone': tone })
  const { confirm, dialog } = useConfirm()
  const title = permissionTitle(value)
  const engine = permissionWords(value).engine
  const pending = busy || working
  const focusTrigger = (): void => region.current?.querySelector<HTMLButtonElement>('[data-testid="run-permission-change"]')?.focus()

  // True from the choice until it is settled (the confirmation answered, the change applied): a second click, Enter or a
  // repeated key must not open a second dialog or send a second change. A ref, because state lags behind a key repeat.
  const inflight = useRef(false)

  const choose = async (mode: PermissionMode): Promise<void> => {
    if (disabled || pending || inflight.current) return
    // The current mode needs nothing, except re-applying the run's own mode to end a session grant.
    if (mode === value && !(inForce && inForce !== value)) {
      requestAnimationFrame(focusTrigger)
      return
    }
    inflight.current = true
    setError('')
    try {
      if (isWideningMode(baseline, mode)) {
        // The menu has closed; Cancel hands focus back to the trigger.
        if (!(await confirm(wideningConfirmOptions(baseline, mode)))) {
          requestAnimationFrame(focusTrigger)
          return
        }
      }
      setWorking(true)
      try {
        await onChoose(mode)
        requestAnimationFrame(focusTrigger)
      } catch (e) {
        setError(cleanIpcError(e, 'The permission mode was not changed.'))
        requestAnimationFrame(focusTrigger)
      } finally {
        setWorking(false)
      }
    } finally {
      inflight.current = false
    }
  }

  const suffix = valueSuffix ? ` · ${valueSuffix}` : ''
  const changed = showState && !isDefault
  return (
    <>
      <span ref={region} className="run-setting run-setting--permission" aria-busy={pending || undefined}>
        <Selector
          label="Permissions"
          icon={permissionIcon(inForce ?? value)}
          compact={dock}
          value={value}
          valueLabel={`${prefix}${permissionValueText(value, dock)}`}
          valueTestId="run-permission-current"
          note={changed ? 'Changed' : undefined}
          name={`Permissions: ${prefix}${title}, mode name ${engine}${valueSuffix ? `, ${valueSuffix}` : ''}${changed ? ', changed' : ''}`}
          title={`${title} (${engine})${suffix}: ${permissionModeHelp(value)}`}
          testId="run-permission-change"
          menuTestId="run-permission-picker"
          disabled={disabled}
          groups={permissionGroups(choices, defaultMode, defaultLabel)}
          footer={footer ?? (isDefault ? PERMISSION_FOOT_DEFAULT : PERMISSION_FOOT_CHANGED)}
          onOpenChange={(open) => {
            if (open) setError('')
          }}
          onChange={(mode) => void choose(mode as PermissionMode)}
        />
        {/* The session grant is said by the tone, the icon, the trigger's title and its accessible name; no visible text widens it. */}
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
