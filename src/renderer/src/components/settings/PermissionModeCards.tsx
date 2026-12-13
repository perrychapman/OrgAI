import type { ReactElement, ReactNode } from 'react'
import { useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { PermissionMode } from '@shared/types'
import { PERMISSION_MODE_SHORT } from '../../lib/settingsCopy'
import { PERMISSION_MODE_ORDER, PERMISSION_TITLE, RECOMMENDED_PERMISSION_MODE } from '../../lib/permissionWords'
import { PERMISSION_MODE_TRADEOFF } from '../../lib/permissionCopy'
import { useConfirm } from '../ui/ConfirmDialog'
import { Chip } from '../ui/Chip'
import { buttonClass } from '../ui/Button'
import { SettingRow } from '../ui/SettingRow'
import { tileClass } from '../ui/Tile'
import { ProjectCard } from './ProjectCard'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import { PROJECT_SETTINGS_SECTIONS } from '../../lib/settingsTarget'

/** The three modes shown as cards; the rest sit under "More options". Order: most prompts first (lib/permissionWords PERMISSION_MODE_ORDER, also General's select). */
export const PRIMARY_MODES: readonly PermissionMode[] = PERMISSION_MODE_ORDER.slice(0, 3)
export const MORE_MODES: readonly PermissionMode[] = PERMISSION_MODE_ORDER.slice(3)

/**
 * Plain-language card titles (ui-overhaul Settings board). The exact mode name (PERMISSION_MODE_SHORT, the name run
 * chips, cards and the CLI use) stays visible under each title, so the two never compete.
 */
export const MODE_TITLE: Record<PermissionMode, string> = PERMISSION_TITLE

export type Outcome = 'ask' | 'askSafe' | 'go' | 'goOrCheck' | 'check' | 'never' | 'none' | 'readOnly' | 'unchecked'
export const OUTCOME_LABEL: Record<Outcome, string> = {
  ask: 'Asks first',
  askSafe: 'Asks, except known-safe reads',
  go: 'Goes ahead',
  goOrCheck: 'Goes ahead, or the safety check decides',
  check: 'Safety check decides',
  never: 'Never asks',
  none: 'Not done',
  readOnly: 'Read-only commands only',
  unchecked: 'Goes ahead, unchecked'
}

export const MODE_ACTIONS = ['Edit files in the project', 'Run a command', 'Edit files outside the allowed folders'] as const

/**
 * What happens in each mode on every provider (provider-neutral wording; checked against claude.ts
 * claudePermissionMode, codexProtocol.ts policyFor and docs/agent-notes/permissions.md). Where providers differ the
 * cell says the weaker guarantee: Codex runs known-safe read commands without asking in the asking modes, runs
 * in-project work in its sandbox under Unattended and Never ask, and allows read-only commands in Plan only.
 */
export const MODE_EFFECTS: Record<PermissionMode, readonly [Outcome, Outcome, Outcome]> = {
  default: ['ask', 'askSafe', 'ask'],
  acceptEdits: ['go', 'askSafe', 'ask'],
  auto: ['goOrCheck', 'check', 'check'],
  dontAsk: ['never', 'never', 'never'],
  plan: ['none', 'readOnly', 'none'],
  bypassPermissions: ['unchecked', 'unchecked', 'unchecked']
}

/** One line under the table for modes whose cells need it. */
const MODE_FOOT: Partial<Record<PermissionMode, string>> = {
  dontAsk: 'Anything that would need your approval is refused. Some providers still run work inside the project in a sandbox.'
}

function ModeTile({
  mode,
  current,
  chosen,
  name,
  recommended,
  onPick,
  onFocusMode
}: {
  mode: PermissionMode
  /** The saved mode ("Current"). */
  current: PermissionMode
  /** The checked radio: the saved mode, or the one arrowed to and not yet saved. */
  chosen: PermissionMode
  name: string
  recommended?: boolean
  onPick: (m: PermissionMode) => void
  onFocusMode: (m: PermissionMode) => void
}): ReactElement {
  const on = mode === current
  const danger = mode === 'bypassPermissions'
  const id = useId()
  const cls = tileClass({ selected: on, className: `pmode-tile${mode === chosen && !on ? ' is-pending' : ''}${danger ? ' is-danger' : ''}` })
  return (
    // One name per mode (the title the run selector and every chip use). The exact mode name that the CLI and older run records
    // use is a tooltip only, never a second line that reads as another mode (Settings review M3).
    <label className={cls} data-testid="permission-mode-card" data-mode={mode} title={`Exact mode name: ${PERMISSION_MODE_SHORT[mode]}`}>
      <input
        type="radio"
        className="pmode-input"
        name={name}
        value={mode}
        checked={mode === chosen}
        aria-labelledby={`${id}-t`}
        aria-describedby={recommended || on || danger ? `${id}-g ${id}-d` : `${id}-d`}
        // Arrow keys move the checked radio (native radio group behaviour) without saving: the pick waits for Enter,
        // Space; Escape or leaving the group drops the preview. A pointer click (detail > 0) saves at once, as before.
        onChange={() => onFocusMode(mode)}
        onClick={(e) => {
          if (e.detail > 0) onPick(mode)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onPick(mode)
          }
        }}
      />
      <span className="pmode-title" id={`${id}-t`}>
        {MODE_TITLE[mode]}
      </span>
      {(recommended || on || danger) && (
        <span className="ui-line pmode-tags" id={`${id}-g`}>
          {recommended && (
            <Chip as="span" data-testid="permission-mode-recommended">
              Recommended
            </Chip>
          )}
          {on && (
            <Chip as="span" tone="accent" data-testid="permission-mode-current">
              Current
            </Chip>
          )}
          {danger && <span className="pmode-danger">Dangerous: only for throwaway folders</span>}
        </span>
      )}
      <span id={`${id}-d`} className="pmode-desc" data-testid={on ? 'permission-mode-tradeoff' : undefined}>
        {PERMISSION_MODE_TRADEOFF[mode]}
      </span>
    </label>
  )
}

/**
 * Permissions > "How much the team asks you" and "In this mode" (ProjectSettings.md 3.3): the permission mode as a native
 * radio group of tiles, three in view and the rest behind "More options" (open when one of them is chosen), then a card
 * with what the chosen mode does with three common actions. Picking a tile saves through `onChange`; Skip all checks
 * asks for confirmation first, so arrowing through the group never lands on it silently. `notes` are the first card's
 * plain lines under the tiles (app default, where rules apply, Learn more).
 */
export function PermissionModeCards({
  mode,
  onChange,
  label,
  projectName,
  notes
}: {
  mode: PermissionMode
  onChange: (m: PermissionMode) => void
  label: string
  projectName: string
  notes?: ReactNode
}): ReactElement {
  const name = useId()
  const groupId = useId()
  const moreId = useId()
  const inMore = MORE_MODES.includes(mode)
  const [moreOpen, setMoreOpen] = useState(inMore)
  const { confirm, dialog } = useConfirm()
  // A mode arrowed to but not saved yet; cleared when it is saved, cancelled or the saved mode changes.
  const [pending, setPending] = useState<PermissionMode | null>(null)
  const [seenMode, setSeenMode] = useState(mode)
  if (seenMode !== mode) {
    setSeenMode(mode)
    setPending(null)
  }
  const chosen = pending ?? mode
  const showMore = moreOpen || inMore
  const effects = MODE_EFFECTS[chosen]
  const pick = async (m: PermissionMode): Promise<void> => {
    if (m === mode) {
      setPending(null)
      return
    }
    if (m === 'bypassPermissions') {
      const ok = await confirm({
        title: 'Skip all checks for this project?',
        body: `New runs in ${projectName} will edit files and run commands with no prompts and no checks. Use this only for a throwaway folder.`,
        confirmLabel: 'Skip all checks',
        cancelLabel: 'Keep current',
        danger: true,
        confirmTestId: 'permission-bypass-confirm'
      })
      if (!ok) {
        setPending(null)
        return
      }
    }
    setPending(null)
    onChange(m)
  }
  const onFocusMode = (m: PermissionMode): void => setPending(m === mode ? null : m)
  const tile = (m: PermissionMode): ReactElement => (
    <ModeTile key={m} mode={m} current={mode} chosen={chosen} name={name} recommended={m === RECOMMENDED_PERMISSION_MODE} onPick={(x) => void pick(x)} onFocusMode={onFocusMode} />
  )
  return (
    <>
      <ProjectCard
        id={PROJECT_SETTINGS_SECTIONS.permissions}
        title="How much the team asks you"
        action={<span className="settings-head-note">applies to new runs</span>}
        testId="permission-mode-section"
      >
        <div className="pmode-group">
          <div
            id={groupId}
            className="pmode-radios"
            role="radiogroup"
            aria-label={label}
            data-testid="permission-mode-cards"
            // Escape, or focus leaving the group, drops a mode arrowed to but not saved: arrowing never lands on a wider mode.
            onKeyDown={(e) => {
              if (e.key === 'Escape' && pending) setPending(null)
            }}
            onBlur={(e) => {
              if (pending && !e.currentTarget.contains(e.relatedTarget as Node | null)) setPending(null)
            }}
          >
            <div className="ui-auto pmode-tiles">{PRIMARY_MODES.map(tile)}</div>
            {showMore && (
              <div id={moreId} className="ui-auto pmode-tiles">
                {MORE_MODES.map(tile)}
              </div>
            )}
          </div>
          {/* After the group (a button is not allowed inside a radiogroup); it controls the extra tiles. */}
          {!inMore && (
            <button
              type="button"
              className={buttonClass('ghost', 'sm', 'pmode-more')}
              aria-expanded={showMore}
              aria-controls={moreId}
              data-testid="permission-mode-more"
              onClick={() => {
                // Folding the extra modes away drops a preview of one of them, so no hidden mode stays "not saved".
                if (showMore && pending && MORE_MODES.includes(pending)) setPending(null)
                setMoreOpen((o) => !o)
              }}
            >
              <ChevronRight className="pmode-more-chevron" size={14} aria-hidden="true" />
              {showMore ? 'Fewer options' : 'More options: never ask, plan only, skip all checks'}
            </button>
          )}
        </div>
        {pending && (
          <p className="settings-block-line pmode-pending" data-testid="permission-mode-pending">
            {MODE_TITLE[pending]} is not saved. Press Enter to use it, Escape to drop it.
          </p>
        )}
        {notes}
      </ProjectCard>
      <SettingsRowsCard
        id="settings-section-mode-effects"
        title="In this mode"
        testId="permission-mode-effects"
        hint={pending ? `What would happen with ${PERMISSION_TITLE[chosen]} (not saved)` : undefined}
      >
        {MODE_ACTIONS.map((a, i) => (
          <SettingRow
            key={a}
            title={a}
            control={
              <span className={`pmode-outcome is-${effects[i]}`} data-testid="permission-mode-outcome" data-outcome={effects[i]}>
                {OUTCOME_LABEL[effects[i]]}
              </span>
            }
          />
        ))}
        {MODE_FOOT[chosen] && <p className="settings-block-hint">{MODE_FOOT[chosen]}</p>}
        <p className="sr-only" role="status" aria-live="polite">
          {`${PERMISSION_TITLE[chosen]}${pending ? ', not saved, press Enter to use it' : ''}: ${MODE_ACTIONS.map((a, i) => `${a.toLowerCase()}, ${OUTCOME_LABEL[effects[i]].toLowerCase()}`).join('; ')}.`}
        </p>
      </SettingsRowsCard>
      {dialog}
    </>
  )
}

