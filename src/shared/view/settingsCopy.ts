import type { PermissionMode } from '@shared/types'

/**
 * Label, one-line description and optional long rationale for the settings that exist on both settings pages (the
 * project's own value and the App settings default for new projects). Both pages read from this table so the wording
 * is identical. Rules: `description` is at most 12 words and never names internal tools (set_plan, ask_user,
 * mark_blocked); a row whose label already says it all has none; anything longer goes in `more`, which `SettingRow`
 * shows behind "Learn more". The permission-mode row shows the selected mode's own sentence instead of a description.
 */
export interface SettingCopy {
  label: string
  description?: string
  /** Long explanation, shown behind a "Learn more" disclosure. */
  more?: string
  /** Replaces `description` while the control is disabled: the reason it cannot be changed. */
  disabled?: string
}

export const SETTINGS_COPY = {
  permissionMode: {
    label: 'Permission mode',
    more: "Unattended lets the model's safety check decide each call and asks only when unsure. Saved rules never ask. Other modes show approval cards."
  },
  costCap: {
    label: 'Estimated-cost cap per run',
    description: 'Stops a run above this USD cost. Blank: no cap.',
    more: 'Measured at API prices. On a subscription this is a safety cap, not money you are billed.'
  },
  keepRuns: {
    label: 'Runs to keep',
    description: 'Older finished runs are deleted.',
    more: 'Cleanup happens when a run ends. Runs still in progress are never deleted.'
  },
  isolateWriters: {
    label: 'Isolate writers in worktrees',
    description: 'Writers work in their own git copy.',
    more: 'A finished report’s changes are committed and merged into the main checkout. Conflicts go back to the orchestrator. Needs git.'
  },
  /** Legacy row only (Runs pane, shown while autoContinue is false); see config-review spec 4.2. */
  autoContinue: {
    label: 'Keep going until the plan is complete',
    description: 'Re-prompts when plan steps remain.',
    more: 'Not while reports run, a card waits or the run is stopping. Stops for real decisions and after you interrupt, until you reply.'
  },
  maxAutoContinues: {
    label: 'Max automatic continues per run',
    description: 'Stops nudging a run after this many.'
  },
  planGuard: {
    label: 'Plan guard',
    description: 'Standard tier past 80% of the weekly window.'
  },
  windowShare: {
    label: 'Stop at a share of the five-hour window (%)',
    description: 'Stops a run above this share.'
  },
  maxSubagentDepth: {
    label: 'Max subagent depth',
    description: '1: reports cannot create subagents.'
  },
  maxConcurrentSubagents: {
    label: 'Max concurrent subagents',
    description: 'Reports that may run at once.'
  },
  reviewMerges: {
    label: "Review each report's changes before merge",
    description: 'You merge, hold or discard each diff.',
    /** Shown while worktree isolation is off (the switch is disabled). */
    disabled: 'Needs worktree isolation (above).'
  },
  runMessaging: {
    label: 'Let runs message each other',
    description: 'Orchestrators can exchange short notes.'
  },
  showThinking: {
    label: "Show the agents' thinking in the conversation",
    description: 'Display only. Runs work the same either way.'
  },
  teamAssistant: {
    label: 'Team assistant'
  }
} as const satisfies Record<string, SettingCopy>

export type SettingCopyKey = keyof typeof SETTINGS_COPY

/** Connection names as shown in the project picker, the Connections pane and the connection lines. */
/** Display names of the fixed connections; a proxy is named by its record (connectionLabel.ts), so an unknown id has no entry. */
export const CONNECTION_NAME: Readonly<Record<string, string>> = { anthropic: 'Anthropic', openai: 'OpenAI', litellm: 'LiteLLM' }


/**
 * Plan guard line on a subscription project's Limits pane (planGuardOf; config-review spec 4.3). It says only what
 * runs: automatic and on move deep/top reports to the everyday tier near the weekly limit, a run that reaches a plan
 * limit pauses until the window resets, and a five-hour stop happens only with the plan window share set (`maxWindowShare`).
 */
export const PLAN_GUARD_LINE = {
  auto: 'Plan guard: automatic. Uses the everyday tier past 80% of your weekly window.',
  on: 'Plan guard: on. Uses the everyday tier past 80% of your weekly window.',
  off: 'Plan guard: off.'
} as const

/** The plan-limit sentence every mode shares (RunManager pauses a usage-limited run and resumes it at the reset). */
export const PLAN_LIMIT_PAUSE = 'A run that reaches a plan limit pauses until it resets.'

/** The whole Limits line: the guard mode, the plan-limit pause, and the five-hour share only when it is set. */
export function planGuardLine(mode: keyof typeof PLAN_GUARD_LINE, maxWindowShare?: number): string {
  const share =
    typeof maxWindowShare === 'number' && Number.isFinite(maxWindowShare) && maxWindowShare > 0 ? Math.min(100, Math.round(maxWindowShare)) : null
  return [PLAN_GUARD_LINE[mode], PLAN_LIMIT_PAUSE, share !== null ? `Stops at ${share}% of the five-hour window.` : ''].filter(Boolean).join(' ')
}

/**
 * Short permission-mode names for both settings pages (App General's default and the project's mode select) and the
 * approval card copy; the chosen mode's trade-off sentence shows beside the select.
 */
export const PERMISSION_MODE_SHORT: Record<PermissionMode, string> = {
  auto: 'Unattended',
  acceptEdits: 'Auto-accept edits',
  default: 'Ask for everything risky',
  dontAsk: 'Never ask',
  plan: 'Plan only',
  bypassPermissions: 'Bypass all prompts'
}

/** Team assistant select (Runs pane): option labels and the selected option's description. */
export const TEAM_ASSISTANT_COPY = {
  off: { label: 'Off', description: 'Never looks for missing tools or skills.' },
  free: { label: 'Free checks', description: 'Checks your runs without the model.' },
  ai: { label: 'AI suggestions', description: 'Also asks the model; sends the names of found tools and skills.' }
} as const

/** Worktree isolation row description by its automatic state (Branches pane). */
export const ISOLATE_WRITERS_STATE = {
  auto: 'Automatic: git repository found.',
  noGit: 'Off: not a git repository.',
  off: 'Off for this project.',
  /** An engagement that opted in (Project.isolateWriters === true). */
  engagementOn: 'On for this engagement: writers work in separate git copies of the working folder.',
  /** The stored value is on but the folder is not a git repository: say both, never show "Off". */
  engagementOnNoGit: 'On for this engagement, but the folder is not a git repository, so writers work in it directly.'
} as const

/** Run messaging row description by kind: engagements start with it off. */
export const RUN_MESSAGING_ENGAGEMENT_DESCRIPTION = 'Off by default for engagements.'

/** Project settings > General kind line: "Kind: Engagement" / "Kind: Code project". */
export function projectKindLine(kind: 'code' | 'engagement'): string {
  return `Kind: ${kind === 'engagement' ? 'Engagement' : 'Code project'}`
}

/** Saved rules panel: where the rules live (M8: no file path for the app location). */
export function rulesSavedIn(location: 'folder' | 'app'): string {
  return location === 'app' ? 'Saved in OrgAI for this project.' : 'Saved in .claude/settings.local.json in the project folder.'
}

/** Rule examples and the input placeholder, by where the rules live (engagements lose the developer flavour). */
export function ruleExamples(location: 'folder' | 'app'): string[] {
  return location === 'app'
    ? ['WebSearch', 'WebFetch', 'mcp__<your server>']
    : ['Bash(npm test:*)', 'Bash(npm test *)', 'Bash(git status)', 'WebSearch', 'mcp__github']
}
export function rulePlaceholder(location: 'folder' | 'app'): string {
  return location === 'app' ? 'WebSearch' : 'Bash(npm test:*)'
}

/** Maintenance pane line for an engagement (nothing is written to the working folder). */
export const MAINTENANCE_ENGAGEMENT_LINE = 'OrgAI keeps its notes for this engagement in its own data folder. Nothing is written to your working folder.'
