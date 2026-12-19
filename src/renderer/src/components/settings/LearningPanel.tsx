import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { tasks } from '@shared/learning'
import type { LearningPolicy, LearningRequest, LearningSnapshot, Observation } from '@shared/learning'
import { formatDuration } from '../../lib/cost'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Cost } from '../ui/Cost'
import { Input } from '../ui/Input'
import { Select } from '../ui/Select'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { Switch } from '../ui/Switch'
import { Table } from '../ui/Table'

const DAY_MS = 86_400_000
const RUN_LIMIT = 20
const modes = [
  { value: 'off', label: 'Off' },
  { value: 'shadow', label: 'Record only' },
  { value: 'adaptive', label: 'Use past results' }
] satisfies { value: LearningPolicy['mode']; label: string }[]
const autonomyOptions = [
  { value: 'ask', label: 'Ask each time' },
  { value: 'guided', label: 'Standard checks' },
  { value: 'automatic', label: 'Preapproved model' }
] satisfies { value: LearningPolicy['autonomy']; label: string }[]
const goals = [
  { value: 'all', label: 'Any preference' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'speed', label: 'Finish sooner' },
  { value: 'cost', label: 'Spend less' }
]
const outcomes = { passed: 'Passed', failed: 'Failed', unknown: 'Unknown', corrected: 'Corrected' }
const titleCase = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)
const options = (anyLabel: string, values: readonly string[]) => [
  { value: 'all', label: anyLabel },
  ...values.map((value) => ({ value, label: titleCase(value) }))
]
const kinds = options('Any task kind', tasks)
const complexities = options('Any complexity', ['small', 'standard', 'complex'])

interface Filters {
  kind: string
  complexity: string
  goal: string
}

const DEFAULT_FILTERS: Filters = { kind: 'all', complexity: 'all', goal: 'all' }
const isKnown = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value >= 0

export function compareLearningRuns(entries: readonly Observation[], now: number, filters: Filters) {
  const recent: Observation[] = []
  const previous: Observation[] = []
  const boundary = now - 30 * DAY_MS
  const earliest = boundary - 30 * DAY_MS
  for (const entry of entries) {
    if (entry.roleId !== 'root' || !Number.isFinite(entry.at) || entry.at < earliest || entry.at > now) continue
    if (filters.kind !== 'all' && entry.task.kind !== filters.kind) continue
    if (filters.complexity !== 'all' && entry.task.complexity !== filters.complexity) continue
    if (filters.goal !== 'all' && entry.goal !== filters.goal) continue
    if (entry.at >= boundary) recent.push(entry)
    else previous.push(entry)
  }
  return { recent, previous }
}

export function summarizeLearningRuns(entries: readonly Observation[]) {
  const knownCosts = entries.flatMap((entry) => isKnown(entry.cost) ? [entry.cost] : [])
  const passed = entries.filter((entry) => entry.outcome === 'passed').length
  const mean = (read: (entry: Observation) => number | undefined) => {
    const values = entries.map(read).filter(isKnown)
    return { value: values.length ? values.reduce((total, value) => total + value, 0) / values.length : undefined, missing: entries.length - values.length }
  }
  return {
    runs: entries.length,
    passed,
    corrected: entries.filter((entry) => entry.outcome === 'corrected').length,
    unknown: entries.filter((entry) => entry.outcome === 'unknown').length,
    retries: entries.reduce((total, entry) => total + entry.retries, 0),
    interventions: entries.reduce((total, entry) => total + entry.interventions, 0),
    recovered: entries.filter((entry) => entry.recovered === true).length,
    recoveryUnknown: entries.filter((entry) => entry.retries > 0 && entry.recovered === undefined).length,
    agents: mean((entry) => entry.agents),
    duration: mean((entry) => entry.duration),
    wait: mean((entry) => entry.wait),
    missingCosts: entries.length - knownCosts.length,
    costPerPass: passed && knownCosts.length ? knownCosts.reduce((total, cost) => total + cost, 0) / passed : null
  }
}

type ApprovalField = 'connection' | 'model' | 'maxUsd'
type PolicyDraft = Omit<LearningPolicy, 'approved'> & Record<ApprovalField, string>

function draftFromPolicy({ approved, ...policy }: LearningPolicy): PolicyDraft {
  return { ...policy, connection: approved?.connection ?? '', model: approved?.model ?? '', maxUsd: approved ? String(approved.maxUsd) : '' }
}

export function policyFromDraft({ connection, model, maxUsd, ...policy }: PolicyDraft): { policy: LearningPolicy } | { field: ApprovalField; error: string } {
  connection = connection.trim()
  model = model.trim()
  maxUsd = maxUsd.trim()
  if (policy.autonomy !== 'automatic' || !(connection || model || maxUsd)) return { policy }
  if (policy.mode !== 'adaptive') return {field:'model', error:'Choose Use past results to preapprove a model, or clear the three approval fields.'}
  if (!connection) return { field: 'connection', error: 'Enter the exact connection ID.' }
  if (!model) return { field: 'model', error: 'Enter the exact model ID.' }
  const cap = Number(maxUsd)
  if (!/^\d*\.?\d+(?:e[+-]?\d+)?$/i.test(maxUsd) || !Number.isFinite(cap) || cap <= 0) {
    return { field: 'maxUsd', error: 'Enter a finite run cap greater than zero in US dollars.' }
  }
  return { policy: { ...policy, approved: { connection, model, maxUsd: cap } } }
}

const approvalFields: { field: ApprovalField; label: string }[] = [
  { field: 'connection', label: 'Exact connection ID' },
  { field: 'model', label: 'Exact model ID' },
  { field: 'maxUsd', label: 'Maximum per run (USD)' }
]

type Request = Omit<Extract<LearningRequest, { action: 'save' }>, 'projectId'>
  | Omit<Extract<LearningRequest, { runId: string }>, 'projectId'>
  | { action: 'read' | 'reset' | 'forgetShared' }
type Destructive =
  | { action: 'correct' | 'forget'; runId: string }
  | { action: 'reset' | 'forgetShared' }

const confirmations = {
  correct: { title: 'Mark this outcome as corrected?', body: 'Records a correction to this run’s outcome for performance comparisons and learning.', label: 'Mark corrected' },
  forget: { title: 'Forget learning for this run?', body: 'Removes this run’s observations from learning history.', label: 'Forget run' },
  reset: { title: 'Reset project learning?', body: 'Clears the observations and lessons learned from this project.', label: 'Reset learning' },
  forgetShared: { title: 'Forget shared statistics?', body: 'Clears the shared anonymized statistics used by learning.', label: 'Forget shared statistics' }
}
const success: Record<Request['action'], string> = {
  read: 'Learning data refreshed.',
  save: 'Learning settings saved.',
  correct: 'Run outcome marked as corrected.',
  accept: 'Run outcome accepted.',
  forget: 'Run observations forgotten.',
  reset: 'Project learning reset.',
  forgetShared: 'Shared statistics forgotten.'
}

function PerformanceComparison({ comparison }: { comparison: ReturnType<typeof compareLearningRuns> }): ReactElement {
  const periods = [summarizeLearningRuns(comparison.recent), summarizeLearningRuns(comparison.previous)]
  type Summary = (typeof periods)[number]
  const missing = (count: number): string => count ? ` (${count} unknown)` : ''
  const average = ({ value, missing: count }: Summary['duration'], format: (value: number) => string): string =>
    `${value === undefined ? 'Unknown' : format(value)}${missing(count)}`
  const metrics: [string, (period: Summary) => ReactNode][] = [
    ['Runs', (p) => p.runs],
    ['Passed', (p) => p.passed],
    ['Cost per passed run', (p) => p.passed === 0 ? 'No passed runs' : (
      <><Cost value={{ costUsd: p.costPerPass, costSource: p.costPerPass === null ? 'unknown' : 'provider', costPartial: p.missingCosts > 0, sourceMixed: true }} />{missing(p.missingCosts)}</>
    )],
    ['Avg. run time', (p) => average(p.duration, formatDuration)],
    ['Avg. wait', (p) => average(p.wait, formatDuration)],
    ['Interventions', (p) => p.interventions],
    ['Avg. team size', (p) => average(p.agents, (value) => value.toLocaleString(undefined, { maximumFractionDigits: 1 }))],
    ['Retries', (p) => p.retries],
    ['Recovered runs', (p) => `${p.recovered}${missing(p.recoveryUnknown)}`],
    ['Corrected outcomes', (p) => p.corrected],
    ['Unknown outcomes', (p) => p.unknown]
  ]
  return (
    <div className="settings-row-block">
      <Table label="Run performance for matching tasks" testId="learning-comparison">
        <Table.Head>
          <Table.Row><Table.Th>Metric</Table.Th><Table.Th>Recent 30 days</Table.Th><Table.Th>Previous 30 days</Table.Th></Table.Row>
        </Table.Head>
        <Table.Body>
          {metrics.map(([label, render]) => (
            <Table.Row key={label}>
              <Table.Th scope="row">{label}</Table.Th>
              {periods.map((period, index) => <Table.Td key={index}>{period.runs || label === 'Runs' ? render(period) : '—'}</Table.Td>)}
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
      <p className="settings-block-hint">
        Cost per passed run divides the total spent on matching runs, including retries, by the number that passed.
        A plus sign indicates a lower bound. Averages use recorded values.
      </p>
    </div>
  )
}

/** Key the request, draft and dialog lifecycle to the project. */
export function LearningPanel({ projectId }: { projectId: string }): ReactElement {
  return <ProjectLearningPanel key={projectId} projectId={projectId} />
}

function ProjectLearningPanel({ projectId }: { projectId: string }): ReactElement {
  const uid = useId()
  const [loaded, setLoaded] = useState<{ snapshot: LearningSnapshot; at: number }>()
  const [draft, setDraft] = useState<PolicyDraft>()
  const [filters, setFilters] = useState(DEFAULT_FILTERS)
  const [pending, setPending] = useState<Request['action']>()
  const [confirmation, setConfirmation] = useState<Destructive>()
  const [validation, setValidation] = useState<{ field: ApprovalField; error: string }>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const active = useRef<symbol | null>(null)
  const feedbackRef = useRef<HTMLDivElement>(null)
  const snapshot = loaded?.snapshot
  const policy = draft ?? (snapshot && draftFromPolicy(snapshot.policy))
  const dialog = confirmation && confirmations[confirmation.action]
  const comparison = useMemo(
    () => loaded && compareLearningRuns(loaded.snapshot.entries, loaded.at, filters),
    [loaded, filters]
  )
  const recent = useMemo(
    () => [...(comparison?.recent ?? [])].sort((a, b) => b.at - a.at).slice(0, RUN_LIMIT),
    [comparison]
  )

  const request = useCallback(async (input: Request, initial = false): Promise<void> => {
    if (active.current !== null) return
    const token = Symbol()
    active.current = token
    setPending(input.action)
    setError('')
    setNotice('')
    try {
      const next = await window.orgai.runs.learning({ projectId, ...input })
      if (active.current !== token) return
      setLoaded({ snapshot: next, at: Date.now() })
      if (input.action === 'save') setDraft(undefined)
      if (!initial) {
        const outcome = 'runId' in input ? next.entries.find(e=>e.roleId==='root' && e.runId===input.runId)?.outcome : undefined
        if ((input.action==='accept' && outcome!=='passed') || (input.action==='correct' && outcome!=='corrected')) {
          setError('The outcome could not be changed. Refresh the history to check its current status.')
        } else setNotice(success[input.action])
        if ('runId' in input) requestAnimationFrame(()=>{
          if (!feedbackRef.current) return
          const target=document.getElementById(uid+'-run-'+input.runId)
          if (document.activeElement===document.body || target?.parentElement?.contains(document.activeElement)) {
            (target ?? feedbackRef.current).focus()
          }
        })
      }
    } catch {
      if (active.current === token) {
        setError(input.action === 'read' ? 'Couldn’t load project learning. Try refreshing.' :
          input.action === 'save' ? 'Couldn’t save learning settings. Try saving again.' :
            'Couldn’t update learning data. Try again.')
      }
    } finally {
      if (active.current === token) {
        active.current = null
        setPending(undefined)
      }
    }
  }, [projectId,uid])

  useEffect(() => {
    void request({ action: 'read' }, true)
    return () => { active.current = null }
  }, [request])

  useEffect(() => {
    if (validation) document.getElementById(`${uid}-${validation.field}`)?.focus()
  }, [uid, validation])

  useEffect(() => {
    if (notice && document.activeElement === document.body) feedbackRef.current?.focus({ preventScroll: true })
  }, [notice])

  const patch = (change: Partial<PolicyDraft>): void => {
    if (!policy || active.current !== null) return
    setDraft({ ...policy, ...change })
    setValidation(undefined)
    setNotice('')
  }
  const save = (): void => {
    if (!policy) return
    const result = policyFromDraft(policy)
    if ('error' in result) {
      setValidation(result)
      return
    }
    setValidation(undefined)
    void request({ action: 'save', policy: result.policy })
  }
  const busy = pending !== undefined
  const row = (name: string): string => `${uid}-${name}-row`
  const displayDate = (at: number): string => new Date(at).toLocaleString()

  return (
    <SettingsRowsCard
      id="settings-section-learning"
      title="Run learning"
      testId="learning-panel"
      action={error && <Button inert={busy} onClick={() => void request({ action: 'read' })}>Refresh learning</Button>}
    >
      <div className="settings-rows-live settings-block-hint" role="status" ref={feedbackRef} tabIndex={-1}>
        {pending === 'read' ? 'Loading learning data…' : pending === 'save' ? 'Saving learning settings…' : pending ? 'Updating learning data…' : notice}
      </div>
      {error && <Banner tone="danger">{error}</Banner>}
      {snapshot && policy && comparison && (
        <>
          <SettingRow
            id={row('mode')}
            title="Learn from runs"
            description={policy.mode === 'adaptive'
              ? 'Use successful runs to choose a team and avoid repeating mistakes. Your model choices, approvals and spending limits still apply.'
              : policy.mode === 'shadow' ? 'Keep project results for comparison without changing how new runs start.'
              : 'Stop recording and using results. Existing history stays available.'}
            width="select"
            control={<Select label="Learn from runs" describedBy={settingDescId(row('mode'))} options={modes} value={policy.mode} disabled={busy}
              onChange={value => {
                const mode = modes.find(option => option.value === value)?.value
                if (!mode) return
                if (draft || snapshot.policy.approved) patch({ mode })
                else void request({ action: 'save', policy: { ...snapshot.policy, mode } })
              }} />}
          />
          <details className="setting-row-more" open={validation ? true : undefined}>
            <summary>Approvals and data sharing</summary>
            <div className="setting-row-more-body">
          <SettingRow
            id={row('autonomy')}
            title="Assignment approvals"
            description="Standard checks limit retries. Ask each time requires your approval for each assignment. Changing away from a preapproved model removes that approval when saved."
            width="select"
            control={<Select label="Assignment approvals" describedBy={settingDescId(row('autonomy'))} options={autonomyOptions} value={policy.autonomy} disabled={busy}
              onChange={(value) => {
                const autonomy = autonomyOptions.find((option) => option.value === value)?.value ?? policy.autonomy
                patch({ autonomy })
              }} />}
          />
          {policy.autonomy === 'automatic' && (
            <div className="settings-rows-group">
              <p className="settings-block-hint" id={`${uid}-approval-help`}>
                With Use past results, you can allow this model to start eligible runs without asking again.
                Fill in all three fields to preapprove a model or clear all three to remove preapproval.
              </p>
              {approvalFields.map(({ field, label }) => {
                const invalid = validation?.field === field
                return (
                  <SettingRow key={field} title={label} width={field === 'maxUsd' ? 'number' : 'select'}
                    hint={invalid && <span role="alert" id={`${uid}-approval-error`}>{validation.error}</span>}
                    control={<Input id={`${uid}-${field}`} aria-label={label} value={policy[field]} disabled={busy}
                      inputMode={field === 'maxUsd' ? 'decimal' : undefined} spellCheck={false} mono invalid={invalid}
                      aria-describedby={`${uid}-approval-help${invalid ? ` ${uid}-approval-error` : ''}`}
                      onChange={(value) => patch({ [field]: value })} />}
                  />
                )
              })}
            </div>
          )}
          <SettingRow
            id={row('shared')}
            title="Share anonymized statistics"
            description={`Opt in to contribute anonymized performance statistics to shared learning. Shared records available: ${snapshot.shared}.`}
            control={<Switch label="Share anonymized statistics" describedBy={settingDescId(row('shared'))} checked={policy.shareStats} disabled={busy}
              onChange={(shareStats) => patch({ shareStats })} />}
          />
            </div>
          </details>
          {draft && <SettingRow title="Unsaved changes" description={snapshot.policy.approved && policy.mode !== 'adaptive' ? 'Clear the model approval under Approvals and data sharing before saving.' : undefined}
            control={<Button variant="primary" inert={busy || !draft} onClick={save}>Save learning settings</Button>} />}

          <details className="setting-row-more">
            <summary>Results and history</summary>
            <div className="setting-row-more-body">
          <div className="settings-rows-group">
            {([
              ['kind', 'Task kind', kinds],
              ['complexity', 'Task complexity', complexities],
              ['goal', 'Run preference', goals]
            ] as const).map(([key, label, choices]) => (
              <SettingRow key={key} title={label} width="select" control={
                <Select label={label} value={filters[key]} options={choices} onChange={(value) => setFilters({ ...filters, [key]: value })} />
              } />
            ))}
            {!comparison.recent.length && !comparison.previous.length && (
              <p className="settings-block-hint" role="status">No matching runs in the last 60 days.</p>
            )}
            {(comparison.recent.length > 0 || comparison.previous.length > 0) && <PerformanceComparison comparison={comparison} />}
          </div>
          <details className="setting-row-more">
            <summary>Lessons ({snapshot.lessons.length})</summary>
            <div className="setting-row-more-body">
              {snapshot.lessons.length
                ? <ul className="settings-plain-list">{snapshot.lessons.map((lesson, index) => <li key={index}>{lesson}</li>)}</ul>
                : <p className="settings-block-hint">No lessons recorded yet.</p>}
            </div>
          </details>
          <details className="setting-row-more">
            <summary>Recent matching runs ({comparison.recent.length})</summary>
            <div className="setting-row-more-body settings-row-block">
              {!recent.length && <p className="settings-block-hint">No matching runs in the recent period.</p>}
              {comparison.recent.length > RUN_LIMIT && <p className="settings-block-hint">Showing the latest {RUN_LIMIT} matching runs.</p>}
              {recent.map((entry) => (
                <details key={entry.runId} className="setting-row-more">
                  <summary id={uid+'-run-'+entry.runId}>{displayDate(entry.at)} · {titleCase(entry.task.kind)} · {outcomes[entry.outcome]}</summary>
                  <div className="setting-row-more-body settings-row-block">
                    <ul className="settings-plain-list">
                      <li>Run {entry.runId}</li>
                      <li>{titleCase(entry.task.complexity)} · {entry.model} · {entry.connection}</li>
                      <li><Cost labelled value={isKnown(entry.cost) ? { costUsd: entry.cost, costSource: 'provider', sourceMixed: true } : { costUsd: null, costSource: 'unknown' }} /></li>
                      <li>Run time {isKnown(entry.duration) ? formatDuration(entry.duration) : 'unknown'} · Wait {isKnown(entry.wait) ? formatDuration(entry.wait) : 'unknown'}</li>
                      <li>Team size {entry.agents} · Retries {entry.retries} · Interventions {entry.interventions}</li>
                      {entry.failure && <li>Failure type {entry.failure}</li>}
                      {entry.recovered !== undefined && <li>{entry.recovered ? 'Recovered' : 'Recovery unsuccessful'}</li>}
                      {entry.shadow && <li>Shadow suggestion: {entry.shadow}</li>}
                    </ul>
                    <div className="settings-tile-actions">
                      {entry.outcome === 'unknown' && !entry.failure && (
                        <Button size="sm" inert={busy} ariaLabel={`Accept outcome for run ${entry.runId}`}
                          onClick={() => void request({ action: 'accept', runId: entry.runId })}>Accept outcome</Button>
                      )}
                      {entry.outcome !== 'corrected' && (
                        <Button size="sm" inert={busy} ariaLabel={`Mark corrected for run ${entry.runId}`}
                          onClick={() => setConfirmation({ action: 'correct', runId: entry.runId })}>Mark corrected</Button>
                      )}
                      <Button size="sm" inert={busy} ariaLabel={`Forget run ${entry.runId}`}
                        onClick={() => setConfirmation({ action: 'forget', runId: entry.runId })}>Forget run</Button>
                    </div>
                  </div>
                </details>
              ))}
            </div>
          </details>
          <SettingRow title="Project learning history" control={
            <Button inert={busy} onClick={() => setConfirmation({ action: 'reset' })}>Reset learning</Button>
          } />
          <SettingRow title="Shared learning history" control={
            <Button inert={busy} onClick={() => setConfirmation({ action: 'forgetShared' })}>Forget shared statistics</Button>
          } />
            </div>
          </details>
        </>
      )}
      <ConfirmDialog
        open={!!confirmation}
        title={dialog?.title ?? ''}
        body={<p>{dialog?.body}</p>}
        confirmLabel={dialog?.label ?? 'Confirm'}
        danger
        confirmTestId="learning-confirm"
        onCancel={() => setConfirmation(undefined)}
        onConfirm={() => {
          if (!confirmation) return
          setConfirmation(undefined)
          void request(confirmation)
        }}
      />
    </SettingsRowsCard>
  )
}
