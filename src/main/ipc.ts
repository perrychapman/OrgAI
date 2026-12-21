/**
 * The Electron adapter over the host dispatcher (cli-spec Wave 1). Every request handler lives in host/dispatcher.ts;
 * this module registers them with ipcMain, keeps the desktop-only channels (DESKTOP_ONLY_CHANNELS: native dialogs, picked
 * paths, the menu, the OS shell, the notifications mirror, the orgai command installer, and starting a project from a
 * repository, whose progress and cancel-on-close use the IPC sender) and forwards the host's push bus to windows when it made the bus
 * itself. The pure argument builders live in host/args.ts and are re-exported here for the existing tests.
 */
import { appSecretReason } from '@shared/view/secretNotices'
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { CliCommandResult, CliCommandStatus, FocusRunTarget, KitApplyResult, KitExportResult, KitImportPreview, SkillLibraryFolderInput, SkillLibraryInfo } from '@shared/types'
import { registerOutputsIpc } from './outputsIpc'
import { previewTranscriptFile } from './transcriptPreview'
import { resolveAllowedDirectories } from './runtime/runManager'
import { HOST_IPC, HOST_METHODS, IPC, KIT_IPC, OUTPUTS_IPC, OVERHAUL_IPC, REPO_DESTINATION_MAX_CHARS, REPO_SOURCE_MAX_CHARS, TEAM_FILES_IPC } from '@shared/types'
import type { FolderConfigTrustResult, TeamFilesActionResult, TeamFilesCommitResult } from '@shared/types'
import type { ProjectCommitActivity } from '@shared/types'
import { CommitActivityService } from './projects/commitActivity'
import { applyFolderConfigTrust, folderConfigReview } from './runtime/folderConfigTrust'
import { projectRulesFile } from './store/projectData'
import type { RepoCloneInput, RepoCloneProgress, RepoCloneResult, RepoSourceParse, RepoTools } from '@shared/types'
import { REPO_REQUEST_ID_RE, parseRepoSource, scrubStderr, type RepoCloneService } from './repoClone'
import { applyArgs as kitApplyArgs, exportArgs as kitExportArgs, type KitService } from './kit/service'
import { PickedPaths, kitExportTarget } from './kit/pickedPaths'
import { isInsideEither, samePath } from './quick/scratch'
import { existsSync, lstatSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { hiddenCharProblem } from './capabilities/sanitize'
import { cleanMenuState, setMenuState } from './appMenu'
import { log, logPath, logsDir } from './log'
import { folderConfigTrustArgs, obj, teamFilesArgs } from './host/args'
import { noopActivity } from './host/activity'
import { HostDispatcher } from './host/dispatcher'
import { runLeased } from './host/mutationLease'
import type { HostActivityTrackerApi, HostDispatchEnv, HostServices } from './host/types'
import { installCommandText, installTag, type CliInstallService } from './host/cliInstaller'
import { UPDATES_IPC, type UpdateActionResult, type UpdateState } from '@shared/types'
import { updateInstallArgs, type UpdateController } from './updater'
import { VOICE_IPC } from '@shared/types'
import { registerVoiceIpc, type VoiceController } from './voiceIpc'
import { registerOverhaulIpc } from './overhaulIpc'

/**
 * What registerIpc serves: the host services (host/types.ts HostServices; the shared field docs live there) plus the
 * Electron-only window opener. `usage` registers usage:refresh; `events` given means the caller forwards the bus to
 * windows; `dispatcher` given is used instead of a new one (its services win over these).
 */
export interface IpcServices extends Omit<HostServices, 'desktop'> {
  /**
   * window:openRun after validation: focus the window already scoped to this run, or open a new one at
   * `#/run/<projectId>/<runId>` (index.ts window factory).
   */
  openRunWindow(target: FocusRunTarget): void
  /** The host dispatcher to serve; absent = registerIpc builds one over these services. */
  dispatcher?: HostDispatcher
  /** The orgai command installer (5.3); absent = the app:cli* channels answer an unavailable status. */
  cliInstall?: CliInstallService
  /**
   * Start a project from a repository: parse, tools, clone or fork, cancel (src/main/repoClone.ts). Desktop only: the
   * progress goes to the calling window and a closed window cancels its clone. Absent = the channels are not registered.
   */
  repoClone?: RepoCloneService
  /** The desktop updater (updater.ts). Absent = the updates:* channels are not registered (tests). */
  updates?: UpdateController
  voice?: VoiceController
}

export { harnessProjectFor, withEffectiveDefault } from './host/args'
export {
  ASSIST_INSTRUCTION_MAX_CHARS,
  CONNECTION_SECRET_MAX_CHARS,
  CONNECTOR_TOKEN_MAX_CHARS,
  OVERRIDES_MAX_KEYS,
  PERMISSION_RULE_MAX_CHARS,
  PROPOSAL_SECRETS_MAX,
  capabilityArgs,
  checkQuickContinue,
  connectionIdArg,
  connectionSecretArgs,
  proxyCreateArgs,
  proxyIdArg,
  connectorArgs,
  effectiveRemoveRuns,
  folderConfigProjectArg,
  folderConfigTrustArgs,
  knowledgeArgs,
  mcpAssistArgs,
  mcpCopyArgs,
  mcpLibrarySecretArgs,
  mcpOverridesArgs,
  mcpSecretArgs,
  modelsQueryArg,
  pathCheckWithTeamFiles,
  permissionAddRefusal,
  permissionRuleArgs,
  presetRemoveArgs,
  projectRemoveArgs,
  proposalDecideArgs,
  quickArgs,
  removalFacts,
  settingsSetArgs,
  skillAssistArgs,
  teamFilesArgs,
  teamFilesCreateArg,
  templateEngagementArgs
} from './host/args'
export type { RemovalDeps } from './host/args'

/** The channels only the Electron shell serves (cli-spec 3.3(3) `request: desktop_only`); refused over the socket. */
export const DESKTOP_ONLY_CHANNELS: readonly string[] = [
  IPC.projectsPickDir,
  IPC.skillLibraryAddFromFolder,
  KIT_IPC.kitPickExportPath,
  KIT_IPC.kitPickImportPath,
  KIT_IPC.kitExport,
  KIT_IPC.kitPreviewImport,
  KIT_IPC.kitApplyImport,
  IPC.menuSetState,
  IPC.appOpenPath,
  IPC.appOpenLogs,
  IPC.appSetNotifications,
  IPC.appCliCommandStatus,
  IPC.appInstallCliCommand,
  IPC.appCancelCliInstall,
  IPC.appRemoveOldCliShim,
  IPC.projectsParseRepoSource,
  IPC.projectsRepoTools,
  IPC.projectsCloneRepo,
  IPC.projectsCancelClone,
  IPC.projectsSetFolderConfigTrust,
  IPC.projectsCommitActivity,
  IPC.runsPreviewMedia,
  TEAM_FILES_IPC.teamFilesApprove,
  TEAM_FILES_IPC.teamFilesReject,
  TEAM_FILES_IPC.teamFilesUndo,
  TEAM_FILES_IPC.teamFilesEnable,
  TEAM_FILES_IPC.teamFilesCommit,
  OUTPUTS_IPC.outputsOpen,
  OUTPUTS_IPC.outputsReveal,
  OUTPUTS_IPC.outputsSaveAs,
  OUTPUTS_IPC.outputsSaveImage,
  UPDATES_IPC.updatesGet,
  UPDATES_IPC.updatesCheck,
  UPDATES_IPC.updatesDownload,
  UPDATES_IPC.updatesInstall,
  UPDATES_IPC.updatesOpenReleasePage
]

/**
 * Whether each desktop-only channel changes state (Wave 7, cli-standalone.md 4.3): a mutating one is registered through
 * `handleMutating` (refused with host_draining while the host drains, an inFlightRpcMutations lease until its result
 * settles). Every DESKTOP_ONLY_CHANNELS entry must be listed here (ipcLeases.test.ts), so a later channel is classified
 * when it is added. Opening a dialog, a folder or the logs, reading, and cancelling (projects:cancelClone) are not
 * mutations; installing the orgai command writes outside the data folder but is leased anyway (it must not race
 * a quit).
 */
export const DESKTOP_CHANNEL_MUTATES: Readonly<Record<string, boolean>> = {
  [VOICE_IPC.status]: false,
  [VOICE_IPC.arm]: true,
  [VOICE_IPC.activity]: true,
  [VOICE_IPC.endActivity]: false, // releases the detector during shutdown too
  [VOICE_IPC.warm]: true,
  [VOICE_IPC.stream]: true,
  [VOICE_IPC.install]: true,
  [VOICE_IPC.remove]: true,
  [VOICE_IPC.transcribe]: true,
  [VOICE_IPC.speak]: true,
  [VOICE_IPC.cancel]: false, // also available during shutdown
  [IPC.projectsPickDir]: false,
  [IPC.skillLibraryAddFromFolder]: true,
  [KIT_IPC.kitPickExportPath]: false,
  [KIT_IPC.kitPickImportPath]: false,
  [KIT_IPC.kitExport]: false,
  [KIT_IPC.kitPreviewImport]: false,
  [KIT_IPC.kitApplyImport]: true,
  [IPC.menuSetState]: false,
  [IPC.appOpenPath]: false,
  [IPC.appOpenLogs]: false,
  [IPC.appSetNotifications]: true,
  [IPC.appCliCommandStatus]: false,
  [IPC.appInstallCliCommand]: true,
  [IPC.appCancelCliInstall]: false,
  [IPC.appRemoveOldCliShim]: true,
  [IPC.projectsParseRepoSource]: false,
  [IPC.projectsRepoTools]: false,
  [IPC.projectsCloneRepo]: true,
  [IPC.projectsCancelClone]: false,
  [IPC.projectsSetFolderConfigTrust]: true,
  // Reads commit timestamps with git in each stored code project's folder; changes nothing.
  [IPC.projectsCommitActivity]: false,
  [IPC.runsPreviewMedia]: false,
  [TEAM_FILES_IPC.teamFilesApprove]: true,
  [TEAM_FILES_IPC.teamFilesReject]: true,
  [TEAM_FILES_IPC.teamFilesUndo]: true,
  [TEAM_FILES_IPC.teamFilesCommit]: true,
  [TEAM_FILES_IPC.teamFilesEnable]: true,
  [OUTPUTS_IPC.outputsOpen]: false,
  [OUTPUTS_IPC.outputsReveal]: false,
  [OUTPUTS_IPC.outputsSaveAs]: false,
  // The path comes from the native save dialog; the write is temp + rename beside the destination (like saveAs).
  [OUTPUTS_IPC.outputsSaveImage]: false,
  // The desktop updater: reading the state, checking and opening the fixed release page change nothing here; a
  // download writes electron-updater's cache and an install starts the quit.
  [UPDATES_IPC.updatesGet]: false,
  [UPDATES_IPC.updatesCheck]: false,
  [UPDATES_IPC.updatesDownload]: true,
  [UPDATES_IPC.updatesInstall]: true,
  [UPDATES_IPC.updatesOpenReleasePage]: false,
  // UI overhaul channels (OVERHAUL_IPC, main/overhaulIpc.ts). Reads: estimate, costs, peekHistory (does not clear the
  // unread count), spend, hold, git summary/branches, support details. Opening a dialog, the fixed issue URL or the
  // licences file is not a mutation (same rule as projectsPickDir / appOpenPath). The rest change run or template state.
  [OVERHAUL_IPC.runsEstimate]: false,
  [OVERHAUL_IPC.schedulesCosts]: false,
  [OVERHAUL_IPC.schedulesPeekHistory]: false,
  [OVERHAUL_IPC.projectsSpend]: false,
  [OVERHAUL_IPC.runsHold]: false,
  [OVERHAUL_IPC.runsAddBudget]: true,
  [OVERHAUL_IPC.runsRetry]: true,
  [OVERHAUL_IPC.runsSkipReview]: true,
  [OVERHAUL_IPC.runsMessageAgent]: true,
  [OVERHAUL_IPC.runsStopAgent]: true,
  [OVERHAUL_IPC.gitSummary]: false,
  [OVERHAUL_IPC.gitBranches]: false,
  [OVERHAUL_IPC.pickAgentFolder]: false,
  [OVERHAUL_IPC.templatesDuplicate]: true,
  [OVERHAUL_IPC.aboutSupportDetails]: false,
  [OVERHAUL_IPC.aboutReportProblem]: false,
  [OVERHAUL_IPC.aboutOpenLicences]: false,
  [OVERHAUL_IPC.runsRetryAgent]: true,
  [OVERHAUL_IPC.skillsDuplicate]: true,
  [OVERHAUL_IPC.skillsExport]: false,
  [OVERHAUL_IPC.maintFinishedCopiesSize]: false,
  [OVERHAUL_IPC.maintDeleteBranch]: true,
  // App redesign F5 A2: changes the run's root effort (RunSummary.rootEffort), live or saved for the continuation.
  [OVERHAUL_IPC.runsSetEffort]: true,
  [OVERHAUL_IPC.runsApplyPreferences]: true,
  [OVERHAUL_IPC.runsBeginPreferences]: true,
  [OVERHAUL_IPC.runsLearning]: true,
  // App redesign F5 A3 / A5: a draft spends tokens, so it is leased like any mutation (a quit waits for it or stops it),
  // although it saves nothing. Cancelling stops an in-memory call and changes no stored state.
  [OVERHAUL_IPC.draftsSchedule]: true,
  [OVERHAUL_IPC.draftsTodos]: true,
  [OVERHAUL_IPC.draftsCancel]: false,
  // App redesign F5 A7: reading the waiting suggestions changes nothing; accepting writes a to-do, dismissing drops one.
  [OVERHAUL_IPC.todoSuggestionsList]: false,
  [OVERHAUL_IPC.todoSuggestionsAccept]: true,
  [OVERHAUL_IPC.todoSuggestionsDismiss]: true
}

/**
 * A refusal on its way to a window: the desktop's secure-storage sentences already name no command, so only the locked
 * one gets its way to act added (src/shared/view/secretNotices.ts appSecretReason). Any other error is returned as it is.
 */
export function appFacingError(err: unknown): unknown {
  if (!(err instanceof Error)) return err
  const text = appSecretReason(err.message)
  if (text === err.message.trim() || text === err.message) return err
  const out = new Error(text)
  out.name = err.name
  return out
}

/** Served over the socket only: HOST_IPC channels and host.* methods never get an ipcMain handler. */
const SOCKET_ONLY: ReadonlySet<string> = new Set<string>([...Object.values(HOST_IPC), ...Object.values(HOST_METHODS)])

type IpcHandler = (e: IpcMainInvokeEvent, ...args: never[]) => unknown

/**
 * The one way a desktop-only mutating channel is registered: refused with host_draining while the host drains, and an
 * inFlightRpcMutations lease held until the handler's result settles (mutationLease.ts runLeased). Exported for tests.
 */
export function handleMutating(activity: HostActivityTrackerApi, channel: string, fn: IpcHandler): void {
  if (DESKTOP_CHANNEL_MUTATES[channel] !== true) throw new Error(`${channel} is not a mutating desktop-only channel`)
  ipcMain.handle(channel, (e: IpcMainInvokeEvent, ...args: unknown[]) => runLeased(activity, channel, () => fn(e, ...(args as never[]))))
}

/** A desktop-only channel that changes nothing: registered as is (refused by handleMutating's check the other way). */
export function handleReadOnly(channel: string, fn: IpcHandler): void {
  if (DESKTOP_CHANNEL_MUTATES[channel] !== false) throw new Error(`${channel} is not a read-only desktop-only channel`)
  ipcMain.handle(channel, (e: IpcMainInvokeEvent, ...args: unknown[]) => fn(e, ...(args as never[])))
}

export function registerIpc(services: IpcServices): void {
  const { projects, settings, skills, kit } = services
  const env: HostDispatchEnv = services.env ?? { app, platform: process.platform, logsDir }
  const dispatcher = services.dispatcher ?? new HostDispatcher({ ...services, env, desktop: { openRunWindow: services.openRunWindow } })
  const activity = services.activity ?? noopActivity()

  // Window forwarding: only for a bus registerIpc made itself. A caller that passes `events` forwards it (index.ts).
  if (!services.events && !services.dispatcher) {
    dispatcher.events.on((channel, payload) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send(channel, payload)
      }
    })
  }

  for (const channel of dispatcher.channels()) {
    if (SOCKET_ONLY.has(channel)) continue
    // Compatibility: usage:refresh only with a usage monitor (the dispatcher answers null without one).
    if (channel === IPC.usageRefresh && !services.usage && !services.dispatcher) continue
    ipcMain.handle(channel, (e: IpcMainInvokeEvent, ...args: unknown[]) => {
      const reply = (): unknown => {
        try {
          const r = dispatcher.invoke(channel, args, { surface: 'desktop', senderId: e?.sender?.id }) as unknown
          return r && typeof (r as Promise<unknown>).then === 'function' ? (r as Promise<unknown>).catch((err: unknown) => Promise.reject(appFacingError(err))) : r
        } catch (err) {
          throw appFacingError(err)
        }
      }
      return reply()
    })
  }

  // ---- Desktop-only channels ----
  handleReadOnly(IPC.runsPreviewMedia, (e, input: unknown) => {
    requireAppWindow(e)
    if (e.senderFrame !== e.sender.mainFrame) return null
    return previewTranscriptFile(input, settings.dataDir, id => {
      const project = projects.get(id)
      return project ? {
        projectId: project.id, projectPath: project.path,
        allowedDirectories: project.allowedDirectories ?? [],
        referenceDirectories: project.referenceDirectories ?? []
      } : null
    }, services.outputs, (root, projectPath) =>
      resolveAllowedDirectories([root], { projectPath, dataDir: settings.dataDir }).dirs.length === 1)
  })
  // Folder config trust: only the user in a window can trust a folder's own agent config (no socket handler exists).
  handleMutating(activity, IPC.projectsSetFolderConfigTrust, (_e, raw: unknown): FolderConfigTrustResult => {
    const input = folderConfigTrustArgs(raw)
    if (!projects.get(input.projectId)) throw new Error('Project not found')
    // A gated project keeps its saved rules in the data folder (projectRulesFile), never in the folder being judged.
    const saved = projects.update(input.projectId, (p) => applyFolderConfigTrust(p, input, { rulesFile: projectRulesFile(p, settings.dataDir) }))
    return { project: saved, review: folderConfigReview(saved) }
  })
  // Dashboard commit chart: no argument, the service reads the stored projects (desktop only; never a path from a window).
  const commitActivity = new CommitActivityService({ listProjects: () => projects.list() })
  handleReadOnly(IPC.projectsCommitActivity, (e): Promise<ProjectCommitActivity[]> => {
    requireAppWindow(e)
    return commitActivity.activity()
  })
  // Team files review decisions (approve / reject / undo / enable / commit): the approval card is the window's.
  const teamFiles = services.teamFiles
  if (teamFiles) {
    const filled = async (r: TeamFilesActionResult): Promise<TeamFilesActionResult> => ({ project: r.project, status: await teamFiles.withGit(r.status) })
    handleMutating(activity, TEAM_FILES_IPC.teamFilesApprove, async (_e, input: unknown) => filled(teamFiles.approve(teamFilesArgs(input, true))))
    handleMutating(activity, TEAM_FILES_IPC.teamFilesReject, async (_e, input: unknown) => filled(teamFiles.reject(teamFilesArgs(input, true))))
    handleMutating(activity, TEAM_FILES_IPC.teamFilesUndo, async (_e, input: unknown) => filled(teamFiles.undo(teamFilesArgs(input))))
    handleMutating(activity, TEAM_FILES_IPC.teamFilesCommit, async (_e, input: unknown): Promise<TeamFilesCommitResult> => teamFiles.commit(teamFilesArgs(input)))
    handleMutating(activity, TEAM_FILES_IPC.teamFilesEnable, async (_e, input: unknown) => filled(teamFiles.enable(teamFilesArgs(input))))
  }
  handleReadOnly(IPC.projectsPickDir, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })
    const picked = result.canceled ? null : result.filePaths[0] ?? null
    if (picked) rememberPickedFolder(e.sender, picked)
    return picked
  })
  handleMutating(activity, IPC.skillLibraryAddFromFolder, (e, input: unknown): SkillLibraryInfo[] => {
    const i = obj<SkillLibraryFolderInput>(input)
    if (typeof i.path !== 'string' || !i.path) throw new Error('Choose a skill folder.')
    if (!pickedFolders.take(e.sender.id, i.path)) throw new Error('Choose the skill folder with the folder picker first.')
    return skills.libraryAddFromFolder({ path: i.path })
  })
  // Deprecated (phase 1 removes NotificationsToggle): a mirror of AppSettings.notifications, the only source the
  // notifier reads.
  handleMutating(activity, IPC.appSetNotifications, (_e, enabled: boolean): void => {
    settings.set({ ...settings.get(), notifications: !!enabled })
  })
  // Returns shell.openPath's contract: an error message, or '' on success. Never throws to the renderer.
  handleReadOnly(IPC.appOpenPath, async (_e, path: unknown): Promise<string> => {
    try {
      const list = projects.list()
      const refusal = openPathRefusal(path, {
        dataDir: settings.dataDir,
        projectPaths: list.map((p) => p.path),
        allowedDirectories: list.flatMap((p) => p.allowedDirectories ?? []),
        stat: lstatDirectory
      })
      if (refusal) {
        log.warn('app:openPath refused:', refusal)
        return refusal
      }
      return await shell.openPath(path as string)
    } catch (err) {
      log.warn('app:openPath failed:', err instanceof Error ? err.message : String(err))
      return 'OrgAI could not open that folder.'
    }
  })
  handleReadOnly(IPC.appOpenLogs, async () => {
    logPath() // creates the folder if nothing has been logged yet
    const error = await shell.openPath(logsDir())
    if (error) log.warn(`Could not open logs folder: ${error}`)
  })
  // What the renderer shows, for enabling application menu items. Booleans only; nothing is echoed back.
  handleReadOnly(IPC.menuSetState, (e, input: unknown): void => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win && !win.isDestroyed()) setMenuState(win, cleanMenuState(input))
  })
  registerCliInstallIpc(activity, services.cliInstall)
  if (kit) registerKitIpc(activity, kit)
  if (services.repoClone) registerRepoIpc(activity, services.repoClone)
  registerOutputsIpc({ outputs: services.outputs, projects, dataDir: settings.dataDir, handleReadOnly, watcher: services.outputWatcher })
  if (services.updates) registerUpdatesIpc(activity, services.updates)
  if (services.voice) registerVoiceIpc(services.voice, (channel, fn) => handleMutating(activity, channel, fn), handleReadOnly)
  // UI overhaul channels (desktop only; main/overhaulIpc.ts).
  registerOverhaulIpc((channel, fn) => handleMutating(activity, channel, fn), handleReadOnly, {
    projects,
    runs: services.runs,
    schedules: services.schedules,
    todos: services.todos,
    templates: services.templates,
    connections: services.connections,
    skills,
    maintenance: services.maintenance
  })
}

// ---- Desktop updater (updater.ts); desktop only ----

/** The sender is one of this app's windows (a webContents without a BrowserWindow, e.g. a webview, is refused). */
function requireAppWindow(e: IpcMainInvokeEvent): void {
  const win = e?.sender ? BrowserWindow.fromWebContents(e.sender) : null
  if (!win || win.isDestroyed()) throw new Error('Refused: not an OrgAI window.')
}

/**
 * updates:*. No handler takes a URL, path or version: get / check / download take nothing, install takes only
 * `{ force?: true }` (updateInstallArgs), openReleasePage opens the page main built. Exported for tests.
 */
export function registerUpdatesIpc(activity: HostActivityTrackerApi, updates: UpdateController): void {
  handleReadOnly(UPDATES_IPC.updatesGet, (e): UpdateState => {
    requireAppWindow(e)
    return updates.state()
  })
  handleReadOnly(UPDATES_IPC.updatesCheck, (e): Promise<UpdateState> => {
    requireAppWindow(e)
    return updates.check()
  })
  handleMutating(activity, UPDATES_IPC.updatesDownload, (e): UpdateActionResult => {
    requireAppWindow(e)
    return updates.download()
  })
  handleMutating(activity, UPDATES_IPC.updatesInstall, (e, input: unknown): UpdateActionResult => {
    requireAppWindow(e)
    return updates.install(updateInstallArgs(input))
  })
  handleReadOnly(UPDATES_IPC.updatesOpenReleasePage, (e): void => {
    requireAppWindow(e)
    updates.openReleasePage()
  })
}

// ---- Start a project from a repository (clone or fork); desktop only ----

/**
 * projects:cloneRepo input rebuilt field by field: a plain object, requestId 1..64 of letters, digits, '_' and '-',
 * source and destination text within their limits (refused, never cut), mode exactly 'clone' or 'fork'; extra fields
 * are dropped. The refusals are one fixed line and never quote the input. Exported for tests.
 */
export function repoCloneArgs(input: unknown): RepoCloneInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid clone request.')
  const proto = Object.getPrototypeOf(input)
  if (proto !== Object.prototype && proto !== null) throw new Error('Invalid clone request.')
  const i = input as Record<string, unknown>
  if (typeof i.requestId !== 'string' || !REPO_REQUEST_ID_RE.test(i.requestId)) throw new Error('Invalid clone request.')
  if (typeof i.source !== 'string') throw new Error('Type or paste a repository address.')
  if (i.source.length > REPO_SOURCE_MAX_CHARS * 2) throw new Error('That address is too long.')
  if (i.mode !== 'clone' && i.mode !== 'fork') throw new Error('Choose clone or fork.')
  if (typeof i.destination !== 'string' || !i.destination.trim()) throw new Error('Choose a folder for the new project.')
  if (i.destination.length > REPO_DESTINATION_MAX_CHARS * 2) throw new Error('That folder path is too long.')
  return { requestId: i.requestId, source: i.source, mode: i.mode, destination: i.destination }
}

/** projects:cancelClone argument: a valid request id, else refused. Exported for tests. */
export function repoCancelArg(input: unknown): string {
  if (typeof input !== 'string' || !REPO_REQUEST_ID_RE.test(input)) throw new Error('Invalid clone request.')
  return input
}

/** The slice of WebContents that watchSenderGone uses. */
export interface GoneWatchable {
  on(event: string, listener: (...args: unknown[]) => void): unknown
  removeListener(event: string, listener: (...args: unknown[]) => void): unknown
}

/**
 * Calls `onGone` (once) when the window is destroyed, its renderer process is gone, or its main frame starts a new
 * navigation to another document. Returns a function that removes every listener; call it when the work ends.
 */
export function watchSenderGone(sender: GoneWatchable, onGone: () => void): () => void {
  const fire = (): void => onGone()
  const onNavigate = (...args: unknown[]): void => {
    const d = args[0] as { isMainFrame?: boolean; isSameDocument?: boolean } | undefined
    if (d && d.isMainFrame === true && d.isSameDocument !== true) onGone()
  }
  sender.on('destroyed', fire)
  sender.on('render-process-gone', fire)
  sender.on('did-start-navigation', onNavigate)
  return () => {
    sender.removeListener('destroyed', fire)
    sender.removeListener('render-process-gone', fire)
    sender.removeListener('did-start-navigation', onNavigate)
  }
}

function registerRepoIpc(activity: HostActivityTrackerApi, repoClone: RepoCloneService): void {
  handleReadOnly(IPC.projectsParseRepoSource, (_e, text: unknown): RepoSourceParse => {
    try {
      return typeof text === 'string' ? repoClone.parse(text) : parseRepoSource(undefined)
    } catch {
      return parseRepoSource(undefined)
    }
  })
  handleReadOnly(IPC.projectsRepoTools, async (): Promise<RepoTools> => {
    try {
      return await repoClone.tools()
    } catch {
      return { git: { available: false }, gh: { available: false, loggedIn: false, detail: 'OrgAI could not check your GitHub CLI sign-in.' } }
    }
  })
  handleMutating(activity, IPC.projectsCloneRepo, async (e, raw: unknown): Promise<RepoCloneResult> => {
    const input = repoCloneArgs(raw)
    const sender = e.sender
    const onProgress = (event: RepoCloneProgress): void => {
      if (!sender.isDestroyed()) sender.send(IPC.projectsCloneProgress, event)
    }
    // A closed, crashed or navigated window cancels its own clone.
    const stopWatching = watchSenderGone(sender as unknown as GoneWatchable, () => repoClone.cancel(input.requestId))
    try {
      return await repoClone.clone(input, onProgress)
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : 'The clone failed.'
      log.warn(`Clone request failed: ${scrubStderr(message)}`)
      throw new Error(message)
    } finally {
      stopWatching()
    }
  })
  handleReadOnly(IPC.projectsCancelClone, (_e, id: unknown): void => {
    try {
      repoClone.cancel(repoCancelArg(id))
    } catch {
      // an invalid id names no clone
    }
  })
}

// ---- Install the orgai command (5.3); desktop only, never throws to the renderer ----

// The tag and command follow the app version, so Copy and Install never disagree.
function cliInstallUnavailable(): CliCommandStatus {
  const tag = installTag(app.getVersion())
  return { state: 'not-installed', oldShim: false, npmFound: false, tag, command: installCommandText(tag), installing: false }
}

function cliCommandStatusOf(svc: CliInstallService | undefined): CliCommandStatus {
  try {
    return svc?.status() ?? cliInstallUnavailable()
  } catch (err) {
    log.warn('app:cliCommandStatus failed:', err instanceof Error ? err.message : String(err))
    return cliInstallUnavailable()
  }
}

function registerCliInstallIpc(activity: HostActivityTrackerApi, svc: CliInstallService | undefined): void {
  const change = (what: 'install' | 'removeOldShim') => async (): Promise<CliCommandResult> => {
    if (!svc) return { ok: false, message: 'The orgai command cannot be installed from here.', status: cliInstallUnavailable() }
    try {
      return await svc[what]()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.warn(`app:${what} (orgai command) failed:`, message)
      return { ok: false, message: `OrgAI could not change the orgai command: ${message}`, status: cliCommandStatusOf(svc) }
    }
  }
  handleReadOnly(IPC.appCliCommandStatus, (): CliCommandStatus => cliCommandStatusOf(svc))
  handleMutating(activity, IPC.appInstallCliCommand, change('install'))
  handleReadOnly(IPC.appCancelCliInstall, (): boolean => {
    try {
      return svc?.cancel() ?? false
    } catch {
      return false
    }
  })
  handleMutating(activity, IPC.appRemoveOldCliShim, change('removeOldShim'))
}

// ---- Practice kit ----

const kitExportPicks = new PickedPaths()
const kitImportPicks = new PickedPaths()
const kitTrackedSenders = new Set<number>()
function rememberKitPath(picks: PickedPaths, sender: WebContents, path: string): void {
  picks.remember(sender.id, path)
  if (kitTrackedSenders.has(sender.id)) return
  kitTrackedSenders.add(sender.id)
  const id = sender.id
  sender.once('destroyed', () => {
    kitExportPicks.forget(id)
    kitImportPicks.forget(id)
    kitTrackedSenders.delete(id)
  })
}

/**
 * kit:* channels. The save and open dialogs are main's own; kit:export, kit:previewImport and kit:applyImport accept
 * only a path the same renderer picked (an export path is consumed by a successful export). Inputs are rebuilt field by
 * field (`exportArgs`, `applyArgs`).
 */
function registerKitIpc(activity: HostActivityTrackerApi, kit: KitService): void {
  const pickedPath = (input: unknown): string => {
    const p = input && typeof input === 'object' && !Array.isArray(input) ? (input as { path?: unknown }).path : undefined
    if (typeof p !== 'string' || !p || p.length > 4096) throw new Error('Choose a kit file.')
    return p
  }
  handleReadOnly(KIT_IPC.kitPickExportPath, async (e): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = { title: 'Save a practice kit', defaultPath: 'practice.orgai-kit.json', filters: [{ name: 'OrgAI kit', extensions: ['json'] }] }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    const path = kitExportTarget(result.filePath, existsSync)
    rememberKitPath(kitExportPicks, e.sender, path)
    return path
  })
  handleReadOnly(KIT_IPC.kitPickImportPath, async (e): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = { title: 'Import a practice kit', properties: ['openFile' as const], filters: [{ name: 'OrgAI kit', extensions: ['json'] }] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const path = result.canceled ? null : result.filePaths[0] ?? null
    if (path) rememberKitPath(kitImportPicks, e.sender, path)
    return path
  })
  handleReadOnly(KIT_IPC.kitExport, (e, input: unknown): KitExportResult => {
    const i = kitExportArgs(input)
    if (!kitExportPicks.has(e.sender.id, i.path)) throw new Error('Choose where to save the kit with the Save dialog first.')
    const out = kit.export(i)
    kitExportPicks.take(e.sender.id, i.path)
    return out
  })
  handleReadOnly(KIT_IPC.kitPreviewImport, (e, input: unknown): KitImportPreview => {
    const path = pickedPath(input)
    if (!kitImportPicks.has(e.sender.id, path)) throw new Error('Choose the kit file with the file dialog first.')
    return kit.previewImport({ path })
  })
  handleMutating(activity, KIT_IPC.kitApplyImport, (e, input: unknown): KitApplyResult => {
    const i = kitApplyArgs(input)
    if (!kitImportPicks.has(e.sender.id, i.path)) throw new Error('Choose the kit file with the file dialog first.')
    return kit.applyImport(i)
  })
}

/**
 * Folders the user chose in the main-process folder dialog (projects:pickDirectory), per renderer (`WebContents.id`),
 * newest last, at most PICKED_FOLDERS_PER_SENDER each. skillLibrary:addFromFolder accepts only a folder the same
 * renderer picked, and only once (`take` removes it), so a compromised renderer cannot copy an arbitrary folder (or a
 * UNC share) into the library and read it back, nor reuse a folder another window picked. Pure; exported for tests.
 */
export const PICKED_FOLDERS_PER_SENDER = 20
export class PickedFolders {
  private bySender = new Map<number, string[]>()
  remember(senderId: number, path: string): void {
    const list = (this.bySender.get(senderId) ?? []).filter((p) => p !== path)
    list.push(path)
    if (list.length > PICKED_FOLDERS_PER_SENDER) list.shift()
    this.bySender.set(senderId, list)
  }
  /** True (and forgotten) when `senderId` picked `path`; false otherwise. One-shot. */
  take(senderId: number, path: string): boolean {
    const list = this.bySender.get(senderId)
    const i = list ? list.indexOf(path) : -1
    if (!list || i === -1) return false
    list.splice(i, 1)
    if (list.length === 0) this.bySender.delete(senderId)
    return true
  }
  /** Drop everything a renderer picked (its WebContents was destroyed). */
  forget(senderId: number): void {
    this.bySender.delete(senderId)
  }
}
const pickedFolders = new PickedFolders()
const trackedSenders = new Set<number>()
function rememberPickedFolder(sender: WebContents, path: string): void {
  pickedFolders.remember(sender.id, path)
  if (trackedSenders.has(sender.id)) return
  trackedSenders.add(sender.id)
  const id = sender.id
  sender.once('destroyed', () => {
    pickedFolders.forget(id)
    trackedSenders.delete(id)
  })
}

export const OPEN_PATH_MAX_CHARS = 1024
export const OPEN_PATH_REFUSAL = "OrgAI only opens project folders, allowed folders and its own data folder."

/** lstat as a directory probe: a symlink or a file is not a directory; null when missing or unreadable. */
export function lstatDirectory(p: string): { isDirectory: boolean } | null {
  try {
    return { isDirectory: lstatSync(p).isDirectory() }
  } catch {
    return null
  }
}

/**
 * app:openPath guard (pure apart from the injected stat and path canonicalization): a refusal message, or null when
 * `path` may be handed to the OS. Only an existing real directory that is a stored project's folder, an entry of a
 * project's allowedDirectories, or the data folder / inside it, compared on lexical and real spellings.
 */
export function openPathRefusal(
  path: unknown,
  ctx: { dataDir: string; projectPaths: string[]; allowedDirectories: string[]; stat: (p: string) => { isDirectory: boolean } | null }
): string | null {
  if (typeof path !== 'string' || path.length === 0) return 'No folder was given.'
  if (path.length > OPEN_PATH_MAX_CHARS) return 'That path is too long.'
  if (path.includes('\0') || hiddenCharProblem('path', path)) return 'That path has hidden characters.'
  if (/^[\\/]{2}/.test(path)) return 'OrgAI does not open network or device paths.'
  const absolute = process.platform === 'win32' ? /^[a-zA-Z]:[\\/]/.test(path) : isAbsolute(path)
  if (!absolute) return 'That path is not absolute.'
  const st = ctx.stat(path)
  if (!st) return 'That folder does not exist.'
  if (!st.isDirectory) return 'OrgAI only opens folders.'
  try {
    const known = [...ctx.projectPaths, ...ctx.allowedDirectories].some((p) => typeof p === 'string' && p !== '' && samePath(p, path))
    if (known || isInsideEither(ctx.dataDir, path)) return null
  } catch {
    // fall through: fail closed
  }
  return OPEN_PATH_REFUSAL
}

