import type { ConnectionInfo, PermissionMode, ProjectKind } from '@shared/types'
import { permissionWords, RECOMMENDED_PERMISSION_MODE } from './permissionWords'

/** First launch (ui-overhaul Welcome board): the steps before the start choice. 'start' is the choice and form itself. */
export type WelcomeStage = 1 | 2 | 3 | 'start'
export type WorkKind = ProjectKind | 'chat'

/** Set once setup is finished or skipped; the next first launch opens on the start choice. Renderer-only memory. */
export const WELCOME_DONE_KEY = 'orgai.welcome.done'

type Store = Pick<Storage, 'getItem' | 'setItem'> | null
const storage = (): Store => {
  try {
    return window.localStorage
  } catch {
    return null
  }
}
export function readWelcomeDone(s: Store = storage()): boolean {
  try {
    return s?.getItem(WELCOME_DONE_KEY) === '1'
  } catch {
    return false
  }
}
export function writeWelcomeDone(s: Store = storage()): void {
  try {
    s?.setItem(WELCOME_DONE_KEY, '1')
  } catch {
    /* storage unavailable: setup shows again next time */
  }
}

/** Setup remains optional while providers load or when sign-in is unavailable. */
export function welcomeContinueLabel(list: readonly ConnectionInfo[] | null, mock: boolean): string {
  return mock || list?.some((c) => c.status.state === 'connected') ? 'Continue' : 'Continue without connecting'
}

export interface AskOption {
  mode: PermissionMode
  name: string
  sub: string
  /** The exact mode name, shown as secondary text. */
  engine: string
  /** Marked "Recommended": only the mode the Permissions page marks too (the app's default for new projects). */
  recommended: boolean
}

/** Step 3's choices: three real permission modes, most careful first. Names and lines come from lib/permissionWords. */
export const ASK_OPTIONS: readonly AskOption[] = (['default', 'acceptEdits', 'auto'] as const).map((mode) => {
  const w = permissionWords(mode)
  return { mode, name: w.title, sub: w.description, engine: w.engine, recommended: mode === RECOMMENDED_PERMISSION_MODE }
})

/** The option to preselect for a saved mode; a mode outside the three keeps no preselection. */
export function askChoiceFor(mode: PermissionMode | undefined): PermissionMode | null {
  return ASK_OPTIONS.some((o) => o.mode === mode) ? (mode as PermissionMode) : null
}

export const WORK_OPTIONS: readonly { kind: WorkKind; name: string; sub: string }[] = [
  { kind: 'code', name: 'Software in a repository', sub: 'A team that writes, reviews and tests code.' },
  { kind: 'engagement', name: 'Work that is not code', sub: 'A team that researches and writes.' },
  { kind: 'chat', name: 'Just look around', sub: 'Start with Chat. No project yet.' }
]

export const STAGE_TITLES: Record<1 | 2 | 3, { label: string; title: string; sub: string; foot: string }> = {
  1: {
    label: 'Connect an AI',
    title: 'Connect the AI your teams will use',
    sub: 'Connect Anthropic or OpenAI, or add a LiteLLM or OpenAI-compatible proxy.',
    foot: 'Connect as many providers as you need. Open a connected provider’s settings to make it the default.'
  },
  2: {
    label: 'Your first work',
    title: 'What will you work on first?',
    sub: 'This sets your first team. You can add the other kind later.',
    foot: 'Your files stay on this computer.'
  },
  3: {
    label: 'How much to ask',
    title: 'How much should the team ask you?',
    sub: 'The default for new projects. Change it per project later.',
    foot: 'A team never leaves the folders you gave it.'
  }
}

/** Where Next goes. Chat skips the asking step: it has no project to apply a default to yet. */
export function nextStage(stage: 1 | 2 | 3, work: WorkKind): WelcomeStage {
  if (stage === 1) return 2
  if (stage === 2) return work === 'chat' ? 'start' : 3
  return 'start'
}
export function prevStage(stage: 2 | 3): 1 | 2 {
  return stage === 3 ? 2 : 1
}
