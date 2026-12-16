import type { PermissionMode } from '@shared/types'
import { PERMISSION_MODE_SHORT } from './settingsCopy'
import { PERMISSION_MODE_TRADEOFF } from './permissionCopy'

/**
 * One plain name per permission mode, for every screen in the renderer that names a mode in a card, step or chip
 * (UI overhaul decision 8). The title is what the user reads first; `engine` is the exact mode name (the name the CLI,
 * the Settings select and older run records use) and is shown only as secondary text. The description is the shared
 * one-line trade-off (permissionCopy), which is checked against both providers; this file renames and never re-describes.
 */
export const PERMISSION_TITLE: Record<PermissionMode, string> = {
  default: 'Ask before risky actions',
  acceptEdits: 'Edit freely, ask for commands',
  auto: 'Go ahead within the rules',
  dontAsk: 'Never ask',
  plan: 'Plan only',
  bypassPermissions: 'Skip all checks'
}

/** Every mode in the order the Permissions pane lists them (most prompts first); General's select uses the same order. */
export const PERMISSION_MODE_ORDER: readonly PermissionMode[] = ['default', 'acceptEdits', 'auto', 'dontAsk', 'plan', 'bypassPermissions']

/*
 * There is no shorter "chip word" per mode (the run view's dock used to show Ask, Edits, Auto, Strict, Plan, Bypass beside
 * a menu that said "Go ahead within the rules" for Auto: walk M2). A chip and its menu say the same title; a narrow chip
 * truncates the title with an ellipsis and the full text stays in its tooltip and accessible name.
 */

/** The mode the Permissions page and first launch mark "Recommended": the app's default for a new code project. */
export const RECOMMENDED_PERMISSION_MODE: PermissionMode = 'auto'

export interface PermissionWords {
  title: string
  description: string
  /** The exact mode name, as secondary text. */
  engine: string
}

export function permissionWords(mode: PermissionMode): PermissionWords {
  return { title: PERMISSION_TITLE[mode], description: PERMISSION_MODE_TRADEOFF[mode], engine: PERMISSION_MODE_SHORT[mode] }
}

export function permissionTitle(mode: PermissionMode): string {
  return PERMISSION_TITLE[mode]
}
