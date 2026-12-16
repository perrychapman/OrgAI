import type { ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KnowledgeGraph, MaintenanceResult, PendingWorktree, Project, WorktreeDiff } from '@shared/types'
import { isRunLive, useAppStore } from '../../store/useAppStore'
import { Banner } from '../ui/Banner'
import { useForgetEngagement } from '../dashboard/useForgetEngagement'
import DiffView from '../DiffView'
import { RefreshCw } from 'lucide-react'
import { Button } from '../ui/Button'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import { ProjectCard } from './ProjectCard'
import { useConfirm } from '../ui/ConfirmDialog'
import { isolateWritersOn, projectKindOf } from '@shared/defaults'
import { cleanIpcError } from '../../lib/ipcError'
import { clearCountsLine } from '../../lib/knowledge'
import { MAINTENANCE_ENGAGEMENT_LINE } from '../../lib/settingsCopy'
import { useOrgChange } from '../team/useOrgChange'
import { focusLaterUnlessMoved } from '../../lib/laterFocus'
import { singleFlight } from './singleFlight'

/** The Maintenance notice after knowledge:clear (docs/design/knowledge.md section 9). */
export const KNOWLEDGE_CLEARED_NOTICE = 'Cleared everything the team recorded.'

/** The engagement danger-zone text; "what the team recorded" names the knowledge graph. */
export const ENGAGEMENT_DANGER_TEXT =
  'Deletes everything OrgAI keeps for this engagement: the plan, context notes, what the team recorded, permission rules, run history and costs, and saved service values. Files in the working and reference folders are not touched.'

/** Leftover report branches, the org chart and setup review, and (in a danger zone at the foot) removing OrgAI's files. */
export function MaintenanceSection({ project }: { project: Project }): ReactElement {
  const loadProjects = useAppStore((s) => s.loadProjects)
  const orgChange = useOrgChange(project)
  const { confirm, dialog } = useConfirm()
  const [worktrees, setWorktrees] = useState<PendingWorktree[] | null>(null)
  const { forget, dialog: forgetDialog } = useForgetEngagement()
  const [forgetError, setForgetError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<MaintenanceResult | null>(null)
  const [diffs, setDiffs] = useState<Record<string, WorktreeDiff | 'loading'>>({})
  // What the team recorded (engagements): the counts the Clear-everything confirm names; null until read.
  const [graph, setGraph] = useState<KnowledgeGraph | null>(null)

  // Engagements write nothing to their folder unless separate git copies are on. Branches are always looked up, and the
  // block shows whenever any exist, so leftovers can be discarded after isolation was turned off.
  const engagement = projectKindOf(project) === 'engagement'

  useEffect(() => {
    if (!engagement) return
    let gone = false
    const read = (): void => {
      window.orgai.knowledge
        .get(project.id)
        .then((g) => {
          if (!gone) setGraph(g)
        })
        .catch(() => {
          if (!gone) setGraph((g) => g ?? { version: 1, nodes: [], edges: [] })
        })
    }
    setGraph(null)
    read()
    const off = window.orgai.onEngagementChanged((ev) => {
      if (ev.projectId === project.id && ev.what === 'knowledge') read()
    })
    return () => {
      gone = true
      off()
    }
  }, [engagement, project.id])

  const graphEmpty = graph !== null && graph.nodes.length === 0 && graph.edges.length === 0
  const noticeRef = useRef<HTMLDivElement>(null)
  const [noticeFocus, setNoticeFocus] = useState(0)
  useEffect(() => {
    if (noticeFocus > 0) noticeRef.current?.focus()
  }, [noticeFocus])

  const clearKnowledge = async (): Promise<void> => {
    const ok = await confirm({
      title: 'Clear everything the team recorded?',
      body: (
        <p data-testid="knowledge-clear-body">
          Deletes {clearCountsLine(graph ?? { nodes: [], edges: [] })}. Agents and you can no longer see these. Context notes stay. Retire items on the Knowledge tab to keep records instead.
        </p>
      ),
      confirmLabel: 'Clear everything',
      danger: true,
      confirmTestId: 'knowledge-clear-confirm'
    })
    if (!ok) {
      focusLaterUnlessMoved(() => document.querySelector<HTMLElement>('[data-testid=knowledge-clear]'))
      return
    }
    setBusy('knowledge-clear')
    setNotice(null)
    try {
      setGraph(await window.orgai.knowledge.clear(project.id))
      setNotice({ ok: true, message: KNOWLEDGE_CLEARED_NOTICE })
      // The button is disabled once the graph is empty, so after a clear focus moves to the notice (reviewer M1).
      setNoticeFocus((n) => n + 1)
    } catch (e) {
      setNotice({ ok: false, message: cleanIpcError(e) })
      focusLaterUnlessMoved(() => document.querySelector<HTMLElement>('[data-testid=knowledge-clear]'))
    } finally {
      setBusy(null)
    }
  }
  const isolating = isolateWritersOn(project)
  const showBranches = !engagement || isolating || (worktrees !== null && worktrees.length > 0)

  const refresh = useCallback(async () => {
    try {
      setWorktrees(await window.orgai.maintenance.listWorktrees(project.id))
    } catch (e) {
      setNotice({ ok: false, message: (e as Error).message })
      setWorktrees([])
    }
  }, [project.id])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const act = async (key: string, fn: () => Promise<MaintenanceResult>): Promise<void> => {
    setBusy(key)
    setNotice(null)
    try {
      setNotice(await fn())
      await refresh()
      await loadProjects()
    } catch (e) {
      setNotice({ ok: false, message: (e as Error).message })
    } finally {
      setBusy(null)
    }
  }

  const hasFootprint = !!project.setup?.architecturePath

  const toggleDiff = async (branch: string): Promise<void> => {
    if (diffs[branch]) {
      setDiffs(({ [branch]: _drop, ...rest }) => rest)
      return
    }
    setDiffs((d) => ({ ...d, [branch]: 'loading' }))
    try {
      const diff = await window.orgai.maintenance.diffWorktree({ projectId: project.id, branch })
      setDiffs((d) => ({ ...d, [branch]: diff }))
    } catch (e) {
      setDiffs((d) => ({ ...d, [branch]: { stat: '', patch: `Could not load the diff: ${(e as Error).message}` } }))
    }
  }

  const discard = async (w: PendingWorktree): Promise<void> => {
    const ok = await confirm({
      title: `Discard ${w.branch}?`,
      body: `Its ${w.commitsAhead} commit${w.commitsAhead === 1 ? '' : 's'} and any uncommitted files are lost. This cannot be undone.`,
      confirmLabel: 'Discard branch',
      danger: true
    })
    if (ok) await act(w.branch, () => window.orgai.maintenance.discardWorktree({ projectId: project.id, branch: w.branch }))
  }

  // Delete branch is never offered for the checked-out or the default / main branch (main refuses them too). Until git
  // says which those are, it is not offered at all.
  const [protectedBranches, setProtectedBranches] = useState<Set<string> | null>(null)
  useEffect(() => {
    let live = true
    setProtectedBranches(null)
    window.orgai.gitInfo
      .summary(project.id)
      .then((g) => live && setProtectedBranches(g ? new Set([g.branch, g.defaultBranch, project.mainBranch].filter((b): b is string => !!b)) : null))
      .catch(() => live && setProtectedBranches(null))
    return () => {
      live = false
    }
  }, [project.id, project.mainBranch, worktrees])
  // Key-repeat guard: a second call while the confirm or the delete is open is refused.
  const deleting = useRef(singleFlight())
  const deleteBranch = (w: PendingWorktree): Promise<void | undefined> =>
    deleting.current.run(async () => {
      const ok = await confirm({
        title: `Delete the branch ${w.branch}?`,
        body: (
          <>
            <p data-testid="delete-branch-body">
              This deletes the branch <code>{w.branch}</code>
              {w.exists ? ' and its finished copy' : ''}. Its {w.commitsAhead} commit{w.commitsAhead === 1 ? '' : 's'} not merged into main
              {w.uncommittedFiles > 0 ? ` and ${w.uncommittedFiles} uncommitted file${w.uncommittedFiles === 1 ? '' : 's'}` : ''} are lost. This cannot be undone.
            </p>
          </>
        ),
        confirmLabel: 'Delete branch',
        cancelLabel: 'Keep branch',
        danger: true,
        confirmTestId: 'delete-branch-confirm'
      })
      if (!ok) return
      await act(w.branch, () => window.orgai.maintenanceExtra.deleteBranch({ projectId: project.id, branch: w.branch }))
    })

  const uninstall = async (): Promise<void> => {
    const ok = await confirm({
      title: 'Remove OrgAI files from this repository?',
      body: 'The project itself stays in OrgAI; its approved architecture is cleared.',
      confirmLabel: 'Remove files',
      danger: true
    })
    if (ok) await act('uninstall', () => window.orgai.maintenance.uninstallRepo(project.id))
  }

  const forgetThis = async (): Promise<void> => {
    setBusy('forget')
    setForgetError(null)
    const openRuns = Object.values(useAppStore.getState().runs).filter(
      (r) => r.summary.projectId === project.id && (isRunLive(r) || r.summary.status === 'paused')
    ).length
    const out = await forget(project, openRuns)
    setBusy(null)
    if (out.status === 'cancelled') {
      focusLaterUnlessMoved(() => document.querySelector<HTMLElement>('[data-testid=forget-engagement]'))
    } else if (out.status === 'error') {
      setForgetError(out.message)
      focusLaterUnlessMoved(() => document.querySelector<HTMLElement>('[data-testid=forget-engagement]'))
    }
    else {
      // Done: the store already left this project for the Dashboard, where the notice shows (its Banner is the live region).
      requestAnimationFrame(() =>
        requestAnimationFrame(() => (document.querySelector<HTMLElement>('[data-testid=new-project]') ?? document.querySelector<HTMLElement>('[data-testid=dash-start-choice] input:checked'))?.focus())
      )
    }
  }

  const architectureLine =
    project.setup?.architecturePath && project.setup.architectureUpdatedAt
      ? ` The ${engagement ? 'plan' : 'architecture document'} was updated ${new Date(project.setup.architectureUpdatedAt).toLocaleDateString()}.`
      : ''
  // The Home tile's "N branches waiting" link lands on the branch list; without one, on the org chart card.
  const branchesId = showBranches ? 'settings-section-maintenance' : 'settings-section-report-branches'
  const orgId = showBranches ? 'settings-section-org-review' : 'settings-section-maintenance'

  return (
    <>
      {engagement && (
        <p className="settings-pane-note" data-testid="maintenance-engagement-line">
          {isolating
            ? 'OrgAI keeps its notes for this engagement in its own data folder. Separate git copies are on, so it adds them and a .git/info/exclude line in the working folder.'
            : MAINTENANCE_ENGAGEMENT_LINE}
        </p>
      )}

      {notice && (
        <div ref={noticeRef} tabIndex={-1} className="settings-notice-target" data-testid="maintenance-notice" data-ok={notice.ok ? 'true' : 'false'}>
          <Banner tone={notice.ok ? 'success' : 'danger'}>{notice.message}</Banner>
        </div>
      )}

      {showBranches && (
        <ProjectCard
          id={branchesId}
          title="Report branches waiting"
          count={worktrees === null ? undefined : worktrees.length}
          testId="report-branches"
          action={
            <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => void refresh()} disabled={busy !== null} testId="report-branches-refresh">
              Refresh
            </Button>
          }
        >
          {worktrees === null ? (
            <p className="settings-quiet">Looking…</p>
          ) : worktrees.length === 0 ? (
            <p className="settings-quiet" data-testid="report-branches-empty">
              No report branches waiting
            </p>
          ) : (
            <ul className="ui-list is-flush settings-bleed settings-plain-list" aria-label="Report branches waiting">
              {worktrees.map((w) => {
                const diff = diffs[w.branch]
                return (
                  <li key={w.branch} className="settings-branch" data-testid="report-branch" data-branch={w.branch}>
                    <div className="ui-row">
                      <span className="ui-row-main">
                        <code className="ui-row-title mono">{w.branch}</code>
                        <span className="ui-row-meta settings-branch-meta">
                          {[
                            w.lastCommitAt ? new Date(w.lastCommitAt).toLocaleString() : '',
                            `${w.commitsAhead} commit${w.commitsAhead === 1 ? '' : 's'} ahead`,
                            w.uncommittedFiles > 0 ? `${w.uncommittedFiles} uncommitted` : '',
                            w.exists ? '' : 'directory missing'
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                        {w.lastSubject && <span className="ui-row-meta settings-branch-subject">{w.lastSubject}</span>}
                        {w.changedFiles.length > 0 && (
                          <span className="ui-row-meta mono settings-branch-files">
                            {w.changedFiles.slice(0, 10).join(', ')}
                            {w.changedFiles.length > 10 ? `, +${w.changedFiles.length - 10} more` : ''}
                          </span>
                        )}
                      </span>
                      <span className="ui-row-end settings-actions">
                        <Button variant="ghost" size="sm" disabled={diff === 'loading'} onClick={() => void toggleDiff(w.branch)}>
                          {diff === 'loading' ? 'Loading…' : diff ? 'Hide diff' : 'View diff'}
                        </Button>
                        <Button
                          size="sm"
                          disabled={busy !== null}
                          onClick={() => void act(w.branch, () => window.orgai.maintenance.integrateWorktree({ projectId: project.id, branch: w.branch }))}
                        >
                          {busy === w.branch ? 'Merging…' : 'Merge into main checkout'}
                        </Button>
                        <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => void discard(w)}>
                          Discard
                        </Button>
                        {protectedBranches !== null && !protectedBranches.has(w.branch) && (
                          <Button variant="danger" size="sm" disabled={busy !== null} testId="delete-branch" onClick={() => void deleteBranch(w)}>
                            Delete branch…
                          </Button>
                        )}
                      </span>
                    </div>
                    {diff && diff !== 'loading' && (
                      <div className="settings-branch-diff">
                        <DiffView stat={diff.stat} patch={diff.patch} />
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {worktrees !== null && worktrees.length > 0 && (
            <p className="settings-block-hint">Left by conflicts or interrupted runs. Merging commits leftovers first; conflicts keep the branch.</p>
          )}
        </ProjectCard>
      )}

      <SettingsRowsCard id={orgId} title="Org chart and setup" testId="org-review-section">
        <SettingRow
          id="maintenance-org-row"
          title="Org chart and setup"
          description={`The Architect proposes changes for you to approve.${architectureLine}`}
          control={
            <Button
              testId="maintenance-org-review"
              ariaDescribedBy={settingDescId('maintenance-org-row')}
              disabled={busy !== null}
              onClick={() => {
                setBusy('review')
                // One start path with the Team tab: while a session is open this only opens it.
                void orgChange
                  .revise('')
                  .catch((e: Error) => setNotice({ ok: false, message: cleanIpcError(e) }))
                  .finally(() => setBusy(null))
              }}
            >
              {busy === 'review' ? 'Starting…' : orgChange.liveRunId ? 'Open the org change session' : 'Review the org chart and setup'}
            </Button>
          }
        />
      </SettingsRowsCard>

      <SettingsRowsCard id="settings-section-danger-zone" title="Danger zone" testId="danger-zone">
        {engagement ? (
          <>
            <SettingRow
              id="forget-engagement-row"
              title="Forget this engagement…"
              description={<span data-testid="danger-zone-text">{ENGAGEMENT_DANGER_TEXT}</span>}
              control={
                <Button variant="danger" disabled={busy !== null} testId="forget-engagement" ariaDescribedBy={settingDescId('forget-engagement-row')} onClick={() => void forgetThis()}>
                  {busy === 'forget' ? 'Forgetting…' : 'Forget this engagement…'}
                </Button>
              }
            />
            {forgetError && (
              <Banner tone="danger" title="Could not forget this engagement" testId="forget-error">
                {forgetError}
              </Banner>
            )}
            <SettingRow
              id="knowledge-clear-row"
              title="Clear everything the team recorded…"
              description={graphEmpty ? <span data-testid="knowledge-clear-empty">Nothing recorded yet.</span> : 'Deletes what the team recorded. Context notes stay.'}
              control={
                <Button
                  variant="danger"
                  disabled={busy !== null || graph === null || graphEmpty}
                  testId="knowledge-clear"
                  ariaDescribedBy={settingDescId('knowledge-clear-row')}
                  onClick={() => void clearKnowledge()}
                >
                  {busy === 'knowledge-clear' ? 'Clearing…' : 'Clear everything…'}
                </Button>
              }
            />
          </>
        ) : (
          <SettingRow
            id="uninstall-row"
            title="Remove OrgAI files from repository"
            description="Deletes the files OrgAI created here. Your own files stay."
            more={
              hasFootprint
                ? `${project.setup?.architecturePath} and a short section in CLAUDE.md, plus a .git/info/exclude entry for agent worktrees.`
                : 'None recorded. Any leftover worktrees and the .git/info/exclude entry are still removed.'
            }
            control={
              <Button variant="danger" disabled={busy !== null} ariaLabel="Remove OrgAI files from repository" ariaDescribedBy={settingDescId('uninstall-row')} onClick={() => void uninstall()}>
                {busy === 'uninstall' ? 'Removing…' : 'Remove'}
              </Button>
            }
          />
        )}
      </SettingsRowsCard>
      {dialog}
      {forgetDialog}
    </>
  )
}
