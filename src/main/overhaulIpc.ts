import { app, BrowserWindow, dialog, shell, type IpcMainInvokeEvent } from 'electron'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  AGENT_MESSAGE_MAX_CHARS,
  type ApplyPreferencesInput,
  OVERHAUL_IPC,
  RUN_ADD_BUDGET_MAX_USD,
  type AddRunBudgetInput,
  type GitSummary,
  type MessageAgentInput,
  type OrgTemplateInfo,
  type ProjectSpend,
  type RetryRunInput,
  type RunEstimate,
  type RunEstimateQuery,
  type RunHold,
  type RunSummary,
  type ScheduleDraftResult,
  type TodoBreakDownResult,
  type TodoItem,
  type TodoSuggestion,
  type SetRunEffortInput,
  type SetRunEffortResult,
  isEffort,
  type ScheduleCostReport,
  type ScheduleHistoryEntry,
  type SkipReviewInput,
  type StopAgentResult,
  type SupportDetails
} from '../shared/types'
import { projectKindOf } from '../shared/defaults'
import type { HostActivityTrackerApi } from './host/types'
import type { ProjectStore } from './store/projects'
import type { RunManager } from './runtime/runManager'
import type { ScheduleService } from './schedules/service'
import type { TodoService } from './todos/service'
import { DraftCalls } from './drafts'
import type { TemplateService } from './setup/templates'
import type { ConnectionService } from './connections/service'
import type { SkillServiceApi } from './skills/types'
import type { MaintenanceService } from './maintenance'
import { isModelTier, type FinishedCopiesSize, type MaintenanceResult, type RetryAgentInput, type SkillInfo } from '../shared/types'
import { estimateRun } from './runtime/estimate'
import { projectSpend } from './runtime/projectSpend'
import { scheduleCosts } from './schedules/scheduleCost'
import { gitBranches, gitSummary } from './projects/gitInfo'
import { forgetAgentFolders, rememberAgentFolder } from './agentFolderPicks'
import { licencePaths, reportProblemUrl, supportDetails, type AboutDeps } from './about'
import { log } from './log'

/**
 * UI overhaul channels (OVERHAUL_IPC). Desktop only: every handler checks the sender is an OrgAI window; none is on the
 * host dispatcher, so the socket, the CLI and agents (self-control) cannot reach them. Run actions are explicit user
 * actions; RunManager applies the existing enforcement (caps, modes, delegation, merge review).
 */
export interface OverhaulIpcServices {
  projects: ProjectStore
  runs: RunManager
  schedules?: ScheduleService & Partial<ScheduleDrafting>
  /** To-dos (desktop host): the break-down and the team suggestions. Absent = those channels refuse in words. */
  todos?: TodoService & Partial<TodoDrafting>
  /** The one-draft-per-kind bookkeeping; a registration builds its own when none is given (tests share one). */
  drafts?: DraftCalls
  templates: TemplateService
  connections: ConnectionService
  skills: SkillServiceApi
  maintenance: MaintenanceService
}

/**
 * The draft methods ScheduleService (schedules/draft.ts) and TodoService (todos/breakDown.ts) offer. Each validates its own
 * input and settles within the signal; structural so this file does not depend on the order the services landed in.
 */
export interface ScheduleDrafting {
  draft(input: unknown, signal: AbortSignal): Promise<ScheduleDraftResult>
}
export interface TodoDrafting {
  breakDown(input: unknown, signal: AbortSignal): Promise<TodoBreakDownResult>
  suggestions(scope: unknown): TodoSuggestion[]
  acceptSuggestion(input: unknown): TodoItem
  dismissSuggestion(input: unknown): void
}

type Handler = (e: IpcMainInvokeEvent, ...args: never[]) => unknown

/** Senders that already have a 'destroyed' listener for their folder picks. */
const pickTracked = new Set<number>()

function requireWindow(e: IpcMainInvokeEvent): void {
  const win = e?.sender ? BrowserWindow.fromWebContents(e.sender) : null
  if (!win || win.isDestroyed()) throw new Error('Refused: not an OrgAI window.')
}

function obj<T>(v: unknown): T {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Invalid input')
  return v as T
}

function idArg(v: unknown, what = 'id'): string {
  if (typeof v !== 'string' || !v || v.length > 200 || /[\x00-\x1f\x7f]/.test(v)) throw new Error(`Invalid ${what}`)
  return v
}

function optText(v: unknown, max: number): string | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string' || v.length > max) throw new Error('Invalid text')
  return v
}

function stringList(v: unknown, max = 200): string[] | undefined {
  if (v === undefined) return undefined
  if (!Array.isArray(v) || v.length > max) throw new Error('Invalid list')
  return v.map((s) => idArg(s, 'role id'))
}

/** runs:setEffort input rebuilt: a run id, an optional expected run id and a known effort; other fields are dropped. Exported for tests. */
export function setEffortArgs(v: unknown): SetRunEffortInput {
  const i = obj<Record<string, unknown>>(v)
  if (!isEffort(i.effort)) throw new Error('Invalid effort level')
  return { runId: idArg(i.runId, 'run id'), effort: i.effort, ...(i.expectedRunId !== undefined && i.expectedRunId !== null ? { expectedRunId: idArg(i.expectedRunId, 'run id') } : {}) }
}

/** drafts:schedule input rebuilt: only text, target and requestId go on (ScheduleService.draft checks each). Exported for tests. */
export function scheduleDraftArgs(v: unknown): { text: unknown; target: unknown; requestId?: unknown } {
  const i = obj<Record<string, unknown>>(v)
  return { text: i.text, target: i.target, ...(i.requestId !== undefined && i.requestId !== null ? { requestId: i.requestId } : {}) }
}

/** drafts:todos input rebuilt: only scope, goal and requestId go on (TodoService.breakDown checks each). Exported for tests. */
export function todoBreakDownArgs(v: unknown): { scope: unknown; goal: unknown; requestId?: unknown } {
  const i = obj<Record<string, unknown>>(v)
  return { scope: i.scope, goal: i.goal, ...(i.requestId !== undefined && i.requestId !== null ? { requestId: i.requestId } : {}) }
}

/** todos:acceptSuggestion / todos:dismissSuggestion input rebuilt: a scope and a suggestion id. Exported for tests. */
export function suggestionArgs(v: unknown): { scope: unknown; id: unknown } {
  const i = obj<Record<string, unknown>>(v)
  return { scope: i.scope, id: idArg(i.id, 'suggestion id') }
}

export function registerOverhaulIpc(
  handle: (channel: string, fn: Handler) => void,
  handleRead: (channel: string, fn: Handler) => void,
  services: OverhaulIpcServices
): void {
  const { projects, runs } = services
  const drafts = services.drafts ?? new DraftCalls()
  const todos = (): NonNullable<OverhaulIpcServices['todos']> => {
    const t = services.todos
    if (!t) throw new Error('To-dos are not available here.')
    return t
  }
  const todoDrafts = (): TodoDrafting => {
    const t = todos()
    if (!t.breakDown || !t.suggestions || !t.acceptSuggestion || !t.dismissSuggestion) throw new Error('To-dos are not available here.')
    return t as TodoDrafting
  }
  const projectOf = (id: unknown): NonNullable<ReturnType<ProjectStore['get']>> => {
    const p = projects.get(idArg(id, 'project id'))
    if (!p) throw new Error('Project not found')
    return p
  }

  // ---- insights (read-only) ----
  handleRead(OVERHAUL_IPC.runsEstimate, (e, raw: unknown): RunEstimate => {
    requireWindow(e)
    const q = obj<RunEstimateQuery>(raw)
    const project = projectOf(q.projectId)
    const query: RunEstimateQuery = { projectId: project.id, ...(q.team === 'single' ? { team: 'single' } : {}), ...(q.excludeRoleIds ? { excludeRoleIds: stringList(q.excludeRoleIds) } : {}) }
    return estimateRun(runs.list(project.id), query, Date.now())
  })
  handleRead(OVERHAUL_IPC.schedulesCosts, (e): ScheduleCostReport => {
    requireWindow(e)
    const s = services.schedules
    if (!s) return { schedules: [], weeklyTotalUsd: null, unknownCount: 0, generatedAt: Date.now() }
    return scheduleCosts(s.list(), (id) => s.history(id), Date.now())
  })
  handleRead(OVERHAUL_IPC.schedulesPeekHistory, (e, scheduleId: unknown): ScheduleHistoryEntry[] => {
    requireWindow(e)
    const s = services.schedules
    if (!s) return []
    const id = idArg(scheduleId, 'schedule id')
    if (!s.get(id)) throw new Error('That schedule no longer exists.')
    return s.peekHistory(id)
  })
  handleRead(OVERHAUL_IPC.projectsSpend, (e, projectId: unknown): ProjectSpend => {
    requireWindow(e)
    const project = projectOf(projectId)
    // Priced drafts (F5 A3 / A5) count too, as they do toward the caps (RunManager.spendNow).
    return projectSpend(project, runs.list(project.id), Date.now(), runs.helperSpendOf(project.id))
  })

  // ---- run actions (explicit user actions; RunManager enforces) ----
  handleRead(OVERHAUL_IPC.runsHold, (e, runId: unknown): RunHold | null => {
    requireWindow(e)
    return runs.holdOf(idArg(runId, 'run id'))
  })
  handle(OVERHAUL_IPC.runsAddBudget, (e, raw: unknown): Promise<RunSummary> => {
    requireWindow(e)
    const i = obj<AddRunBudgetInput>(raw)
    if (typeof i.addUsd !== 'number' || !Number.isFinite(i.addUsd) || i.addUsd <= 0 || i.addUsd > RUN_ADD_BUDGET_MAX_USD) throw new Error('Choose an amount above $0.')
    return runs.addBudget({ runId: idArg(i.runId, 'run id'), addUsd: i.addUsd, ...(optText(i.text, 100_000) !== undefined ? { text: i.text as string } : {}) })
  })
  handle(OVERHAUL_IPC.runsRetry, (e, raw: unknown): Promise<RunSummary> => {
    requireWindow(e)
    const i = obj<RetryRunInput>(raw)
    return runs.retryRun({ runId: idArg(i.runId, 'run id'), ...(optText(i.text, 100_000) !== undefined ? { text: i.text as string } : {}) })
  })
  handle(OVERHAUL_IPC.runsSkipReview, (e, raw: unknown): Promise<void> => {
    requireWindow(e)
    const i = obj<SkipReviewInput>(raw)
    return runs.skipReview({ runId: idArg(i.runId, 'run id'), ...(optText(i.note, 2000) !== undefined ? { note: i.note as string } : {}) })
  })
  handle(OVERHAUL_IPC.runsMessageAgent, (e, raw: unknown): Promise<void> => {
    requireWindow(e)
    const i = obj<MessageAgentInput>(raw)
    const text = optText(i.text, AGENT_MESSAGE_MAX_CHARS)
    if (!text || !text.trim()) throw new Error('Nothing to send')
    return runs.messageAgent({ runId: idArg(i.runId, 'run id'), agentId: idArg(i.agentId, 'agent id'), text })
  })
  handle(OVERHAUL_IPC.runsStopAgent, (e, raw: unknown): Promise<StopAgentResult> => {
    requireWindow(e)
    const i = obj<{ runId: string; agentId: string }>(raw)
    return runs.stopAgent({ runId: idArg(i.runId, 'run id'), agentId: idArg(i.agentId, 'agent id') })
  })
  // App redesign F5 A2: the root's effort, live at an idle safe boundary or saved for the continuation (RunManager decides).
  handle(OVERHAUL_IPC.runsSetEffort, (e, raw: unknown): Promise<SetRunEffortResult> => {
    requireWindow(e)
    return runs.setEffort(setEffortArgs(raw))
  })
  handle(OVERHAUL_IPC.runsLearning, (e, raw: unknown) => {
    requireWindow(e)
    const request = obj<import('../shared/learning').LearningRequest>(raw)
    const project = projectOf(request.projectId)
    return runs.learning({ ...request, projectId: project.id })
  })
  handle(OVERHAUL_IPC.runsBeginPreferences, (e, runId: unknown): string => {
    requireWindow(e)
    return runs.beginPreferences(idArg(runId, 'run id'))
  })
  handle(OVERHAUL_IPC.runsApplyPreferences, (e, raw: unknown): Promise<RunSummary> => {
    requireWindow(e)
    const i = obj<ApplyPreferencesInput>(raw)
    return runs.applyPreferences({ ...i, runId: idArg(i.runId, 'run id') })
  })

  // ---- App redesign F5 A3 / A5 / A7: drafts and team suggestions ----
  // A draft spends (RunManager.completeCapped: caps, unpriced models, fixed error sentences) and saves nothing; DraftCalls keeps
  // one per kind, stops it after DRAFT_TIMEOUT_MS and on drafts:cancel.
  handle(OVERHAUL_IPC.draftsSchedule, (e, raw: unknown): Promise<ScheduleDraftResult> => {
    requireWindow(e)
    const input = scheduleDraftArgs(raw)
    const s = services.schedules
    if (!s?.draft) throw new Error('Schedules are not available here.')
    return drafts.run('schedule', input.requestId, (signal) => s.draft!(input, signal))
  })
  handle(OVERHAUL_IPC.draftsTodos, (e, raw: unknown): Promise<TodoBreakDownResult> => {
    requireWindow(e)
    const input = todoBreakDownArgs(raw)
    const t = todoDrafts()
    return drafts.run('todos', input.requestId, (signal) => t.breakDown(input, signal))
  })
  handleRead(OVERHAUL_IPC.draftsCancel, (e, requestId: unknown): boolean => {
    requireWindow(e)
    return drafts.cancel(requestId)
  })
  handleRead(OVERHAUL_IPC.todoSuggestionsList, (e, scope: unknown): TodoSuggestion[] => {
    requireWindow(e)
    return todoDrafts().suggestions(scope)
  })
  handle(OVERHAUL_IPC.todoSuggestionsAccept, (e, raw: unknown): TodoItem => {
    requireWindow(e)
    return todoDrafts().acceptSuggestion(suggestionArgs(raw))
  })
  handle(OVERHAUL_IPC.todoSuggestionsDismiss, (e, raw: unknown): void => {
    requireWindow(e)
    todoDrafts().dismissSuggestion(suggestionArgs(raw))
  })

  // ---- git (read-only) ----
  handleRead(OVERHAUL_IPC.gitSummary, async (e, projectId: unknown): Promise<GitSummary | null> => {
    requireWindow(e)
    const project = projectOf(projectId)
    if (projectKindOf(project) !== 'code') return null
    return gitSummary(project.path, project.mainBranch)
  })
  handleRead(OVERHAUL_IPC.gitBranches, async (e, projectId: unknown): Promise<string[]> => {
    requireWindow(e)
    const project = projectOf(projectId)
    if (projectKindOf(project) !== 'code') return []
    return gitBranches(project.path, project.mainBranch)
  })

  // ---- import folder picker ----
  handleRead(OVERHAUL_IPC.pickAgentFolder, async (e): Promise<string | null> => {
    requireWindow(e)
    const win = BrowserWindow.fromWebContents(e.sender)
    const result = win ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] }) : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    const picked = result.canceled ? null : result.filePaths[0] ?? null
    if (picked) {
      const id = e.sender.id
      rememberAgentFolder(id, picked)
      // One 'destroyed' listener per window, however many folders it picks.
      if (!pickTracked.has(id)) {
        pickTracked.add(id)
        e.sender.once('destroyed', () => {
          forgetAgentFolders(id)
          pickTracked.delete(id)
        })
      }
    }
    return picked
  })

  // ---- batch 2: retry agent, skills, finished copies, delete branch ----
  handle(OVERHAUL_IPC.runsRetryAgent, (e, raw: unknown): Promise<void> => {
    requireWindow(e)
    const i = obj<RetryAgentInput>(raw)
    if (i.tier !== undefined && !isModelTier(i.tier)) throw new Error('Invalid tier')
    return runs.retryAgent({ runId: idArg(i.runId, 'run id'), agentId: idArg(i.agentId, 'agent id'), ...(i.tier ? { tier: i.tier } : {}) })
  })
  handle(OVERHAUL_IPC.skillsDuplicate, (e, raw: unknown): SkillInfo[] => {
    requireWindow(e)
    const i = obj<{ projectId: string; skillId: string }>(raw)
    const project = projectOf(i.projectId)
    return services.skills.duplicate({ projectId: project.id, skillId: idArg(i.skillId, 'skill id') })
  })
  handleRead(OVERHAUL_IPC.skillsExport, async (e, raw: unknown): Promise<string | null> => {
    requireWindow(e)
    const i = obj<{ projectId: string; skillId: string }>(raw)
    const project = projectOf(i.projectId)
    const skillId = idArg(i.skillId, 'skill id')
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts = { title: 'Export skill to folder', properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> }
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const dest = result.canceled ? null : result.filePaths[0] ?? null
    if (!dest) return null
    return services.skills.exportTo({ projectId: project.id, skillId, destDir: dest })
  })
  handleRead(OVERHAUL_IPC.maintFinishedCopiesSize, (e, projectId: unknown): Promise<FinishedCopiesSize> => {
    requireWindow(e)
    const project = projectOf(projectId)
    return services.maintenance.finishedCopiesSize(project.id)
  })
  handle(OVERHAUL_IPC.maintDeleteBranch, (e, raw: unknown): Promise<MaintenanceResult> => {
    requireWindow(e)
    const i = obj<{ projectId: string; branch: string }>(raw)
    const project = projectOf(i.projectId)
    if (typeof i.branch !== 'string' || !i.branch || i.branch.length > 250 || i.branch.startsWith('-') || /[\x00-\x20\x7f~^:?*[\\]/.test(i.branch)) throw new Error('Invalid branch')
    return services.maintenance.deleteBranch(project.id, i.branch)
  })

  // ---- templates ----
  handle(OVERHAUL_IPC.templatesDuplicate, (e, templateId: unknown): OrgTemplateInfo => {
    requireWindow(e)
    return services.templates.duplicate(idArg(templateId, 'template id'))
  })

  // ---- about ----
  const aboutDeps = (): AboutDeps => ({
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    connectionStates: async () => {
      const out: Record<string, string> = {}
      try {
        for (const c of await services.connections.list()) out[c.connection.id] = c.status.state
      } catch {
        /* support details never fail on a connection read */
      }
      return out
    }
  })
  handleRead(OVERHAUL_IPC.aboutSupportDetails, (e): Promise<SupportDetails> => {
    requireWindow(e)
    return supportDetails(aboutDeps())
  })
  handleRead(OVERHAUL_IPC.aboutReportProblem, async (e): Promise<void> => {
    requireWindow(e)
    const url = reportProblemUrl(aboutDeps())
    if (!url.startsWith('https://github.com/perrychapman/OrgAI/issues/new')) throw new Error('Refused')
    await shell.openExternal(url)
  })
  handleRead(OVERHAUL_IPC.aboutOpenLicences, async (e): Promise<string> => {
    requireWindow(e)
    const file = licencePaths(app.getAppPath(), dirname(process.execPath)).find((p) => existsSync(p))
    if (!file) return 'The licences file is not part of this build.'
    const error = await shell.openPath(file)
    if (error) log.warn(`Could not open the licences file: ${error}`)
    return error
  })
}

/** For main/ipc.ts: the activity-leased and plain registration helpers it already has. */
export type OverhaulActivity = HostActivityTrackerApi
