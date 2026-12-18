import { app, BrowserWindow, Notification } from 'electron'
import type { AppSettings, FocusRunTarget, RunEvent, RunKind, RunPlan } from '@shared/types'
import { DEFAULT_MAX_AUTO_CONTINUES, IPC, QUICK_PROJECT_ID, RUN_HARNESS_TOOLS } from '@shared/types'
import { pickFocusWindow } from './windowScope'
import { APP_USER_MODEL_ID } from './appIdentity'

/**
 * What a notification is about, for the per-event settings: 'approvals' (permission, rules, MCP install requests),
 * 'questions' (a question, proposal or review, a plan that blocked), 'turnEnded' (a turn waiting for the user),
 * 'usageLimit' (a usage-limit pause), 'runFinished' (a run that finished, a plan that completed), 'runFailed' and
 * 'scheduleFindings' (Schedules notices: a start that failed, a schedule paused or stopped).
 */
export type NotifyCategory = 'approvals' | 'questions' | 'turnEnded' | 'usageLimit' | 'runFinished' | 'runFailed' | 'scheduleFindings'

const CATEGORY_FIELD: Record<NotifyCategory, keyof AppSettings> = {
  approvals: 'notifyApprovals',
  questions: 'notifyQuestions',
  turnEnded: 'notifyTurnEnded',
  usageLimit: 'notifyUsageLimit',
  runFinished: 'notifyRunFinished',
  runFailed: 'notifyRunFailed',
  scheduleFindings: 'notifyScheduleFindings'
}

/** Whether a category's switch is on in the settings; a missing field counts as on. */
export function notifyCategoryEnabled(settings: Partial<AppSettings>, category: NotifyCategory): boolean {
  return settings[CATEGORY_FIELD[category]] !== false
}

/** What the notifier knows about a run. */
export interface NotifierRun {
  projectId: string
  kind: RunKind
  /** The project keeps the orchestrator going while its plan is active (no "turn finished" noise then). */
  autoContinue?: boolean
  /** The project's automatic-continue limit; at the limit a finished turn notifies again. */
  maxAutoContinues?: number
}

export interface NotifierDeps {
  /** Project of a run, while the main process still knows the run. */
  projectOfRun(runId: string): NotifierRun | undefined
  /** Display name of a project. */
  projectName(projectId: string): string | undefined
  /** Live windows with their run scope (undefined = main window). Missing = every window counts as unscoped. */
  windows?(): [BrowserWindow, FocusRunTarget | undefined][]
  /**
   * Whether OS notifications are on, read at every decision. index.ts passes
   * `() => settings.get().notifications !== false`, so AppSettings.notifications is the single source of truth
   * and a save takes effect at once.
   */
  enabled(): boolean
  /**
   * Per-event switches under the master one (AppSettings.notifyApprovals ... notifyScheduleFindings; see notifyCategoryEnabled),
   * read at every decision. Missing = every category on (settings saved before the fields existed).
   */
  categoryEnabled?(category: NotifyCategory): boolean
  /** Absolute PNG path for Linux notifications; never used on Windows or macOS. */
  iconPath?(): string | undefined
  /**
   * Test plumbing (ORGAI_QUIET=1, quietMode.ts), fixed at process start: no OS notification is shown, no taskbar flash, no
   * Dock bounce. Every decision before that last step is made as usual.
   */
  quiet?: boolean
  /**
   * Bring a window forward after a notification click (index.ts passes `showWindow`, which decides the show mode: a hidden
   * test window is never activated). Missing = restore, show and focus directly.
   */
  reveal?(win: BrowserWindow): void
}

/**
 * OS attention notifications. Fed every broadcast RunEvent; shows a notification only when no
 * OrgAI window is focused and the event means the user is needed (a request, a turn that ended,
 * a run that finished or failed). Clicking one focuses the window and asks the renderer to show the run.
 */
export class Notifier {
  /** runId -> project, cached because the run manager forgets runs once they end. */
  private runs = new Map<string, NotifierRun>()
  /** runId -> latest plan, from plan.updated events. */
  private plans = new Map<string, RunPlan>()
  /** runId -> agentId -> display name, learned from agent.upsert events. */
  private agentNames = new Map<string, Map<string, string>>()
  /** Electron drops click handlers of notifications that get garbage collected; keep them alive. */
  private alive = new Set<Notification>()

  constructor(private deps: NotifierDeps) {
    if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID)
  }

  /** Linux only: the notification daemon has no app identity to take a logo from. Windows and macOS use the app identity. */
  private iconOption(): { icon?: string } {
    if (process.platform !== 'linux') return {}
    const icon = this.deps.iconPath?.()
    return icon ? { icon } : {}
  }

  /** Stop the taskbar flash once the user comes back. */
  attach(win: BrowserWindow): void {
    win.on('focus', () => {
      if (process.platform === 'win32' && !win.isDestroyed()) win.flashFrame(false)
    })
  }

  handle(event: RunEvent): void {
    if (event.type === 'project.updated') return
    const run = this.lookup(event.runId)
    if (event.type === 'agent.upsert') {
      let names = this.agentNames.get(event.runId)
      if (!names) this.agentNames.set(event.runId, (names = new Map()))
      names.set(event.agent.id, event.agent.name)
      return
    }
    if (event.type === 'run.status' && (event.status === 'finished' || event.status === 'error')) {
      this.agentNames.delete(event.runId)
      this.plans.delete(event.runId)
    }
    let planChange: RunPlan['status'] | null = null
    if (event.type === 'plan.updated') {
      const before = this.plans.get(event.runId)?.status
      this.plans.set(event.runId, event.plan)
      if (before !== event.plan.status && event.plan.status !== 'active') planChange = event.plan.status
    }

    const isRequest = event.type.endsWith('.request') || planChange === 'blocked'
    const body = event.type === 'plan.updated' ? this.describePlan(event.plan, planChange) : this.describe(event, run)
    if (!body || !run) return
    if (BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.isFocused())) return

    if (isRequest && process.platform === 'win32' && !this.deps.quiet) {
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.flashFrame(true)
    }
    // macOS: bounce the Dock icon until the user returns (no-op when the app is frontmost, which we ruled out above).
    if (isRequest && process.platform === 'darwin' && !this.deps.quiet) app.dock?.bounce('critical')
    // macOS shows notifications only after the user allows them (System Settings > Notifications > OrgAI). An
    // unsigned or ad-hoc build may be listed under Electron or not at all; a signed build is reliable.
    if (!this.deps.enabled() || !this.categoryOn(this.categoryOf(event, isRequest)) || !Notification.isSupported()) return

    const notification = new Notification({
      title: this.deps.projectName(run.projectId) ?? 'OrgAI',
      body,
      urgency: isRequest ? 'critical' : 'normal',
      ...this.iconOption()
    })
    const target: FocusRunTarget = { projectId: run.projectId, runId: event.runId }
    const release = (): void => {
      this.alive.delete(notification)
    }
    notification.on('click', () => {
      release()
      this.focus(target)
    })
    notification.on('close', release)
    if (this.deps.quiet) return
    this.alive.add(notification)
    notification.show()
  }

  /**
   * A notice that is not a run event (Schedules: a start that failed, a schedule paused after failures or a lost
   * project). OrgAI-written text only. Honours AppSettings.notifications; shown whether or not a window is focused,
   * since nobody was there when it happened. A click focuses the run when one is named, else the main window.
   */
  notice(input: { title: string; body: string; target?: FocusRunTarget; category?: NotifyCategory }): void {
    // Every caller today is Schedules, so a notice without a category counts as 'scheduleFindings'.
    if (!this.deps.enabled() || !this.categoryOn(input.category ?? 'scheduleFindings') || !Notification.isSupported()) return
    const notification = new Notification({ title: input.title.slice(0, 120), body: input.body.slice(0, 240), urgency: 'normal', ...this.iconOption() })
    const release = (): void => {
      this.alive.delete(notification)
    }
    notification.on('click', () => {
      release()
      if (input.target) this.focus(input.target)
      else {
        const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
        if (win) this.reveal(win)
      }
    })
    notification.on('close', release)
    if (this.deps.quiet) return
    this.alive.add(notification)
    notification.show()
  }

  private categoryOn(category: NotifyCategory): boolean {
    return this.deps.categoryEnabled ? this.deps.categoryEnabled(category) : true
  }

  /** Which per-event switch a run event's notification falls under. */
  private categoryOf(event: RunEvent, isRequest: boolean): NotifyCategory {
    if (event.type === 'permission.request' || event.type === 'rules.request' || event.type === 'mcpInstall.request') return 'approvals'
    if (isRequest) return 'questions' // question, proposal, merge, a blocked plan and any future *.request
    if (event.type === 'plan.updated') return 'runFinished'
    if (event.type === 'run.status') {
      if (event.status === 'finished') return 'runFinished'
      if (event.status === 'error') return 'runFailed'
      if (event.status === 'paused') return 'usageLimit'
    }
    return 'turnEnded'
  }

  private lookup(runId: string): NotifierRun | undefined {
    let run = this.runs.get(runId)
    if (!run) {
      run = this.deps.projectOfRun(runId)
      if (run) this.runs.set(runId, run)
    }
    return run
  }

  private agentName(runId: string, agentId: string): string {
    return this.agentNames.get(runId)?.get(agentId) ?? (agentId === 'root' ? 'The orchestrator' : 'An agent')
  }

  /** A plan that just finished or got blocked, like a finished run; null otherwise. */
  private describePlan(plan: RunPlan, change: RunPlan['status'] | null): string | null {
    if (change === 'done') return `Plan complete: ${plan.summary ?? plan.goal}`.slice(0, 240)
    if (change === 'blocked') return `The orchestrator needs you: ${plan.blockedReason ?? 'the plan is blocked'}`.slice(0, 240)
    return null
  }

  /** Notification body for events that need the user, or null for everything else. */
  private describe(event: RunEvent, run: NotifierRun | undefined): string | null {
    const kind = run?.kind
    const label =
      kind === 'setup' ? 'Setup session'
      : kind === 'mcp-assist' ? 'MCP assistant session'
      : kind === 'skill-assist' ? 'Skill assistant session'
      : run?.projectId === QUICK_PROJECT_ID ? 'Chat'
      : 'Run'
    switch (event.type) {
      case 'permission.request':
        if (event.request.toolName === RUN_HARNESS_TOOLS.close) return 'Review a request to end another session.'
        if (event.request.toolName === RUN_HARNESS_TOOLS.cleanup) return 'Review a request to remove stale report branches.'
        return `${this.agentName(event.runId, event.request.agentId)} needs approval: ${event.request.summary}`.slice(0, 240)
      case 'proposal.request': {
        const what =
          event.proposal.kind === 'architecture' ? 'Architecture'
          : event.proposal.kind === 'orgChart' ? 'Org chart'
          : event.proposal.kind === 'mcpServers' ? 'MCP servers'
          : event.proposal.kind === 'skills' ? 'Skills'
          : 'Settings'
        const title = event.proposal.title?.trim()
        return `${kind === 'mcp-assist' ? 'MCP' : kind === 'skill-assist' ? 'Skill' : 'Setup'} proposal: ${what}${title && title.toLowerCase() !== what.toLowerCase() ? ` - ${title}` : ''}`.slice(0, 240)
      }
      case 'run.status':
        if (event.status === 'idle') {
          // An active plan keeps going on its own; the user hears about it when it completes or blocks.
          const plan = this.plans.get(event.runId)
          const continues = kind === 'work' && run?.autoContinue !== false && plan?.status === 'active'
          if (continues && plan.autoContinues < (run?.maxAutoContinues ?? DEFAULT_MAX_AUTO_CONTINUES)) return null
          return kind === 'setup' ? 'The Architect is waiting for your answer' : 'Turn finished, waiting for your reply'
        }
        if (event.status === 'paused')
          return event.autoResume
            ? `${label} paused at a usage limit; it continues at ${event.pausedUntil ? new Date(event.pausedUntil).toLocaleTimeString() : 'the reset'}`
            : null
        // A paused run handed over to its continuation is not news.
        if (event.status === 'finished' && event.pausedUntil) return null
        if (event.status === 'finished') return `${label} finished`
        if (event.status === 'error') return `${label} failed${event.error ? `: ${event.error}` : ''}`.slice(0, 240)
        return null
      default:
        // Any future request-style event still deserves attention.
        return event.type.endsWith('.request') ? `${label} needs your attention` : null
    }
  }

  /** Focus the window scoped to the run, else the main (unscoped) window, else any (pickFocusWindow). */
  private focus(target: FocusRunTarget): void {
    const known = this.deps.windows?.() ?? BrowserWindow.getAllWindows().map((w): [BrowserWindow, FocusRunTarget | undefined] => [w, undefined])
    const win = pickFocusWindow(
      known.filter(([w]) => !w.isDestroyed()),
      target
    )
    if (!win) return
    this.reveal(win)
    if (process.platform === 'win32') win.flashFrame(false)
    win.webContents.send(IPC.appFocusRun, target)
  }

  private reveal(win: BrowserWindow): void {
    if (this.deps.reveal) {
      this.deps.reveal(win)
      return
    }
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
}
