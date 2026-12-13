import type { KeyboardEvent, ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Project, TeamReview } from '@shared/types'
import { useAppStore } from '../../store/useAppStore'
import { EMPTY_SESSION, useTeamAssistantStore, useTeamReviewSummary, type CardState, type TeamSession } from '../../store/teamAssistant'
import {
  capabilitiesApi,
  clampText,
  foldProgress,
  fromRecommendations,
  fromReview,
  gapsJumpText,
  newRequestId,
  PROACTIVE_VISIBLE,
  readDismissed,
  resultsHeadText,
  sinceLine,
  skillsFirst,
  sourceProblems,
  teamSeenKey,
  unseenSuggestions,
  type AssistantResult,
  type DismissedEntry,
  type ProgressRow
} from '../../lib/capabilities'
import { cleanIpcError } from '../../lib/ipcError'
import { openConnectorSetup } from './openConnectorSetup'
import { Banner } from '../ui/Banner'
import { Button, buttonClass } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { EmptyState } from '../ui/EmptyState'
import { ProgressSteps, type ProgressStep } from '../ui/ProgressSteps'
import { Select } from '../ui/Select'
import { Switch } from '../ui/Switch'
import { AppliedRow, CapabilityCard, DismissedList, DismissedRow, type AppliedInfo } from './CapabilityCard'
import { CapabilityGaps } from './CapabilityGaps'
import { stopRepeat } from './NoRepeat'
import { DEFAULT_CHECK_MODE, checkButtonLabel, checkCall, checkedText, emptyCheckText, isRepeatActivation, modeNote, openSuggestion, openSuggestionCount, outsideNote, type CheckMode } from './suggestions'

/** What the Team assistant is looking at: the whole team, or one role. Follows the chart's selection unless pinned. */
export type TeamScope = { kind: 'team' } | { kind: 'role'; roleId: string }

const outsideKey = (projectId: string): string => `orgai.teamOutside.${projectId}`
function readOutside(projectId: string): boolean {
  try {
    return window.localStorage.getItem(outsideKey(projectId)) === '1'
  } catch {
    return false
  }
}

function readSeenAt(projectId: string): string | null {
  try {
    return window.localStorage.getItem(teamSeenKey(projectId))
  } catch {
    return null
  }
}
function writeSeenAt(projectId: string): void {
  try {
    window.localStorage.setItem(teamSeenKey(projectId), new Date().toISOString())
  } catch {
    /* the visit just is not remembered */
  }
}

const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** A source's state in words (What was checked). */
function sourceState(s: AssistantResult['sources'][number]): string {
  return s.state === 'found' ? `${s.count} found` : s.state === 'empty' ? 'nothing usable' : s.state === 'missing' ? 'not present' : s.state === 'skipped' ? 'skipped' : s.state === 'rateLimited' ? 'busy' : 'did not answer'
}

/** A progress row as a step: the label with its count or its outcome in words (colour is never the only signal). */
function progressStep(p: ProgressRow): ProgressStep {
  const tail = p.state === 'skipped' ? ' (skipped)' : p.state === 'error' ? ' (failed)' : p.state === 'rateLimited' ? ' (busy)' : p.state === 'done' && p.count !== undefined ? ` (${p.count})` : ''
  return { label: `${p.label}${tail}`, state: p.state === 'running' ? 'now' : p.state === 'done' ? 'done' : 'off' }
}

/**
 * The Team assistant's Suggestions pop-up (TeamAssistant.md): mounted with the Team page and shown as a wide dialog. It
 * owns the held result's loading (the last review, then one free `review('opened')` per mount, so the bar's count exists
 * before the pop-up is ever opened) and the two checks, merged behind one "How to check" choice:
 *
 * - Quick check (the default on every opening): `capabilities.review(projectId, 'manual', requestId, outside)`. Free.
 * - AI review: `capabilities.recommend(projectId, requestId, outside, roleId)`. Spends on the user's plan. It is never
 *   remembered between openings, so a stale choice never starts a paid check; it is chosen, then started with Check again.
 *
 * Check again ignores key repeats; while a check runs it becomes Cancel (Escape cancels too, before it closes). A check
 * keeps running when the pop-up closes and its result is stored. Apply is digest-bound in main and sends ids only.
 */
export default function TeamSuggestions({
  project,
  scope,
  open,
  onClose,
  onDesign,
  onCount
}: {
  project: Project
  scope?: TeamScope
  open: boolean
  onClose: () => void
  onDesign: () => void
  /** The whole team's open suggestions (the bar's count). */
  onCount: (n: number) => void
}): ReactElement {
  const replaceProject = useAppStore((s) => s.replaceProject)
  const summary = useTeamReviewSummary(project.id)
  const rootRef = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const openedFor = useRef<string | null>(null)
  const reqRef = useRef<string | null>(null)
  // The latest result, the card states and the dismissals live in the store: they survive a page switch and a remount.
  const session = useTeamAssistantStore((s) => s.sessions[project.id]) ?? EMPTY_SESSION
  const update = useTeamAssistantStore((s) => s.updateSession)
  const result = session.result
  const cards = session.cards
  const dismissed = useMemo(() => new Set(session.dismissed), [session.dismissed])
  const dismissedCandidates = session.dismissedCandidates
  const gapsHidden = useMemo(() => new Set(session.gapsHidden), [session.gapsHidden])
  const pid = project.id
  const setResult = (v: AssistantResult | null | ((p: AssistantResult | null) => AssistantResult | null)): void =>
    update(pid, (s: TeamSession) => ({ result: typeof v === 'function' ? v(s.result) : v }))
  const setCards = (v: (c: Record<string, CardState>) => Record<string, CardState>): void => update(pid, (s) => ({ cards: v(s.cards) }))
  const resultRef = useRef<HTMLHeadingElement>(null)
  const [phase, setPhase] = useState<'idle' | 'working' | 'error'>('idle')
  const [working, setWorking] = useState<CheckMode>('quick')
  const [mode, setMode] = useState<CheckMode>(DEFAULT_CHECK_MODE)
  const [progress, setProgress] = useState<ProgressRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [outside, setOutside] = useState(() => readOutside(project.id))
  const [pinned, setPinned] = useState<string | null>(null)
  const [announce, setAnnounce] = useState('')
  const [sinceText, setSinceText] = useState<string | null>(null)
  // Just-dismissed suggestions: a one-row "Dismissed X. Undo" in its place for a few seconds.
  const [recent, setRecent] = useState<Record<string, { name: string; candidateId: string }>>({})
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const [persisted, setPersisted] = useState<DismissedEntry[]>([])
  const [showAll, setShowAll] = useState(false)
  // The open suggestion of the accordion (null: the first one; 'none': the user closed it).
  const [openId, setOpenId] = useState<string | null | 'none'>(null)
  // The persisted review as read on mount, before an 'opened' re-check replaces it (feeds the since line).
  const [mountReview, setMountReview] = useState<{ trigger: TeamReview['trigger']; checkedAt: string; pendingCount: number } | null>(null)

  useEffect(() => {
    alive.current = true
    const t = timers.current
    return () => {
      alive.current = false
      for (const k of Object.keys(t)) clearTimeout(t[k])
    }
  }, [])

  // Another project: start clean.
  useEffect(() => {
    setOutside(readOutside(project.id))
    setPhase('idle')
    setError(null)
    setPinned(null)
    setSinceText(null)
    setRecent({})
    setPersisted([])
    setShowAll(false)
    setMountReview(null)
  }, [project.id])

  // Every opening starts on Quick check: the AI review is chosen each time (SPEC section 9 item 10). A failed check's
  // banner from an earlier opening goes too, so its Try again can never repeat a paid review the user did not choose now.
  useEffect(() => {
    if (!open) return
    setMode(DEFAULT_CHECK_MODE)
    if (!reqRef.current) {
      setPhase((p) => (p === 'error' ? 'idle' : p))
      setError(null)
    }
  }, [open])

  // The Team page opens: show the last review at once, then re-check once per mount for free (main throttles an
  // unchanged one). Hoisted out of the pop-up so the bar's count exists before it is ever opened.
  useEffect(() => {
    if (openedFor.current === project.id) return
    openedFor.current = project.id
    void capabilitiesApi
      .lastReview(project.id)
      .then((r) => {
        if (!alive.current || !r) return
        setPersisted(readDismissed(r))
        setMountReview({ trigger: r.trigger, checkedAt: r.checkedAt, pendingCount: r.pendingCount })
        // A held review older than the persisted one (a run ended meanwhile) is replaced; an AI review result is kept.
        setResult((prev) => (prev && (prev.origin === 'recommend' || (prev.checkedAt ?? '') >= r.checkedAt) ? prev : fromReview(r)))
      })
      .catch(() => {})
    void capabilitiesApi
      .review(project.id, 'opened')
      .then((r) => {
        if (!alive.current) return
        setPersisted(readDismissed(r))
        setResult((prev) => (prev && prev.origin === 'recommend' ? prev : fromReview(r)))
      })
      .catch(() => {})
  }, [project.id])

  // The "N suggestions since your last run" line is decided once per mount, the first time the pop-up is seen: a review
  // written after a run ended that is newer than the last visit (or main's newCount) shows it. Seeing it stamps the visit.
  const sinceDecided = useRef<string | null>(null)
  useEffect(() => {
    if (!open || sinceDecided.current === project.id) return
    const candidates = [summary && summary.projectId === project.id ? summary : undefined, mountReview ?? undefined]
    if (!candidates.some(Boolean)) return
    sinceDecided.current = project.id
    const seenAt = readSeenAt(project.id)
    const n = Math.max(...candidates.map((c) => unseenSuggestions(c, seenAt)))
    setSinceText(sinceLine(n))
    writeSeenAt(project.id)
  }, [summary, mountReview, open, project.id])
  // While the pop-up is seen, new items count as seen.
  useEffect(() => {
    if (open && summary && summary.projectId === project.id && summary.newCount > 0 && sinceDecided.current === project.id) useTeamAssistantStore.getState().clearNew(project.id)
  }, [summary, open, project.id])

  useEffect(
    () =>
      capabilitiesApi.onProgress((e) => {
        if (e.projectId !== project.id || e.requestId !== reqRef.current) return
        setProgress((rows) => foldProgress(rows, e))
      }),
    [project.id]
  )

  const roleId = pinned !== null ? (pinned === 'team' ? undefined : pinned) : scope?.kind === 'role' ? scope.roleId : undefined
  const scopeRole = roleId ? project.roles.find((r) => r.id === roleId) : undefined
  const scopeValue = scopeRole ? scopeRole.id : 'team'
  const scopeName = scopeRole ? scopeRole.name : 'the whole team'
  // Another scope starts on its top few again.
  useEffect(() => setShowAll(false), [roleId])

  const focusPrimary = useCallback((): void => {
    window.requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>('[data-testid=team-recommend]')?.focus())
  }, [])

  const run = async (kind: CheckMode): Promise<void> => {
    if (reqRef.current) return
    const id = newRequestId()
    reqRef.current = id
    setWorking(kind)
    setPhase('working')
    setProgress([])
    setError(null)
    setAnnounce(kind === 'ai' ? 'Looking at this repo and your tools.' : 'Re-checking the setup.')
    // Check again is disabled while the check runs: keyboard focus moves to Cancel beside it (a held Enter is a repeat
    // and does nothing there).
    window.requestAnimationFrame(() => {
      const a = document.activeElement
      if (!a || a === document.body || a.tagName === 'DIALOG' || (a as HTMLButtonElement).disabled) rootRef.current?.querySelector<HTMLElement>('[data-testid=team-cancel]')?.focus({ preventScroll: true })
    })
    try {
      const known = useTeamAssistantStore.getState().sessions[project.id] ?? EMPTY_SESSION
      const call = checkCall(kind).call
      const out =
        call === 'recommend'
          ? fromRecommendations(await capabilitiesApi.recommend(project.id, id, outside, roleId))
          : // Main keeps what an AI review found that is still valid; the shown list also drops what was dismissed here.
            fromReview(await capabilitiesApi.review(project.id, 'manual', id, outside))
      // Always store, even when the pop-up was closed meanwhile: the result is waiting when the user returns.
      update(project.id, () => ({ result: out, cards: {}, gapsHidden: [] }))
      setShowAll(false)
      setOpenId(null)
      if (!alive.current) return
      setPhase('idle')
      const n = out.recommendations.filter((r) => !known.dismissedCandidates.includes(r.candidateId)).length
      setAnnounce(`${out.partial ? 'Partial results: ' : ''}Found ${n} recommendation${n === 1 ? '' : 's'} and ${out.gaps.length} gap${out.gaps.length === 1 ? '' : 's'}.`)
      // Focus moves to the results heading, unless the user is in a field (a decision never takes focus from one).
      window.requestAnimationFrame(() => {
        const head = resultRef.current
        const a = document.activeElement
        if (!head || (a && a.matches('input, select, textarea') && rootRef.current?.contains(a))) return
        head.scrollIntoView?.({ block: 'nearest' })
        head.focus({ preventScroll: true })
      })
    } catch (e) {
      if (!alive.current) return
      setError(cleanIpcError(e))
      setPhase('error')
    } finally {
      if (reqRef.current === id) reqRef.current = null
    }
  }

  const cancel = (): void => {
    if (reqRef.current) void capabilitiesApi.cancel(reqRef.current).catch(() => {})
    setAnnounce('Cancelled. Anything already found is kept.')
  }

  /** Escape (and the close button) while a check runs cancels it and keeps the pop-up; otherwise it closes. */
  const requestClose = (): void => {
    if (phase === 'working') cancel()
    else onClose()
  }

  const patch = (recId: string, p: CardState): void => setCards((c) => ({ ...c, [recId]: { ...c[recId], ...p } }))

  const apply = async (recId: string, candidateId: string, name: string, roleIds: string[], access: 'read' | 'full', recAccess: 'read' | 'full'): Promise<void> => {
    if (!result) return
    patch(recId, { busy: true, error: null })
    try {
      // Access is sent only when the user changed it; otherwise the recommendation keeps its own.
      const out = await capabilitiesApi.apply({
        projectId: project.id,
        digest: result.digest,
        recommendationId: recId,
        candidateId,
        roleIds,
        ...(access !== recAccess ? { access } : {})
      })
      replaceProject(out.project)
      const names = roleIds.map((id) => project.roles.find((r) => r.id === id)?.name ?? id)
      setCards((c) => {
        // Only the newest apply can be undone: earlier Applied rows lose their Undo.
        const all: Record<string, CardState> = {}
        for (const [k, v] of Object.entries(c)) all[k] = v.applied ? { ...v, applied: { ...v.applied, superseded: true } } : v
        all[recId] = {
          ...all[recId],
          busy: false,
          applied: {
            name: out.applied.name || name,
            roleNames: names,
            access: out.applied.access,
            undoId: out.undoId,
            appliedId: out.applied.kind === 'mcp' ? out.applied.id : undefined,
            connectorId: out.needsSetup?.connectorId,
            libraryId: out.needsSetup?.libraryId,
            needsSetup: out.needsSetup,
            notes: out.notes
          }
        }
        return all
      })
      setAnnounce(`Applied ${clampText(out.applied.name || name, 60)} to ${names.join(', ')}.`)
    } catch (e) {
      patch(recId, { busy: false, error: `${cleanIpcError(e)} Check again and try again.` })
    }
  }

  const undo = async (recId: string): Promise<void> => {
    const info = cards[recId]?.applied
    if (!info) return
    patch(recId, { busy: true, error: null })
    try {
      const out = await capabilitiesApi.undo(project.id, info.undoId)
      replaceProject(out.project)
      setCards((c) => ({ ...c, [recId]: {} }))
      setAnnounce('Undone.')
      setOpenId(recId)
      window.requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>(`[data-rec="${CSS.escape(recId)}"] [data-testid=capability-apply]`)?.focus({ preventScroll: true }))
    } catch (e) {
      patch(recId, { busy: false, error: cleanIpcError(e) })
    }
  }

  const dismiss = (recId: string): void => {
    const candidateId = result?.recommendations.find((r) => r.id === recId)?.candidateId
    const name = clampText((candidateId && result?.items[candidateId]?.name) || 'suggestion', 80)
    capabilitiesApi.dismiss(project.id, recId, candidateId).catch(() => {
      if (!alive.current) return
      // Main kept the suggestion, so the UI must too.
      clearTimeout(timers.current[recId])
      delete timers.current[recId]
      setRecent((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== recId)))
      update(project.id, (s) => ({ dismissed: s.dismissed.filter((id) => id !== recId), dismissedCandidates: candidateId ? s.dismissedCandidates.filter((c) => c !== candidateId) : s.dismissedCandidates }))
      setAnnounce(`Could not dismiss ${name}.`)
      window.requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>(`[data-rec="${CSS.escape(recId)}"] [data-testid=capability-apply]`)?.focus({ preventScroll: true }))
    })
    update(project.id, (s) => ({ dismissed: [...s.dismissed, recId], dismissedCandidates: candidateId ? [...s.dismissedCandidates, candidateId] : s.dismissedCandidates }))
    // The row keeps the suggestion's place for 8 s, so the list does not jump and the heading stays in view.
    setRecent((r) => ({ ...r, [recId]: { name, candidateId: candidateId ?? '' } }))
    window.requestAnimationFrame(() =>
      rootRef.current?.querySelector<HTMLElement>(`[data-testid=capability-dismissed][data-rec="${CSS.escape(recId)}"]`)?.scrollIntoView?.({ block: 'nearest' })
    )
    clearTimeout(timers.current[recId])
    timers.current[recId] = setTimeout(() => {
      delete timers.current[recId]
      if (!alive.current) return
      // The row goes away: if focus was inside it, move it to the next suggestion's Apply (else the previous, else Check again).
      const row = rootRef.current?.querySelector<HTMLElement>(`[data-testid=capability-dismissed][data-rec="${CSS.escape(recId)}"]`)
      if (row && row.contains(document.activeElement)) {
        const heads = Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[data-testid=capability-card] [data-testid=capability-toggle]') ?? [])
        const after = (n: HTMLElement): boolean => !!(row.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)
        const next = heads.find(after) ?? [...heads].reverse().find((n) => !after(n))
        if (next) window.requestAnimationFrame(() => next.focus({ preventScroll: true }))
        else focusPrimary()
      }
      setRecent((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== recId)))
    }, 8000)
    setAnnounce(`Dismissed ${name}.`)
  }

  /** Bring a dismissed suggestion back (the row's Undo or the Dismissed list's Restore). */
  const restore = (candidateId: string, name: string): void => {
    const recs = (result?.recommendations ?? []).filter((r) => r.candidateId === candidateId).map((r) => r.id)
    const wasPersisted = persisted.filter((e) => e.candidateId === candidateId)
    const wasRecent = Object.entries(recent).filter(([k]) => recs.includes(k))
    for (const id of recs) {
      clearTimeout(timers.current[id])
      delete timers.current[id]
    }
    setRecent((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !recs.includes(k))))
    update(project.id, (s) => ({ dismissed: s.dismissed.filter((id) => !recs.includes(id)), dismissedCandidates: s.dismissedCandidates.filter((c) => c !== candidateId) }))
    setPersisted((p) => p.filter((e) => e.candidateId !== candidateId))
    const othersLeft = dismissedEntries.some((e) => e.candidateId !== candidateId)
    // A restored suggestion beyond the proactive cap would stay hidden, so show them all.
    if (capped && !showAll && recs.length > 0 && openRecs.length + 1 > PROACTIVE_VISIBLE) setShowAll(true)
    if (recs[0]) setOpenId(recs[0])
    capabilitiesApi
      .restore(project.id, candidateId)
      .then((r) => {
        if (!alive.current) return
        setPersisted(readDismissed(r))
        setResult((prev) => (!prev || prev.origin === 'review' ? fromReview(r) : prev))
      })
      .catch(() => {
        if (!alive.current) return
        update(project.id, (s) => ({ dismissed: [...s.dismissed, ...recs.filter((id) => !s.dismissed.includes(id))], dismissedCandidates: s.dismissedCandidates.includes(candidateId) ? s.dismissedCandidates : [...s.dismissedCandidates, candidateId] }))
        setPersisted((p) => [...p, ...wasPersisted.filter((e) => !p.some((x) => x.candidateId === e.candidateId))])
        setRecent((r) => ({ ...r, ...Object.fromEntries(wasRecent) }))
        setAnnounce(`Could not restore ${name}.`)
      })
    setAnnounce(`Restored ${name}.`)
    // Focus the restored suggestion's Apply; when it is not in the list, fall back to the Dismissed toggle, the results head or Check again.
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => {
        const root = rootRef.current
        const q = (sel: string): HTMLElement | null | undefined => root?.querySelector<HTMLElement>(sel)
        const target =
          (recs[0] && q(`[data-rec="${CSS.escape(recs[0])}"] [data-testid=capability-apply]`)) ||
          (othersLeft && q('[data-testid=team-dismissed-toggle]')) ||
          q('[data-testid=team-results-head]') ||
          q('[data-testid=team-recommend]')
        target?.focus({ preventScroll: true })
      })
    )
  }

  const finishSetup = (info: AppliedInfo): void => {
    const st = useAppStore.getState()
    if (info.connectorId || info.libraryId) {
      // A connector or library entry keeps its sign-in and secrets in App settings > Connectors.
      openConnectorSetup(info.connectorId, info.libraryId)
    } else {
      // A project-level server with a missing env var: Team > Catalog, its edit form on that variable.
      st.openProjectMcp(project.id, info.appliedId, { edit: true })
    }
  }

  const ordered = result ? (result.origin === 'review' ? skillsFirst(result.recommendations, result.items) : result.recommendations) : []
  const shown = ordered.filter((r) => {
    if (recent[r.id]) return true
    if (dismissed.has(r.id) || dismissedCandidates.includes(r.candidateId) || !result?.items[r.candidateId]) return false
    return cards[r.id]?.applied ? true : !roleId || r.roleIds.includes(roleId)
  })
  const openRecs = shown.filter((r) => !cards[r.id]?.applied && !recent[r.id])
  const proactive = result?.origin === 'review'
  // The proactive list and a list scoped to one role show the top few first.
  const capped = proactive || !!roleId
  const hiddenCount = capped && !showAll ? Math.max(0, openRecs.length - PROACTIVE_VISIBLE) : 0
  const visibleOpen = new Set(openRecs.slice(0, hiddenCount ? PROACTIVE_VISIBLE : openRecs.length).map((r) => r.id))
  const problems = result ? sourceProblems(result.sources) : []
  const working_ = phase === 'working'
  const gaps = (result?.gaps ?? []).filter((g, i) => (!roleId || g.roleId === roleId) && !gapsHidden.has(`${g.roleId}:${i}`))
  const line = openRecs.length > 0 && proactive ? sinceText : null
  const dismissedEntries = useMemo<DismissedEntry[]>(() => {
    const seen = new Set<string>(Object.values(recent).map((r) => r.candidateId))
    const out: DismissedEntry[] = []
    for (const c of dismissedCandidates) {
      const it = result?.items[c]
      if (it && !seen.has(c)) {
        seen.add(c)
        out.push({ candidateId: c, name: clampText(it.name, 80), kind: it.kind, dismissedAt: '' })
      }
    }
    for (const e of persisted) {
      if (seen.has(e.candidateId)) continue
      seen.add(e.candidateId)
      out.push(e)
    }
    return out
  }, [dismissedCandidates, persisted, recent, result])
  const empty = !result || (result.origin === 'review' && shown.length === 0 && gaps.length === 0)

  // The bar's count: the whole team's open suggestions, whatever the pop-up's For shows.
  const teamCount = openSuggestionCount(session)
  useEffect(() => onCount(teamCount), [teamCount, onCount])

  // The accordion: one suggestion open at a time; Apply or Dismiss opens the next one.
  const visibleIds = openRecs.filter((r) => visibleOpen.has(r.id)).map((r) => r.id)
  const idsKey = visibleIds.join('|')
  const prevIds = useRef<string[]>([])
  const current = openId === 'none' ? null : openSuggestion(visibleIds, openId, prevIds.current)
  useEffect(() => {
    if (openId !== 'none' && current !== openId) setOpenId(current)
    prevIds.current = visibleIds
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey])

  const status = working_ ? 'Checking…' : checkedText(result, Date.now(), clock)
  const call = checkCall(mode)
  const emptyText = emptyCheckText(mode, clampText(scopeName, 40))
  /** A quick check that found nothing to change and nothing was dismissed here: say so, and what to do next (walk 5 M4). */
  const nothingFound = !!result && phase !== 'error' && empty && dismissedEntries.length === 0
  const guardRepeat = (e: KeyboardEvent<HTMLButtonElement>): void => {
    if (isRepeatActivation(e)) e.preventDefault()
  }

  return (
    <Dialog
      open={open}
      onClose={requestClose}
      title="Tools and skills for this team"
      description={status ?? undefined}
      size="wide"
      testId="team-suggestions"
      footer={
        <>
          <span className="ui-hint team-assist-foot">Nothing is added until you press Apply. Every Apply can be undone.</span>
          <Button variant="primary" onClick={onClose} testId="team-suggestions-done">
            Done
          </Button>
        </>
      }
    >
      <div className="team-assist" ref={rootRef} data-testid="team-recommend-pane" data-phase={phase} data-mode={mode}>
        <p className="sr-only" role="status" aria-live="polite" data-testid="team-announce">
          {announce}
        </p>
        <div className="team-assist-bar">
          <div className="team-scope" data-testid="team-scope">
            <label className="ui-label" htmlFor="team-scope-select">
              For
            </label>
            <Select
              id="team-scope-select"
              value={scopeValue}
              onChange={(v) => setPinned(v)}
              disabled={working_}
              options={[{ value: 'team', label: 'The whole team' }, ...project.roles.map((r) => ({ value: r.id, label: clampText(r.name, 40) }))]}
            />
            {pinned !== null && (
              <Button size="sm" variant="ghost" onClick={() => setPinned(null)} title="Follow the role selected on the chart again">
                Follow chart
              </Button>
            )}
          </div>
          <div className="seg" role="radiogroup" aria-label="How to check" data-testid="team-mode">
            {(
              [
                { value: 'quick', label: 'Quick check · free', testId: 'team-mode-quick' },
                { value: 'ai', label: 'AI review · uses your plan', testId: 'team-mode-ai' }
              ] as const
            ).map((o) => (
              <label key={o.value} className={`seg-item ${mode === o.value ? 'on' : ''}`}>
                <input type="radio" name={`team-mode-${project.id}`} value={o.value} checked={mode === o.value} disabled={working_} data-testid={o.testId} onChange={() => setMode(o.value)} />
                {o.label}
              </label>
            ))}
          </div>
          <span className="team-assist-switch" onKeyDownCapture={stopRepeat}>
            <Switch
              checked={outside}
              disabled={working_}
              label="Also look outside your library"
              describedBy="team-outside-hint"
              testId="team-include-outside"
              onChange={(v) => {
                setOutside(v)
                try {
                  window.localStorage.setItem(outsideKey(project.id), v ? '1' : '0')
                } catch {
                  /* the choice just is not remembered */
                }
              }}
            />
            <span className="team-assist-switch-text" aria-hidden="true">
              Also look outside your library
            </span>
          </span>
          {/* Check again keeps its place while a check runs (disabled, "Checking…") and Cancel sits beside it, so a quick
              second click never lands on Cancel and a held Enter never starts a second check. */}
          <span className="team-assist-go">
            <button
              key="go"
              type="button"
              className={buttonClass('primary', 'md')}
              data-testid="team-recommend"
              data-call={call.call}
              data-autofocus=""
              aria-describedby="team-mode-note"
              aria-busy={working_ || undefined}
              disabled={working_}
              onKeyDown={guardRepeat}
              onClick={() => void run(mode)}
            >
              {checkButtonLabel(mode, working_)}
            </button>
            {working_ && (
              <button key="cancel" type="button" className={buttonClass('secondary', 'md')} data-testid="team-cancel" onKeyDown={guardRepeat} onClick={cancel}>
                Cancel
              </button>
            )}
          </span>
        </div>
        <p className="team-assist-note" id="team-mode-note" data-testid="team-mode-note">
          {modeNote(mode)}
        </p>
        <p className="team-assist-note team-assist-note-outside" id="team-outside-hint" data-testid="team-outside-note">
          {outsideNote(mode)}
        </p>

        {working_ ? (
          <div className="team-assist-work">
            <ProgressSteps
              testId="team-progress"
              label="Progress"
              column
              steps={progress.length === 0 ? [{ label: working === 'ai' ? 'Starting…' : 'Re-checking…', state: 'now' }] : progress.map(progressStep)}
            />
            <div className="team-pulse" aria-hidden="true" />
            <p className="ui-hint">Esc cancels. Anything already found is kept.</p>
          </div>
        ) : (
          <div className="team-assist-body">
            <div className="team-assist-main">
              {phase === 'error' && (
                <Banner
                  tone="danger"
                  title="Could not finish"
                  testId="team-error"
                  actions={
                    // Try again runs the check chosen now (the mode on screen), never the one that failed.
                    <Button size="sm" onClick={() => void run(mode)}>
                      Try again
                    </Button>
                  }
                >
                  {error}
                </Banner>
              )}
              {result?.fallbackReason && (
                <Banner tone="info" testId="team-fallback" title={`Recommended without the AI because ${result.fallbackReason}.`}>
                  These matches use keywords only.
                </Banner>
              )}
              {result?.partial && (
                <p className="ui-hint" data-testid="team-partial">
                  Partial results: the search stopped early.
                </p>
              )}
              {problems.map((p) => (
                <p key={p.source} className="ui-hint" data-testid="team-source-problem">
                  {p.text}
                </p>
              ))}
              {!result && empty && summary && summary.evidenceCount > 0 && (
                <p className="ui-empty" data-testid="team-empty">
                  {summary.evidenceCount} signal{summary.evidenceCount === 1 ? '' : 's'} from past runs will inform the choice.
                </p>
              )}
              {result && !empty && shown.length === 0 && gaps.length === 0 && (
                <div className="ui-empty team-no-match" data-testid="team-no-match">
                  <span>Nothing matched {clampText(scopeName, 40)}. Add one from What it can use, or ask the Architect.</span>
                  <Button size="sm" onClick={onDesign}>
                    Open the Architect
                  </Button>
                </div>
              )}
              {result && phase !== 'error' && (
                <div className="team-results-row">
                  <h3 className="ui-sect-h" ref={resultRef} tabIndex={-1} data-testid="team-results-head">
                    {nothingFound
                      ? emptyText.heading
                      : openRecs.length === 0
                        ? 'Nothing left to review'
                        : hiddenCount > 0
                          ? `Top ${PROACTIVE_VISIBLE} to review${roleId ? ` for ${clampText(scopeName, 40)}` : ''}`
                          : resultsHeadText(openRecs.length, clampText(scopeName, 40), summary?.pendingCount, !!roleId)}
                  </h3>
                  {line && (
                    <span className="ui-hint" data-testid="team-since">
                      {line}
                    </span>
                  )}
                  {gaps.length > 0 && (
                    <Button
                      size="sm"
                      variant="link"
                      testId="team-gaps-jump"
                      onClick={() => {
                        const h = rootRef.current?.querySelector<HTMLElement>('#capability-gaps-title')
                        h?.scrollIntoView?.({ block: 'nearest' })
                        h?.focus({ preventScroll: true })
                      }}
                    >
                      {gapsJumpText(gaps.length)}
                    </Button>
                  )}
                </div>
              )}
              {nothingFound && (
                <EmptyState
                  inline
                  testId="team-nothing-found"
                  title={emptyText.title}
                  description={emptyText.description}
                  actions={
                    emptyText.canChooseAi ? (
                      <Button
                        size="sm"
                        testId="team-choose-ai"
                        onClick={() => {
                          setMode('ai')
                          focusPrimary()
                        }}
                      >
                        Choose AI review
                      </Button>
                    ) : undefined
                  }
                />
              )}
              <div className="team-sug-list" data-testid="capability-list">
                {shown.map((rec) => {
                  const item = result!.items[rec.candidateId]
                  const st = cards[rec.id] ?? {}
                  const gone = recent[rec.id]
                  if (gone) return <DismissedRow key={rec.id} recId={rec.id} name={gone.name} onUndo={() => restore(gone.candidateId, gone.name)} />
                  if (st.applied) {
                    return (
                      <AppliedRow
                        key={rec.id}
                        info={st.applied}
                        busy={st.busy}
                        error={st.error}
                        onUndo={() => void undo(rec.id)}
                        onSetup={st.applied.needsSetup ? () => finishSetup(st.applied!) : undefined}
                      />
                    )
                  }
                  if (!visibleOpen.has(rec.id)) return null
                  return (
                    <CapabilityCard
                      key={rec.id}
                      item={item}
                      rec={rec}
                      roles={project.roles}
                      busy={st.busy}
                      error={st.error}
                      primary={openRecs[0]?.id === rec.id}
                      open={current === rec.id}
                      onToggle={() => setOpenId(current === rec.id ? 'none' : rec.id)}
                      onApply={(roleIds, access) => void apply(rec.id, rec.candidateId, item.name, roleIds, access, rec.access)}
                      onDismiss={() => dismiss(rec.id)}
                    />
                  )
                })}
              </div>
              {hiddenCount > 0 && (
                <div>
                  <Button size="sm" onClick={() => setShowAll(true)} testId="team-show-all">
                    Show all {openRecs.length}
                  </Button>
                </div>
              )}
            </div>
            <aside className="team-assist-side" aria-label="About this check">
              <CapabilityGaps
                gaps={gaps}
                roles={project.roles}
                onAsk={onDesign}
                onDismiss={(i) => {
                  const g = gaps[i]
                  const idx = (result?.gaps ?? []).indexOf(g)
                  update(project.id, (s) => ({ gapsHidden: [...s.gapsHidden, `${g.roleId}:${idx}`] }))
                }}
              />
              <section className="team-side-block" data-testid="team-looked" aria-labelledby="team-looked-title">
                <h3 className="ui-sect-h team-side-h" id="team-looked-title">
                  What was checked
                </h3>
                {result && result.sources.length > 0 ? (
                  <ul className="team-side-list">
                    {result.sources.map((s) => (
                      <li key={s.source}>
                        <span className="team-side-name">{clampText(s.label, 60)}</span>
                        <span className="mono team-side-state">{sourceState(s)}</span>
                      </li>
                    ))}
                    {summary && summary.evidenceCount > 0 && (
                      <li>
                        <span className="team-side-name">Past runs</span>
                        <span className="mono team-side-state">
                          {summary.evidenceCount} signal{summary.evidenceCount === 1 ? '' : 's'}
                        </span>
                      </li>
                    )}
                  </ul>
                ) : (
                  <p className="ui-hint">Nothing checked yet.</p>
                )}
              </section>
              <DismissedList entries={dismissedEntries} onRestore={(id) => restore(id, dismissedEntries.find((e) => e.candidateId === id)?.name ?? 'suggestion')} />
            </aside>
          </div>
        )}
      </div>
    </Dialog>
  )
}
