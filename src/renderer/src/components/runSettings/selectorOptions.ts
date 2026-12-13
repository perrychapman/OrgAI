import type { LucideIcon } from 'lucide-react'
import { Shield, ShieldAlert, ShieldOff } from 'lucide-react'
import type { Effort, PermissionMode, PlanningMode, ProviderId, StaffingGoal } from '@shared/types'
import { PLANNING_MODES } from '@shared/types'
import type { SelectorGroup } from '../ui/Selector'
import { EFFORT_LABEL, EFFORT_UNSET_LABEL, PLANNING_HELP, PLANNING_LABEL, effortChoices, permissionModeHelp, permissionTone } from '../../lib/runSettings'
import { permissionTitle } from '../../lib/permissionWords'
import { GOAL_OPTIONS } from '../../lib/runGoal'

/**
 * The option lists of the run settings selectors (F7), pure so a test can read them. Every label is plain text from the
 * code's own vocabularies (lib/runSettings, lib/permissionWords); nothing here takes text from a run or a model.
 */

/** The trigger's value text and the default pick: "" is the Model default option (no effort set). */
export const EFFORT_DEFAULT_VALUE = ''

/**
 * Effort options, least first. `offerUnset` adds "Model default" in front (the start page, when the project's root role
 * sets no effort: the pick then maps to null). A project default level is marked, so choosing it is choosing the default.
 * The live selector offers concrete levels only: main refuses "no effort" mid-session (F5 A2).
 */
export function effortGroups(opts: { adapter: ProviderId | null | undefined; defaultEffort?: Effort; offerUnset: boolean; currentUnset?: boolean }): SelectorGroup[] {
  const levels = effortChoices(opts.adapter).map((e) => ({
    value: e,
    label: EFFORT_LABEL[e],
    description: e === opts.defaultEffort ? 'Project default' : undefined
  }))
  // `currentUnset` (the live selector while no level is set): "Model default" is the current state, shown but never choosable.
  const unset = opts.offerUnset
    ? [{ value: EFFORT_DEFAULT_VALUE, label: EFFORT_UNSET_LABEL, description: 'The model decides how hard to think.' }]
    : opts.currentUnset
      ? [{ value: EFFORT_DEFAULT_VALUE, label: EFFORT_UNSET_LABEL, description: 'Current. Pick a level to change it.', disabled: true }]
      : []
  return [{ options: [...unset, ...levels] }]
}

/** The glyph in front of a permission mode: a shield, and a warning or crossed shield for a mode that asks less (never colour alone). */
export function permissionIcon(mode: PermissionMode): LucideIcon {
  const tone = permissionTone(mode)
  return tone === 'danger' ? ShieldOff : tone ? ShieldAlert : Shield
}

/**
 * The one-line description of a permission option: the trade-off only. The exact mode name (Unattended, Strict ...) is a
 * second name for the same mode, so it is not printed in the menu (walk M2); it stays in the trigger's tooltip and name.
 */
export function permissionOptionDescription(mode: PermissionMode): string {
  return permissionModeHelp(mode)
}

/** Permission options in the order given: the full title, the project's mode marked, an icon and tone for a permissive mode. */
export function permissionGroups(choices: readonly PermissionMode[], defaultMode: PermissionMode | undefined, defaultLabel: string): SelectorGroup[] {
  return [
    {
      options: choices.map((mode) => {
        const tone = permissionTone(mode)
        return {
          value: mode,
          label: defaultMode === mode ? `${permissionTitle(mode)} · ${defaultLabel}` : permissionTitle(mode),
          description: permissionOptionDescription(mode),
          testId: 'run-permission-choice',
          icon: permissionIcon(mode),
          tone: tone ?? undefined
        }
      })
    }
  ]
}

/** The three planning choices with their help as the description. */
export function planningGroups(): SelectorGroup[] {
  return [{ options: PLANNING_MODES.map((m: PlanningMode) => ({ value: m, label: PLANNING_LABEL[m], description: PLANNING_HELP[m] })) }]
}

/** The goal choices with their help as the description. */
export function goalGroups(): SelectorGroup[] {
  return [{ options: GOAL_OPTIONS.map((g: { value: StaffingGoal; label: string; title: string }) => ({ value: g.value, label: g.label, description: g.title })) }]
}
