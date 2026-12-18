import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactElement, ReactNode } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { currentAppearance, subscribeAppearance } from '../lib/theme'
import type { AuthStatusResult, ConnectionId, ConnectionStatus, Project, RunSummary, UsageStatus, VirtualProjectId } from '@shared/types'
import { projectConnection, projectKindOf } from '@shared/defaults'
import { AppWindow, ArrowDown, ArrowUp, BellRing, Briefcase, ExternalLink, FolderOpen, House, Inbox, Plus, CalendarClock, ChartColumn, ChevronDown, ChevronRight, MessageSquare, Network, PanelLeftClose, Plug, Search, Settings, Sparkles, Trash2, X, type LucideIcon } from 'lucide-react'
import { ASSISTANT_ORDER, assistantLabel, displayProject } from '../lib/assistants'
import { decisionLocationLabel } from '../lib/chatPermissions'
import { useShallow } from 'zustand/react/shallow'
import { useConfirm } from './ui/ConfirmDialog'
import { closeConfirmFor, isRunLive, openNewProject, useAppStore, useRunIndexes, waitingRuns, type RunState } from '../store/useAppStore'
import { paletteShortcut } from './layout/CommandPalette'
import { combinedDecisionCount, teamDecisionsFor, waitingItems } from '../lib/needsYou'
import { announceMenu, openRunWindow, openTeamFilesDecision, useTeamAttentionItems } from '../lib/menuActions'
import { ContextMenu, useContextMenu, type MenuEntry } from './ui/ContextMenu'
import { useForgetEngagement } from './dashboard/useForgetEngagement'
import { projectQueue } from './dashboard/projectQueue'
import { deleteProjectBody } from '../lib/dashboard'
import { cleanIpcError } from '../lib/ipcError'
import { groupProjects, readCollapsedClients, writeCollapsedClients } from '../lib/clientGroups'
import { edgeText, moveWithin, moveWithinSubset, movedText, orderProjects, readSidebarOrder, resolveOrder, sameOrder, writeSidebarOrder, type OrderGroup, type SidebarOrder } from '../lib/sidebarOrder'
import { consumeDragClick, pressRow } from '../lib/sidebarDrag'
import { needsYou } from '../lib/runChains'
import { oneLine } from '../lib/decisionTitle'
import { promptLine, runTag } from '../lib/runLabels'
import { displayRunName, isOrgChangeRun, ORG_CHANGE_KIND_LABEL } from '../lib/orgChange'
import { statusOfRun, statusText } from '../lib/runStatus'
import { chainGroups } from '../lib/runChains'
import { projectStatus } from '../lib/projectStatus'
import { initials } from '../lib/layout'
import { currentPlatform, isMacPlatform, modKeyLabel } from '../lib/platform'
import { APP_SETTINGS_SECTIONS, requestAppSettingsSection } from '../lib/settingsTarget'
import { devBuildLabel, isDevBuild } from '../lib/buildChannel'
import { contentIsRail, useSidebarCollapsed } from '../lib/useSidebarCollapsed'
import { useBellCue } from '../lib/useBellCue'
import { useWholeRows } from '../lib/useWholeRows'
import UsageMeter, { accountRowView, SpendBar, UsageBar, type AccountRowInput } from './UsageMeter'
import { connectionLabel, isProxyId } from '../lib/connectionLabel'
import { currentConnection, reportsSpend, spendLevel, spendRowFigure, spendRowLabel, spendSentence, } from '../lib/usage'
import { BrandLockup } from './layout/BrandLockup'
import { ResizeHandle } from './layout/ResizeHandle'
import { Icon } from './ui/Icon'
import { Badge } from './ui/Badge'
import { Button } from './ui/Button'
import { IconButton } from './ui/IconButton'
import { Popover } from './ui/Popover'
import { StatusDot, type StatusState } from './ui/Status'
import UpdateNotice from './updates/UpdateNotice'

const MOCK_TIP = 'ORGAI_MOCK is on: runs use scripted data, no tokens are spent'

const CODE_GROUP_NAME = 'Code projects'
const ENGAGEMENT_GROUP_NAME = 'Engagements'
const ENGAGEMENT_HINT = 'Client work: documents and notes, not code changes'

/** The views that belong to one project (its tabs). Everything else is an app-level place. */
const PROJECT_VIEWS: ReadonlySet<string> = new Set(['home', 'run', 'history', 'outputs', 'knowledge', 'todos', 'team', 'settings'])

const ASSISTANT_ICONS: Record<VirtualProjectId, LucideIcon> = { quick: MessageSquare, harness: Plug, skills: Sparkles }

/** The dot of a row: what projectStatus calls 'is-running' is working, 'warn' is waiting on you. */
const DOT_STATE: Record<string, StatusState> = { 'is-running': 'working', warn: 'needs', '': 'idle' }
/** The account row's dot tone to a status shape. */
const ACCOUNT_DOT: Record<string, StatusState> = { ok: 'done', warn: 'needs', danger: 'failed', '': 'idle' }

/** One sidebar row: a project or an assistant. */
interface NavEntry {
  id: string
  name: string
  /** The project record (a display project for an assistant), for run status. */
  project: Project
  testId: string
  dataAttr: Record<string, string>
  /** Tooltip lines before the status subtitle. */
  titleLines: string[]
  /** The mark in the 56 px rail: initials or an icon. */
  railMark: ReactNode
  /** An icon the full row leads with (Chat and the helpers); project rows lead with their status dot instead. */
  icon?: LucideIcon
  /** Rail accessible name; default is "<name>, N need you". */
  accessibleName?: (decisions: number, needsLabel: string) => string
  /** 'engagement' rows carry a kind mark (icon in the full list, tooltip and name in the rail). */
  kind?: 'engagement'
  /** Project rows can be reordered; Chat and the helpers cannot. */
  reorderable?: boolean
  onOpen(): void
}

/** Where a project row sits: its group, the ordered ids of the (sub)group it moves within, and that group's name. */
interface Place {
  group: OrderGroup
  subset: string[]
  index: number
  groupName: string
}

/** Open runs of a project, the ones that need the user first, then the newest. */
function openRunsOf(runs: RunState[]): RunState[] {
  return runs
    .filter((r) => isRunLive(r))
    .sort((a, b) => Number(needsYou(b)) - Number(needsYou(a)) || b.summary.startedAt - a.summary.startedAt)
}

/** The account row follows the Anthropic connection's status (what the Connections panel shows); the login probe only adds detail. */
function claudePill(auth: AuthStatusResult | null, status: ConnectionStatus | undefined): { tone: string; label: string; title?: string } {
  if (status) {
    const detail = status.detail ?? auth?.detail
    if (status.state === 'connected') {
      const how = auth?.mode === 'apiKey' ? `API key (${auth.envVar})` : (status.account ?? auth?.method ?? 'connected')
      return { tone: 'ok', label: `Claude · ${how}`, title: detail }
    }
    if (status.state === 'connecting') return { tone: 'warn', label: 'Claude · connecting…', title: detail }
    if (status.state === 'error') return { tone: 'danger', label: 'Claude · error', title: detail }
    return { tone: 'warn', label: 'Claude · not connected', title: detail }
  }
  if (auth == null) return { tone: '', label: 'Checking Claude login…' }
  if (auth.mode === 'apiKey') return { tone: 'warn', label: auth.envVarSet ? `Claude · API key (${auth.envVar})` : `Claude · ${auth.envVar} not set`, title: auth.detail }
  return auth.loggedIn ? { tone: 'ok', label: `Claude · ${auth.method ?? 'logged in'}`, title: auth.detail } : { tone: 'danger', label: 'Claude not logged in', title: auth.detail }
}

/** `figure` is the label's part after "<name> · "; the row renders the name visually hidden under a narrow footer so the figure and "today" always show. */
type Pill = { tone: string; label: string; title?: string; figure?: string }

/**
 * Account row for a non-Anthropic connection: OpenAI follows its status; a proxy that reports spend shows the key's
 * spend: one figure (today's spend when the proxy reports periods, else the budget text; `spendRowLabel`), the whole
 * sentence as the tooltip (`spendSentence`). A proxy that reports none shows its name and status, no spend text.
 * The dot tone is the budget level only; a period figure never colours it.
 */
function connectionPill(id: ConnectionId, status: ConnectionStatus | undefined, usage: UsageStatus | undefined, spends: boolean): Pill {
  const name = connectionLabel(id)
  const detail = status?.detail
  if (status?.state === 'error') return { tone: 'danger', label: `${name} · error`, title: detail }
  if (status?.state === 'connecting') return { tone: 'warn', label: `${name} · connecting…`, title: detail }
  if (!status || status.state === 'disconnected') return { tone: 'warn', label: `${name} · not connected`, title: detail }
  if (id !== 'openai' && !spends) return { tone: 'ok', label: `${name} · connected`, title: detail }
  if (id !== 'openai') {
    const spend = usage?.spend
    if (!spend) return { tone: 'warn', label: `${name} · spend unavailable`, title: detail }
    const level = spendLevel(spend)
    return { tone: level === 'danger' ? 'danger' : level === 'warn' ? 'warn' : 'ok', label: spendRowLabel(spend, id), title: spendSentence(spend, id), figure: spendRowFigure(spend) }
  }
  return { tone: 'ok', label: `${name} · ${status.account ?? 'connected'}`, title: detail }
}

/** Alt+Up / Alt+Down on a project row (no other modifier). */
function reorderDirection(e: ReactKeyboardEvent<HTMLElement>): 'up' | 'down' | null {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null
  return e.key === 'ArrowUp' ? 'up' : e.key === 'ArrowDown' ? 'down' : null
}

export default function Sidebar({
  resize,
  onOpenPalette
}: {
  /** Drag-resize wiring from App (width in px, range, change and reset). The handle shows only in the full sidebar. */
  resize: { value: number; min: number; max: number; onChange: (w: number) => void; onReset: () => void }
  /** Opens the command palette (App owns it; Ctrl/Cmd+K opens it too). */
  onOpenPalette: () => void
}): ReactElement {
  const activityDots = useSyncExternalStore(subscribeAppearance, () => currentAppearance().sidebarActivityDots !== false)
  const projects = useAppStore((s) => s.projects)
  const selectedId = useAppStore((s) => s.selectedProjectId)
  const view = useAppStore((s) => s.view)
  const setView = useAppStore((s) => s.setView)
  const openUsage = useAppStore((s) => s.openUsage)
  const openSchedules = useAppStore((s) => s.openSchedules)
  const openProjectHome = useAppStore((s) => s.openProjectHome)
  const openAssistant = useAppStore((s) => s.openAssistant)
  const virtualProjects = useAppStore((s) => s.virtualProjects)
  const openRun = useAppStore((s) => s.openRun)
  const selectProject = useAppStore((s) => s.selectProject)
  const openDraft = useAppStore((s) => s.openDraft)
  const focusComposer = useAppStore((s) => s.focusComposer)
  const setProjectSettingsPane = useAppStore((s) => s.setProjectSettingsPane)
  const jumpToDecision = useAppStore((s) => s.jumpToDecision)
  const auth = useAppStore((s) => s.auth)
  const usageByConnection = useAppStore((s) => s.usageByConnection)
  const defaultConnection = useAppStore((s) => s.defaultConnection)
  const loadDefaultConnection = useAppStore((s) => s.loadDefaultConnection)
  const connections = useAppStore((s) => s.connections)
  const loadConnections = useAppStore((s) => s.loadConnections)
  useEffect(() => {
    if (!connections) void loadConnections()
  }, [connections, loadConnections])
  useEffect(() => {
    void loadDefaultConnection()
  }, [loadDefaultConnection])
  const openProjectRecord = projects.find((p) => p.id === selectedId)
  const current: ConnectionId = currentConnection(openProjectRecord && view !== 'projects' && view !== 'appSettings' ? projectConnection(openProjectRecord) : null, defaultConnection)
  const currentRecord = connections?.find((c) => c.connection.id === current)?.connection
  const proxyOn = current !== 'anthropic' && current !== 'openai' ? (currentRecord?.enabled ?? false) : true
  const currentUsage = !proxyOn ? undefined : usageByConnection[current]
  const currentInfo = connections?.find((c) => c.connection.id === current)
  const currentStatus = currentInfo?.status
  const onProxy = isProxyId(current)
  const currentSpends = onProxy && (currentInfo ? reportsSpend(currentInfo) : true)
  const pill: Pill = current === 'anthropic' ? claudePill(auth, currentStatus) : connectionPill(current, currentStatus, currentUsage, currentSpends)
  const appVersion = useAppStore((s) => s.appInfo?.version)
  const devBuild = isDevBuild(appVersion)
  const devLabel = devBuild && appVersion ? devBuildLabel(appVersion) : ''
  const mockAdapter = useAppStore((s) => s.appInfo?.mockAdapter ?? false)
  const runs = useAppStore((s) => s.runs)
  const history = useAppStore((s) => s.historyByProject)
  const viewedByProject = useAppStore((s) => s.activeRunByProject)
  const draftPage = useAppStore((s) => s.draftPage)
  const waiting = useAppStore(useShallow(waitingRuns))
  const indexes = useRunIndexes()
  const { collapsed: railChosen, toggle, setCollapsed, motion } = useSidebarCollapsed()
  // A collapse keeps the full content until the column has arrived (see contentIsRail).
  const rail = contentIsRail(railChosen, motion)
  const [collapsed, setCollapsedRuns] = useState<Record<string, boolean>>({})
  const [collapsedClients, setCollapsedClients] = useState<Set<string>>(() => readCollapsedClients())

  // The saved order of the project rows (a view preference of this window, lib/sidebarOrder.ts).
  const [order, setOrder] = useState<SidebarOrder>(() => readSidebarOrder())
  const orderRef = useRef(order)
  orderRef.current = order
  const [live, setLive] = useState('')
  const liveCount = useRef(0)
  /** Says something in the always-mounted polite region; a repeat of the same text still reads out. */
  const announce = useCallback((text: string): void => {
    liveCount.current += 1
    setLive(text + (liveCount.current % 2 === 0 ? ' ' : ''))
  }, [])
  const saveOrder = useCallback((next: SidebarOrder): void => {
    orderRef.current = next
    setOrder(next)
    writeSidebarOrder(next)
  }, [])

  // Code projects first, then engagements; each in its saved order, a project that is not saved yet (new) first.
  const codeAll = useMemo(() => orderProjects(projects.filter((p) => projectKindOf(p) !== 'engagement'), order.code), [projects, order.code])
  const engagementAll = useMemo(() => orderProjects(projects.filter((p) => projectKindOf(p) === 'engagement'), order.engagement), [projects, order.engagement])
  const grouping = useMemo(() => groupProjects([...codeAll, ...engagementAll], order.clients), [codeAll, engagementAll, order.clients])

  // Write the order that is on screen once, and again when a project appears or goes, so a later save of a project
  // (which changes the store's order) never reshuffles the rows. Skip only the initial placeholder, so deleting the last row clears saved company names.
  useEffect(() => {
    if (projects === useAppStore.getInitialState().projects) return
    const next = resolveOrder(orderRef.current, {
      code: grouping.code.map((p) => p.id),
      engagement: grouping.engagement.items.map((p) => p.id),
      clients: grouping.engagement.groups.map((g) => g.key)
    })
    if (!sameOrder(next, orderRef.current)) saveOrder(next)
    const liveClients = new Set(grouping.engagement.groups.map((g) => g.key))
    const kept = new Set([...collapsedClients].filter((key) => liveClients.has(key)))
    if (kept.size !== collapsedClients.size) {
      setCollapsedClients(kept)
      writeCollapsedClients(kept)
    }
  }, [projects, grouping, collapsedClients, saveOrder])

  // The selected project's row must stay reachable: opening it (or a project added to a collapsed client) expands its group.
  // Keyed on the selection and its group only, so a later save of any project never re-opens a group the user collapsed.
  const holderKey = useMemo(
    () => (selectedId && grouping.engagement.showClients ? grouping.engagement.groups.find((g) => g.items.some((p) => p.id === selectedId))?.key : undefined),
    [selectedId, grouping]
  )
  useEffect(() => {
    if (holderKey === undefined) return
    setCollapsedClients((prev) => {
      if (!prev.has(holderKey)) return prev
      const next = new Set(prev)
      next.delete(holderKey)
      writeCollapsedClients(next)
      return next
    })
  }, [selectedId, holderKey])

  /** Every project row's place: its group, the ids it moves among, its index, and the group's name for announcements. */
  const places = useMemo(() => {
    const map = new Map<string, Place>()
    const add = (group: OrderGroup, ids: string[], groupName: string): void => ids.forEach((id, index) => map.set(id, { group, subset: ids, index, groupName }))
    add('code', grouping.code.map((p) => p.id), CODE_GROUP_NAME)
    if (grouping.engagement.showClients) for (const g of grouping.engagement.groups) add('engagement', g.items.map((p) => p.id), g.label)
    else add('engagement', grouping.engagement.items.map((p) => p.id), ENGAGEMENT_GROUP_NAME)
    return map
  }, [grouping])
  const placesRef = useRef(places)
  placesRef.current = places
  /** The whole list of each group as shown (a client sub-group moves inside it). */
  const shownRef = useRef<Record<OrderGroup, string[]>>({ code: [], engagement: [] })
  shownRef.current = { code: grouping.code.map((p) => p.id), engagement: grouping.engagement.items.map((p) => p.id) }

  const allRuns = useMemo(() => Object.values(runs), [runs])
  const teamItems = useTeamAttentionItems()
  const items = waiting.flatMap((r) => waitingItems(r))
  const needsCount = items.length + teamItems.length
  const bellCue = useBellCue(needsCount)

  // A project row is the current place only on one of the project's own tabs (not Home, Inbox, Usage, Schedules or App settings).
  const inProject = (v: string): boolean => PROJECT_VIEWS.has(v)
  const names = projects.map((p) => p.name)

  const account = mockAdapter ? { tone: 'ok', label: 'Mock adapter', title: undefined } : pill
  /** The rail's accessible name and tooltip: a proxy's whole spend sentence (the rail shows no figure), else the label. */
  const railName = currentSpends && account.title ? account.title : account.label
  /** The full row's tooltip: the proxy's spend sentence (the one-figure label can clip at narrow widths); other rows keep none. */
  const rowTitle = rail ? railName : mockAdapter ? undefined : currentSpends ? (account.title ?? account.label) : account.label
  const rowState: AccountRowInput['state'] =
    current === 'anthropic' && !currentStatus ? (auth == null ? 'checking' : auth.mode === 'apiKey' || auth.loggedIn ? 'connected' : 'disconnected') : (currentStatus?.state ?? 'disconnected')
  const rowView = accountRowView({
    mock: mockAdapter,
    name: connectionLabel(current),
    state: rowState,
    isProxy: onProxy,
    spends: currentSpends,
    apiKey: current === 'anthropic' && (auth?.mode === 'apiKey' || currentUsage?.authMode === 'apiKey'),
    keyMissing: current === 'anthropic' && auth?.mode === 'apiKey' && !auth.envVarSet && !currentStatus,
    usage: currentUsage
  })
  /** The row's accessible name and tooltip: the old full sentence, then the figures in words. */
  const rowFull = rowView.words ? `${account.label.replace(/ · /g, ', ')}, ${rowView.words}` : railName
  const needsLabel = `Needs you · ${needsCount}`
  const sidebarKey = isMacPlatform(currentPlatform()) ? '⌘B' : `${modKeyLabel(currentPlatform())}+B`

  const newChatKey = isMacPlatform(currentPlatform()) ? '⌘⇧N' : 'Ctrl+Shift+N'
  const shortcut = paletteShortcut()

  const { confirm, dialog: confirmDialog } = useConfirm()
  const closeRun = useAppStore((s) => s.closeRun)
  const projectMenu = useContextMenu<string>()
  const clientMenu = useContextMenu<string>()
  const { forget, dialog: forgetDialog } = useForgetEngagement()
  const deleteRow = async (project: Project): Promise<void> => {
    const id = project.id
    const openRuns = openRunsOf(allRuns.filter((r) => r.summary.projectId === id)).length
    let notice: string
    if (projectKindOf(project) === 'engagement') {
      const result = await forget(project, openRuns, true)
      if (result.status === 'cancelled') return
      if (result.status === 'error') return announceMenu(result.message)
      notice = result.notice
    } else {
      let historyRuns: number
      try {
        historyRuns = (await window.orgai.projectRemoval.preview(id)).runsRemoved
      } catch (err) {
        return announceMenu(cleanIpcError(err))
      }
      if (!(await confirm({
        title: `Delete "${project.name}"?`,
        body: deleteProjectBody({ openRuns, historyRuns }) + ' This cannot be undone.',
        confirmLabel: 'Delete project',
        danger: true
      }))) return
      try {
        await useAppStore.getState().removeProject(id)
      } catch (err) {
        return announceMenu(cleanIpcError(err))
      }
      notice = `Deleted ${project.name}.`
    }
    projectQueue.forget(id)
    announceMenu(notice)
    requestAnimationFrame(() => {
      const next = Array.from(document.querySelectorAll<HTMLElement>('#sidebar [data-testid=nav-project]')).find((row) => row.checkVisibility({ visibilityProperty: true }))
      ;(next ?? document.querySelector<HTMLElement>('#sidebar [data-testid=nav-home]'))?.focus()
    })
  }
  const runMenu = useContextMenu<{ projectId: string; runId: string }>()
  const openRunRow = (projectId: string, runId: string): void => {
    if (selectedId !== projectId) selectProject(projectId)
    void openRun(runId)
  }
  /** Close from the run menu: ask first when live work would end, then end the session and hide the tab. */
  const closeRunRow = async (runId: string): Promise<void> => {
    const run = useAppStore.getState().runs[runId]
    const ask = run ? closeConfirmFor(run) : null
    if (ask && !(await confirm({ ...ask, confirmLabel: 'Close run', danger: true, confirmTestId: 'nav-run-close-confirm' }))) return
    await closeRun(runId)
  }
  /** Where focus goes when Close removes the row: the next run row, else the previous one, else the project's row. */
  const runRowFallback = (row: HTMLElement): (() => HTMLElement | null) => {
    const li = row.closest('li')
    const sibs = [li?.nextElementSibling, li?.previousElementSibling]
    const ids = sibs.map((s) => s?.querySelector<HTMLElement>('[data-testid=nav-run]')?.dataset.run).filter((v): v is string => !!v)
    const project = row.closest('.ui-subs')?.parentElement?.querySelector<HTMLElement>('.ui-nav-project-btn') ?? null
    return () => {
      for (const sid of ids) {
        const el = document.querySelector<HTMLElement>(`[data-testid=nav-run][data-run="${sid}"]`)
        if (el) return el
      }
      return project && document.contains(project) ? project : document.querySelector<HTMLElement>('.ui-nav-project-btn')
    }
  }
  /** The same steps as the Dashboard tile's New run. */
  const newRunIn = (projectId: string): void => {
    selectProject(projectId)
    openDraft()
    focusComposer()
  }
  /** openProjectSettings needs a section id; the General pane itself has none, so select the pane directly. */
  const openProjectSettingsGeneral = (projectId: string): void => {
    if (selectedId !== projectId) selectProject(projectId)
    setProjectSettingsPane(projectId, 'general')
    setView('settings')
  }

  // ---- Reorder: the keyboard (Alt+Up / Alt+Down and the menu items) and the pointer drag share one commit ----
  const focusAfterMove = useRef<string | null>(null)
  useLayoutEffect(() => {
    const id = focusAfterMove.current
    if (!id) return
    focusAfterMove.current = null
    const btn = document.querySelector<HTMLElement>(`[data-reorder-id="${CSS.escape(id)}"] .ui-nav-project-btn`)
    if (btn && document.activeElement !== btn) btn.focus({ preventScroll: false })
  })
  const nameOf = (id: string): string => projects.find((p) => p.id === id)?.name ?? 'project'
  /** Writes the new order of one (sub)group: `subset` is that group's ids as shown, `id` goes to `to` among them. */
  const placeRow = (group: OrderGroup, subset: string[], id: string, to: number): void => {
    const cur = orderRef.current
    saveOrder({ ...cur, [group]: moveWithinSubset(shownRef.current[group], subset, id, to) })
  }
  const moveRow = (id: string, dir: 'up' | 'down'): void => {
    const place = placesRef.current.get(id)
    if (!place) return
    const to = place.index + (dir === 'up' ? -1 : 1)
    if (to < 0 || to >= place.subset.length) {
      announce(edgeText(dir, place.groupName))
      return
    }
    focusAfterMove.current = id
    placeRow(place.group, place.subset, id, to)
    announce(movedText(nameOf(id), dir, to + 1, place.subset.length, place.groupName))
  }
  const onProjectKeyDown = (e: ReactKeyboardEvent<HTMLElement>, id: string): void => {
    const dir = reorderDirection(e)
    if (dir) {
      // A dialog or an open menu owns the keys; never move rows under it.
      if (document.querySelector('dialog[open]') || projectMenu.state) return
      e.preventDefault()
      e.stopPropagation()
      moveRow(id, dir)
      return
    }
    void projectMenu.onKeyDown(e, id)
  }
  const onProjectPointerDown = (e: ReactPointerEvent<HTMLElement>, entry: NavEntry): void => {
    if (!entry.reorderable || rail || e.button !== 0 || !e.isPrimary || e.pointerType === 'touch' || projectMenu.state) return
    if (e.ctrlKey && isMacPlatform(currentPlatform())) return
    pressRow({
      event: e.nativeEvent,
      button: e.currentTarget,
      commit: ({ group, ids, id, to }) => {
        focusAfterMove.current = id
        placeRow(group as OrderGroup, ids, id, to)
      },
      done: (r) => {
        const place = placesRef.current.get(r.id)
        if (r.kind === 'moved') announce(movedText(nameOf(r.id), r.to < r.from ? 'up' : 'down', r.to + 1, place?.subset.length ?? 0, place?.groupName ?? ''))
        else if (r.kind === 'cancelled') announce('Move cancelled.')
      }
    })
  }

  const entryById = new Map<string, NavEntry>()
  const projectMenuItems = (projectId: string): MenuEntry[] => {
    const p = projects.find((q) => q.id === projectId)
    if (!p) return []
    const place = places.get(projectId)
    const first = !place || place.index === 0
    const last = !place || place.index === place.subset.length - 1
    return [
      { id: 'open', label: 'Open', icon: ExternalLink, testId: 'nav-project-menu-open', onSelect: () => entryById.get(projectId)?.onOpen() },
      { id: 'new-run', label: 'New run', icon: Plus, testId: 'nav-project-menu-new-run', onSelect: () => newRunIn(projectId) },
      {
        id: 'open-folder',
        label: 'Open folder',
        icon: FolderOpen,
        testId: 'nav-project-menu-open-folder',
        onSelect: () => {
          window.orgai.app
            .openPath(p.path)
            .then((err) => {
              if (err) announceMenu(`Could not open the folder: ${err}`)
            })
            .catch(() => announceMenu('Could not open the folder.'))
        }
      },
      { id: 'settings', label: 'Project settings', icon: Settings, testId: 'nav-project-menu-settings', onSelect: () => openProjectSettingsGeneral(projectId) },
      'separator',
      { id: 'move-up', label: 'Move up', icon: ArrowUp, shortcut: 'Alt+Up', title: 'Move up (Alt+Up)', disabled: first, disabledReason: first ? `Already first in ${place?.groupName ?? 'its group'}` : undefined, testId: 'nav-project-menu-move-up', onSelect: () => moveRow(projectId, 'up') },
      { id: 'move-down', label: 'Move down', icon: ArrowDown, shortcut: 'Alt+Down', title: 'Move down (Alt+Down)', disabled: last, disabledReason: last ? `Already last in ${place?.groupName ?? 'its group'}` : undefined, testId: 'nav-project-menu-move-down', onSelect: () => moveRow(projectId, 'down') },
      'separator',
      { id: 'delete', label: projectKindOf(p) === 'engagement' ? 'Delete engagement…' : 'Delete project…', icon: Trash2, destructive: true, testId: 'nav-project-menu-delete', onSelect: () => void deleteRow(p) }
    ]
  }

  /** Project rows and Assistants rows share one renderer so their DOM, status and open-run lists stay identical. */
  const renderEntry = (entry: NavEntry): ReactElement => {
    const { id, name, project: p } = entry
    const projectRuns = allRuns.filter((r) => r.summary.projectId === id)
    const open = openRunsOf(projectRuns)
    const expanded = !rail && open.length > 0 && !collapsed[id]
    const newest = [...(history[id] ?? []), ...projectRuns.map((r) => r.summary)].sort((a, b) => b.startedAt - a.startedAt)[0]
    const last = newest ? statusOfRun(projectRuns.find((x) => x.summary.id === newest.id) ?? { summary: newest }, p, false) : undefined
    // An open run's tag and name are its chain's first member's (one conversation, one name).
    const firstOf = new Map<string, RunSummary>()
    if (open.length > 0) {
      const known = new Map<string, RunSummary>((history[id] ?? []).map((h) => [h.id, h]))
      for (const r of projectRuns) known.set(r.summary.id, r.summary)
      for (const g of chainGroups([...known.values()])) for (const m of g.members) firstOf.set(m.id, g.first)
    }
    // One unit per level: decisions (the same count as the Needs-you row and the bell), with the run count beside it.
    const st = projectStatus({ open: open.length, decisions: combinedDecisionCount(projectRuns, teamDecisionsFor(teamItems, id)), newest: newest && last ? { startedAt: newest.startedAt, status: last } : undefined })
    // Appearance "Activity dots" off: the row keeps a quiet dot (no working / waiting colour or pulse); counts stay.
    const dotState: StatusState = activityDots ? (DOT_STATE[st.dot] ?? 'idle') : 'idle'
    const active = selectedId === id && inProject(view)
    const viewedId = draftPage[id] ? undefined : viewedByProject[id]
    const baseName = entry.accessibleName ? entry.accessibleName(st.decisions, st.needsLabel) : st.needsLabel ? `${name}, ${st.needsLabel}` : name
    // In the rail the name replaces the visible content, so it says the kind; the full row's icon carries the label.
    const accessibleName = rail && entry.kind === 'engagement' ? `${baseName}, engagement` : baseName
    const projectEntry = entry.testId === 'nav-project'
    const draggable = !!entry.reorderable
    return (
      <div key={id} className={`ui-nav-project${draggable ? ' motion-reorder-item' : ''}`} data-reorder-id={draggable ? id : undefined}>
        <div className="ui-nav-row">
          <button
            type="button"
            className="ui-nav-item ui-nav-project-btn"
            aria-current={active ? 'page' : undefined}
            aria-label={rail ? accessibleName : undefined}
            aria-keyshortcuts={draggable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
            data-testid={entry.testId}
            {...entry.dataAttr}
            data-kind={entry.kind}
            title={[rail ? (entry.kind === 'engagement' ? `${baseName} · Engagement` : baseName) : '', ...entry.titleLines, st.subtitle].filter(Boolean).join('\n')}
            onClick={(e) => {
              // The click that ends a pointer drag must not open the project.
              if (draggable && consumeDragClick()) {
                e.preventDefault()
                return
              }
              entry.onOpen()
            }}
            onPointerDown={draggable ? (e) => onProjectPointerDown(e, entry) : undefined}
            onContextMenu={projectEntry ? (e) => projectMenu.onContextMenu(e, id) : undefined}
            onKeyDown={projectEntry ? (e) => onProjectKeyDown(e, id) : undefined}
          >
            {rail ? (
              <span className="ui-nav-initials">
                {entry.railMark}
                <StatusDot state={dotState} />
              </span>
            ) : (
              <>
                {draggable && <span className="ui-grip" aria-hidden="true" />}
                {entry.icon ? (
                  // A helper or Chat: its own mark, the status dot rides on it.
                  <span className="ui-nav-icon">
                    <Icon icon={entry.icon} size="sm" />
                    {dotState !== 'idle' && <StatusDot state={dotState} />}
                  </span>
                ) : (
                  <StatusDot state={dotState} />
                )}
                <span className="ui-nav-text">
                  <span className="ui-nav-name">{name}</span>
                  {active && st.subtitle && <span className="ui-nav-counts">{st.subtitle}</span>}
                </span>
                {entry.kind === 'engagement' && (
                  <span className="ui-nav-kind" data-testid="nav-kind-mark">
                    <Icon icon={Briefcase} size="xs" label="Engagement" />
                  </span>
                )}
                {st.decisions > 0 && (
                  <Badge tone="attention" title={st.needsLabel}>
                    {st.decisions}
                  </Badge>
                )}
              </>
            )}
          </button>
          {!rail && open.length > 0 && (
            <button
              type="button"
              className="ui-nav-toggle"
              aria-expanded={expanded}
              aria-label={`${expanded ? 'Hide' : 'Show'} open runs of ${name}`}
              onClick={() => setCollapsedRuns((c) => ({ ...c, [id]: expanded }))}
            >
              <Icon icon={expanded ? ChevronDown : ChevronRight} size="xs" />
            </button>
          )}
        </div>
        {expanded && (
          <ul className="ui-subs" aria-label={`Open runs of ${name}`}>
            {open.map((r) => {
              const rs = statusOfRun(r, p, needsYou(r))
              const first = firstOf.get(r.summary.id) ?? r.summary
              const tag = runTag(indexes.get(first.id))
              const here = active && view === 'run' && viewedId === r.summary.id
              const orgChange = isOrgChangeRun(first)
              return (
                <li key={r.summary.id}>
                  <button
                    type="button"
                    className="ui-sub"
                    aria-current={here ? 'true' : undefined}
                    data-testid="nav-run"
                    data-run={r.summary.id}
                    data-kind={orgChange ? 'org-change' : undefined}
                    title={`${tag}: ${orgChange ? `${ORG_CHANGE_KIND_LABEL} · ` : ''}${oneLine(promptLine(first.prompt), 300)}\n${statusText(rs)}`}
                    onClick={() => openRunRow(id, r.summary.id)}
                    onContextMenu={(e) => runMenu.onContextMenu(e, { projectId: id, runId: r.summary.id }, { fallbackFocus: runRowFallback(e.currentTarget) })}
                    onKeyDown={(e) => void runMenu.onKeyDown(e, { projectId: id, runId: r.summary.id }, { fallbackFocus: runRowFallback(e.currentTarget) })}
                  >
                    <span className={`run-dot ${rs.tone}`} aria-hidden="true" />
                    <span className="ui-sub-tag">{tag} ·</span>
                    {orgChange && (
                      <span className="ui-nav-kind" data-testid="nav-run-kind-mark">
                        {/* Decorative: the title already reads "Org chart: ..." (no doubled kind word for screen readers). */}
                        <Icon icon={Network} size="xs" />
                      </span>
                    )}
                    <span className="ui-sub-title">{displayRunName(first)}</span>
                    <span className="sr-only">{statusText(rs)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    )
  }

  const projectEntries: NavEntry[] = projects.map((p) => ({
    id: p.id,
    name: p.name,
    project: p,
    testId: 'nav-project',
    dataAttr: { 'data-name': p.name },
    titleLines: [p.path],
    railMark: initials(p.name, names),
    kind: projectKindOf(p) === 'engagement' ? 'engagement' : undefined,
    reorderable: true,
    // The name opens the project's Home; its open runs are separate rows below it.
    onOpen: () => openProjectHome(p.id)
  }))
  for (const e of projectEntries) entryById.set(e.id, e)
  const rowsOf = (list: Project[]): ReactElement[] => list.map((p) => entryById.get(p.id)).filter((e): e is NavEntry => !!e).map(renderEntry)
  const clients = grouping.engagement.groups
  const moveClient = (key: string, to: number): void => {
    const keys = clients.map((g) => g.key)
    const from = keys.indexOf(key)
    if (from < 0) return
    const dir = to < from ? 'up' : 'down'
    const next = moveWithin(keys, key, to)
    if (next === keys) return announce(edgeText(dir, ENGAGEMENT_GROUP_NAME))
    saveOrder({ ...orderRef.current, clients: next })
    announce(movedText(clients[from].label, dir, to + 1, keys.length, ENGAGEMENT_GROUP_NAME))
    requestAnimationFrame(() => document.querySelectorAll<HTMLElement>('#sidebar .ui-nav-client-header')[to]?.focus())
  }
  const toggleClient = (key: string): void =>
    setCollapsedClients((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      writeCollapsedClients(next)
      return next
    })
  const assistantEntries: NavEntry[] = ASSISTANT_ORDER.map((id) => ({
    id,
    name: assistantLabel(id),
    project: virtualProjects[id] ?? displayProject(id),
    testId: 'nav-assistant',
    dataAttr: { 'data-id': id },
    titleLines: id === 'quick' ? [`New chat (${newChatKey})`] : [],
    railMark: <Icon icon={ASSISTANT_ICONS[id]} size="sm" />,
    icon: ASSISTANT_ICONS[id],
    accessibleName: (decisions) => (decisions > 0 ? `${assistantLabel(id)}, ${decisions} ${decisions === 1 ? 'decision' : 'decisions'}` : assistantLabel(id)),
    onOpen: () => void openAssistant(id)
  }))

  /** A list of reorderable rows: the drag works on its direct children, and the drop line is its last child. */
  const rowList = (group: OrderGroup, list: Project[], extra?: { id?: string; label?: string }): ReactElement => (
    <div className="ui-nav-rows" data-order-group={group} id={extra?.id} role={extra?.label ? 'group' : undefined} aria-label={extra?.label}>
      {rowsOf(list)}
      <span className="ui-dropline motion-reorder-line" aria-hidden="true" />
    </div>
  )

  const emptyLine = (text: string, action: string, testId: string, kind: 'code' | 'engagement'): ReactElement => (
    <div className="ui-nav-empty">
      <p className="ui-nav-empty-text">{text}</p>
      <Button variant="link" size="sm" testId={testId} onClick={() => openNewProject(kind)}>
        {action}
      </Button>
    </div>
  )

  const hasCode = grouping.code.length > 0
  const hasEngagements = grouping.engagement.items.length > 0
  // The rail's project list shows whole rows only (lib/useWholeRows). Re-measured when its rows or the rows above change.
  const groupsRef = useRef<HTMLDivElement>(null)
  useWholeRows(groupsRef, rail, [grouping.code.length, grouping.engagement.items.length, needsCount])

  return (
    <aside className="ui-side" id="sidebar" tabIndex={-1} aria-label="Sidebar" data-collapsed={rail ? 'true' : 'false'}>
      <BrandLockup
        collapsed={rail}
        onExpand={() => setCollapsed(false)}
        railNote={[mockAdapter ? MOCK_TIP : '', devLabel].filter(Boolean).join('. ') || undefined}
        railPip={
          devBuild ? (
            <span className="brand-lockup-pip" data-testid="dev-build-badge" aria-hidden="true">
              D
            </span>
          ) : undefined
        }
        shortcut={sidebarKey}
        tag={
          mockAdapter || devBuild ? (
            <>
              {mockAdapter && (
                <Badge tone="neutral" testId="mock-mode-badge" title={MOCK_TIP}>
                  MOCK
                </Badge>
              )}
              {devBuild && (
                <span role="img" aria-label={devLabel} className="brand-lockup-devtag">
                  <Badge tone="info" testId="dev-build-badge" title={devLabel}>
                    Dev
                  </Badge>
                </span>
              )}
            </>
          ) : undefined
        }
        trailing={<IconButton icon={PanelLeftClose} label={`Collapse sidebar (${sidebarKey})`} size="sm" testId="sidebar-toggle" onClick={toggle} />}
      />
      <button
        type="button"
        className="ui-jump"
        data-testid="sidebar-search"
        aria-label={rail ? `Search or jump to (${shortcut.text})` : undefined}
        aria-keyshortcuts={shortcut.aria}
        title={rail ? `Search or jump to (${shortcut.text})` : undefined}
        onClick={onOpenPalette}
      >
        <Icon icon={Search} size="sm" />
        {!rail && (
          <>
            <span className="ui-jump-text">Search or jump to</span>
            <kbd className="ui-kbd" aria-hidden="true">
              {shortcut.text}
            </kbd>
          </>
        )}
      </button>
      <nav className="ui-nav" aria-label="Main">
        <button
          type="button"
          className="ui-nav-item"
          data-testid="nav-home"
          aria-current={view === 'projects' ? 'page' : undefined}
          aria-label={rail ? 'Home' : undefined}
          title={rail ? 'Home' : undefined}
          onClick={() => setView('projects')}
        >
          <Icon icon={House} size="sm" />
          {!rail && <span className="ui-nav-name">Home</span>}
        </button>
        <div className="ui-nav-split">
          <button
            type="button"
            className="ui-nav-item"
            data-testid="nav-inbox"
            aria-current={view === 'inbox' ? 'page' : undefined}
            aria-label={rail ? (needsCount > 0 ? `Needs you, ${needsCount} waiting` : 'Needs you') : undefined}
            title={rail ? 'Needs you' : undefined}
            onClick={() => setView('inbox')}
          >
            <Icon icon={Inbox} size="sm" />
            {rail ? (
              needsCount > 0 && (
                <span className="ui-nav-rail-count" aria-hidden="true">
                  {needsCount}
                </span>
              )
            ) : (
              <>
                <span className="ui-nav-name">Needs you</span>
                {needsCount > 0 && (
                  <span className="needs-count" data-ping={bellCue.ping ? '' : undefined} onAnimationEnd={bellCue.onPingEnd}>
                    <Badge tone="attention" testId="nav-inbox-count">
                      <span aria-hidden="true">{needsCount}</span>
                    </Badge>
                    <span className="sr-only">{`, ${needsCount} waiting`}</span>
                  </span>
                )}
              </>
            )}
          </button>
          {needsCount > 0 && (
            <Popover
              trigger={
                <>
                  <span className={`needs-bell${bellCue.ring ? ' motion-ring' : ''}`}>
                    <Icon icon={BellRing} size="sm" />
                  </span>
                  <span className="sr-only">{needsLabel}</span>
                </>
              }
              triggerTitle="Everything waiting for you"
              triggerClassName="ui-nav-item needs-row"
              triggerTestId="needs-you-row"
              label="Everything waiting for you"
              placement="bottom-start"
              className="needs-popover"
              testId="needs-you-list"
            >
              {({ close }) => (
                <ul className="needs-list">
                  {waiting.flatMap((r) =>
                    waitingItems(r, projectKindOf(projects.find((p) => p.id === r.summary.projectId))).map((it) => (
                      <li key={it.key}>
                        <button
                          type="button"
                          className="needs-item"
                          data-kind={it.kind}
                          title={`${it.label}\n${decisionLocationLabel(r.summary, projects)} · ${runTag(indexes.get(r.summary.id))}: ${oneLine(promptLine(r.summary.prompt), 300)}`}
                          onClick={() => {
                            close()
                            void jumpToDecision(r.summary.projectId, r.summary.id, it.key)
                          }}
                        >
                          <span className="needs-what">{it.label}</span>
                          <span className="needs-where">
                            {decisionLocationLabel(r.summary, projects)} · <span className="run-index">{runTag(indexes.get(r.summary.id))}</span>: {displayRunName(r.summary)}
                          </span>
                        </button>
                      </li>
                    ))
                  )}
                  {teamItems.map((t) => (
                    <li key={t.key}>
                      <button
                        type="button"
                        className="needs-item"
                        data-kind="team"
                        title={`${t.label}\n${t.projectName}`}
                        onClick={() => {
                          close()
                          openTeamFilesDecision(t.projectId)
                        }}
                      >
                        <span className="needs-what">{t.label}</span>
                        <span className="needs-where">{t.projectName} · Team</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Popover>
          )}
        </div>
        {assistantEntries.filter((e) => e.id === 'quick').map(renderEntry)}
      </nav>

      <nav className="ui-nav" aria-label="Helpers">
        {!rail && <div className="ui-nav-label">Helpers</div>}
        {assistantEntries.filter((e) => e.id !== 'quick').map(renderEntry)}
      </nav>

      {/* The two project groups scroll on their own so the app nav and the account row stay in view. */}
      <div className="ui-side-groups" ref={groupsRef}>
        {rail && (
          <div className="ui-nav-rail-add">
            <Popover
              trigger={<Icon icon={Plus} size="sm" />}
              triggerLabel="New project"
              triggerTitle="New project or engagement"
              triggerClassName="icon-btn size-sm"
              triggerTestId="nav-new-project"
              label="New project"
              role="group"
              hasPopup="dialog"
              placement="bottom-start"
              className="ui-nav-add-menu"
              testId="nav-new-project-menu"
            >
              {({ close }) => (
                <div className="ui-nav-add-items">
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={Plus}
                    testId="nav-new-project-code"
                    onClick={() => {
                      close()
                      openNewProject('code')
                    }}
                  >
                    New code project
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={Briefcase}
                    testId="nav-new-project-engagement"
                    onClick={() => {
                      close()
                      openNewProject('engagement')
                    }}
                  >
                    New engagement
                  </Button>
                </div>
              )}
            </Popover>
          </div>
        )}
        {(!rail || hasCode) && <nav className="ui-nav" aria-label={CODE_GROUP_NAME} data-testid="nav-group-code">
          {!rail && (
            <div className="ui-nav-label">
              <span className="ui-nav-label-text" data-testid="nav-client-code-label">
                {CODE_GROUP_NAME}
              </span>
              <IconButton icon={Plus} label="New code project" size="sm" testId="nav-new-project" onClick={() => openNewProject('code')} />
            </div>
          )}
          {hasCode ? rowList('code', grouping.code) : !rail && emptyLine('No code projects yet.', 'New code project', 'nav-empty-new-project', 'code')}
        </nav>}
        {rail && hasCode && hasEngagements && <hr className="ui-nav-divider" aria-hidden="true" />}
        {(!rail || hasEngagements) && <nav className="ui-nav" aria-label={ENGAGEMENT_GROUP_NAME} data-testid="nav-group-engagement">
          {!rail && (
            <div className="ui-nav-label" title={ENGAGEMENT_HINT}>
              <span className="ui-nav-label-text">{ENGAGEMENT_GROUP_NAME}</span>
              <IconButton icon={Plus} label="New engagement" size="sm" testId="nav-new-engagement" onClick={() => openNewProject('engagement')} />
            </div>
          )}
          {!hasEngagements ? (
            !rail && emptyLine('No engagements yet.', 'New engagement', 'nav-empty-new-engagement', 'engagement')
          ) : !grouping.engagement.showClients ? (
            rowList('engagement', grouping.engagement.items)
          ) : (
            <div className="ui-nav-rows" data-order-group="clients">
            {clients.map((g, gi) => {
              if (rail) {
                return (
                  <div key={g.key} className="ui-nav-client-rail">
                    {gi > 0 && <hr className="ui-nav-divider" aria-hidden="true" />}
                    {rowList('engagement', g.items)}
                  </div>
                )
              }
              const closed = collapsedClients.has(g.key)
              const need = g.items.reduce((n, p) => n + combinedDecisionCount(allRuns.filter((r) => r.summary.projectId === p.id), teamDecisionsFor(teamItems, p.id)), 0)
              const panelId = `nav-client-rows-${gi}`
              return (
                <div key={g.key} className="ui-nav-client motion-reorder-item" data-reorder-id={`client:${JSON.stringify(g.key)}`}>
                  <button
                    type="button"
                    className="ui-nav-client-header"
                    aria-expanded={!closed}
                    aria-controls={panelId}
                    data-testid="nav-client-group"
                    data-client={g.label}
                    title={`${g.label} (${g.items.length}) · Drag or press Alt+Up/Down to move`}
                    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                    onClick={() => { if (!consumeDragClick()) toggleClient(g.key) }}
                    onContextMenu={(e) => clientMenu.onContextMenu(e, g.key)}
                    onKeyDown={(e) => {
                      const dir = reorderDirection(e)
                      if (!dir) return void clientMenu.onKeyDown(e, g.key)
                      e.preventDefault()
                      e.stopPropagation()
                      if (!clientMenu.state && !document.querySelector('dialog[open]')) moveClient(g.key, gi + (dir === 'up' ? -1 : 1))
                    }}
                    onPointerDown={(e) => {
                      if (e.button !== 0 || !e.isPrimary || e.pointerType === 'touch' || clientMenu.state || (e.ctrlKey && isMacPlatform(currentPlatform()))) return
                      pressRow({
                        event: e.nativeEvent,
                        button: e.currentTarget,
                        commit: ({ to }) => moveClient(g.key, to),
                        done: (result) => { if (result.kind === 'cancelled') announce('Move cancelled.') }
                      })
                    }}
                  >
                    <Icon icon={ChevronDown} size="xs" />
                    <span className="ui-nav-client-name">{g.label}</span>
                    <span className="ui-nav-client-count">{` (${g.items.length})`}</span>
                    <span className="ui-nav-client-fill" />
                    {closed && need > 0 && (
                      <Badge tone="attention" title={`${need} ${need === 1 ? 'decision needs' : 'decisions need'} you`}>
                        <span aria-hidden="true">{need}</span>
                        <span className="sr-only">{`, ${need} ${need === 1 ? 'decision' : 'decisions'}`}</span>
                      </Badge>
                    )}
                  </button>
                  {/* Stays mounted: .motion-collapse glides the height and hides the rows (visibility) when closed. */}
                  <div className="motion-collapse" data-collapsed={closed ? 'true' : 'false'}>
                    {rowList('engagement', g.items, { id: panelId, label: g.label })}
                  </div>
                </div>
              )
            })}
              <span className="ui-dropline motion-reorder-line" aria-hidden="true" />
            </div>
          )}
        </nav>}
      </div>

      <UpdateNotice rail={rail} />
      <nav className="ui-nav ui-side-foot" aria-label="App">
        <button
          type="button"
          className="ui-nav-item"
          data-testid="nav-usage"
          aria-current={view === 'usage' ? 'page' : undefined}
          aria-label={rail ? 'Usage' : undefined}
          title={rail ? 'Usage' : undefined}
          onClick={() => openUsage()}
        >
          <Icon icon={ChartColumn} size="sm" />
          {!rail && <span className="ui-nav-name">Usage</span>}
        </button>
        <button
          type="button"
          className="ui-nav-item"
          data-testid="nav-schedules"
          aria-current={view === 'schedules' ? 'page' : undefined}
          aria-label={rail ? 'Schedules' : undefined}
          title={rail ? 'Schedules' : undefined}
          onClick={() => openSchedules()}
        >
          <Icon icon={CalendarClock} size="sm" />
          {!rail && <span className="ui-nav-name">Schedules</span>}
        </button>
        <button
          type="button"
          className="ui-nav-item"
          data-testid="app-settings-button"
          aria-current={view === 'appSettings' ? 'page' : undefined}
          // The visible word is "Settings"; the name says which settings (there are project settings too).
          aria-label="App settings"
          title={rail ? 'App settings' : undefined}
          onClick={() => setView('appSettings')}
        >
          <Icon icon={Settings} size="sm" />
          {!rail && <span className="ui-nav-name">Settings</span>}
        </button>
      </nav>
      <div className="ui-account">
        <Popover
          trigger={
            <>
              <span className="ui-account-top">
                <StatusDot state={ACCOUNT_DOT[account.tone] ?? 'idle'} />
                {rowView.figures.length > 0 ? (
                  <>
                    <span className="ui-account-caption">Plan limit</span>
                    <span className="account-label account-figures" data-testid="account-figures">
                      {rowView.figures.map((f) => (
                        <span key={f.key} className="account-fig" data-level={f.level || undefined} data-window={f.key}>
                          <span className="account-fig-name">{f.name}</span> <span className="account-fig-value">{f.value}</span>
                          {f.level ? <span className="sr-only">{f.level === 'danger' ? ' (limit reached)' : ' (high)'}</span> : null}
                        </span>
                      ))}
                    </span>
                  </>
                ) : (
                  <span className="account-label" data-testid="account-text">
                    {rowView.text}
                  </span>
                )}
              </span>
              {!rail && !mockAdapter && (onProxy ? currentSpends ? <SpendBar spend={currentUsage?.spend} id={current} /> : null : <UsageBar usage={currentUsage} />)}
            </>
          }
          triggerLabel={rail ? railName : mockAdapter ? undefined : rowFull}
          triggerTitle={rowTitle}
          triggerClassName="ui-account-btn"
          triggerTestId="auth-pill"
          label="Account, plan usage and spend"
          placement="top-start"
          className="account-popover"
          testId="account-popover"
        >
          {({ close }) => (
            <div className="account-pop">
              <div className="account-pop-title">{account.label}</div>
              {account.title && <p className="account-pop-note">{account.title}</p>}
              {mockAdapter ? <p className="account-pop-note">Scripted runs: no plan limits, no spend tracked.</p> : <UsageMeter current={current} />}
              <Button
                size="sm"
                variant="ghost"
                icon={Settings}
                onClick={() => {
                  close()
                  requestAppSettingsSection(APP_SETTINGS_SECTIONS.connections)
                  setView('appSettings')
                }}
              >
                App settings: Connections
              </Button>
            </div>
          )}
        </Popover>
      </div>
      {/* Reorder results and refusals are said here (always mounted, so the first message reads out). */}
      <div className="sr-only" role="status" aria-live="polite" data-testid="sidebar-live">
        {live}
      </div>
      <ContextMenu control={projectMenu} label={(id) => `Actions for ${projects.find((p) => p.id === id)?.name ?? 'project'}`} items={projectMenuItems} testId="nav-project-menu" />
      <ContextMenu
        control={runMenu}
        label={(t) => {
          const r = runs[t.runId] ?? null
          return `Actions for ${r ? `${runTag(indexes.get(t.runId))} ${displayRunName(r.summary)}` : 'open run'}`
        }}
        testId="nav-run-menu"
        items={(t) => [
          { id: 'open', label: 'Open', icon: ExternalLink, testId: 'nav-run-menu-open', onSelect: () => openRunRow(t.projectId, t.runId) },
          { id: 'window', label: 'Open in new window', icon: AppWindow, testId: 'nav-run-menu-window', onSelect: () => openRunWindow(t.projectId, t.runId) },
          'separator' as const,
          {
            id: 'close',
            label: 'Close',
            icon: X,
            testId: 'nav-run-menu-close',
            title: 'Ends the session and hides the tab. It stays in History.',
            onSelect: () => void closeRunRow(t.runId)
          }
        ]}
      />
      <ContextMenu control={clientMenu} label={() => 'Company order'} testId="nav-client-menu" items={(key) => {
        const index = clients.findIndex((g) => g.key === key)
        return [
          { id: 'up', label: 'Move up', shortcut: 'Alt+Up', icon: ArrowUp, disabled: index <= 0, onSelect: () => moveClient(key, index - 1) },
          { id: 'down', label: 'Move down', shortcut: 'Alt+Down', icon: ArrowDown, disabled: index < 0 || index === clients.length - 1, onSelect: () => moveClient(key, index + 1) }
        ]
      }} />
      {forgetDialog}
      {confirmDialog}
      {!rail && <ResizeHandle label="Resize sidebar" edge="end" testId="sidebar-resize" {...resize} />}
    </aside>
  )
}
