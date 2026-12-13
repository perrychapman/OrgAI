import type { ReactElement, Ref } from 'react'
import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { UsageOverviewConnection } from '@shared/types'
import { costFigure } from '@shared/view/costFormat'
import { SegmentedControl } from '../ui/SegmentedControl'
import { Popover } from '../ui/Popover'
import { Checkbox } from '../ui/Checkbox'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Icon } from '../ui/Icon'
import { connectionLabel } from '../../lib/connectionLabel'
import {
  PAGE_PERIODS,
  USAGE_KINDS,
  USAGE_KIND_LABELS,
  choiceOfPeriod,
  periodOfChoice,
  type PagePeriodChoice,
  type UsageFilters,
  type UsageKind
} from '../../lib/usageOverview'
import {
  SEARCH_FROM_PROJECTS,
  filterOptions,
  kindsButtonText,
  projectsButtonText,
  showConnectionSelect,
  toggleSelection,
  type ProjectOptionGroup
} from '../../lib/usagePage'
import { ExportMenu } from './ExportMenu'
import type { UsageCsv } from './useUsageCsv'

/** The Projects checklist: a "no ids = all" selection, search from 8 projects, Select all / Clear. */
export function ProjectsPicker({ groups, filters, onChange }: { groups: ProjectOptionGroup[]; filters: UsageFilters; onChange: (ids: string[]) => void }): ReactElement {
  const all = groups.flatMap((g) => g.options.map((o) => o.id))
  const [query, setQuery] = useState('')
  // "Clear" unchecks every row while the filter stays "all projects" until one is picked.
  const [cleared, setCleared] = useState(false)
  const checked = (id: string): boolean => (filters.projectIds.length === 0 ? !cleared : filters.projectIds.includes(id))
  return (
    <div className="usage-pick" data-testid="usage-projects-picker">
      {all.length >= SEARCH_FROM_PROJECTS && <Input type="search" value={query} onChange={setQuery} aria-label="Search projects" placeholder="Search projects" data-testid="usage-projects-search" />}
      <div className="usage-pick-actions">
        <Button
          variant="ghost"
          size="sm"
          testId="usage-projects-all"
          onClick={() => {
            setCleared(false)
            onChange([])
          }}
        >
          Select all
        </Button>
        <Button variant="ghost" size="sm" testId="usage-projects-clear" onClick={() => setCleared(true)}>
          Clear
        </Button>
      </div>
      {cleared && filters.projectIds.length === 0 && <p className="usage-muted">None picked: every project counts.</p>}
      {groups.map((g) => {
        const options = filterOptions(g.options, query)
        if (options.length === 0) return null
        return (
          <fieldset key={g.key} className="usage-pick-group">
            <legend>{g.label}</legend>
            {options.map((o) => (
              <div key={o.id} className="usage-pick-opt" data-testid="usage-project-option" data-id={o.id} data-dim={o.runs === 0 ? '' : undefined}>
                <Checkbox
                  checked={checked(o.id)}
                  onChange={(on) => {
                    const fromCleared = cleared && filters.projectIds.length === 0
                    setCleared(false)
                    if (fromCleared) onChange(on && all.length > 1 ? [o.id] : [])
                    else onChange(toggleSelection(filters.projectIds, all, o.id, on))
                  }}
                  label={
                    <span className="usage-pick-row">
                      <span className="usage-pick-name">{o.name}</span>
                      <span className="usage-pick-cost">{o.cost && o.runs > 0 ? costFigure(o.cost).text : 'No runs'}</span>
                    </span>
                  }
                />
              </div>
            ))}
          </fieldset>
        )
      })}
    </div>
  )
}

/** The Kinds checklist. */
export function KindsPicker({ filters, onChange }: { filters: UsageFilters; onChange: (kinds: UsageKind[]) => void }): ReactElement {
  return (
    <fieldset className="usage-pick-group" data-testid="usage-kinds-picker">
      <legend className="sr-only">Run kinds</legend>
      {USAGE_KINDS.map((k) => (
        <div key={k} className="usage-pick-opt" data-testid="usage-kind-option" data-kind={k}>
          <Checkbox checked={filters.kinds.length === 0 || filters.kinds.includes(k)} onChange={(on) => onChange(toggleSelection(filters.kinds, USAGE_KINDS, k, on))} label={USAGE_KIND_LABELS[k]} />
        </div>
      ))}
    </fieldset>
  )
}

function ConnectionSelect({ filters, connections, onChange }: { filters: UsageFilters; connections: readonly UsageOverviewConnection[]; onChange: (id: string | null) => void }): ReactElement | null {
  const id = useId()
  if (!showConnectionSelect(connections, filters.connection)) return null
  const ids = connections.map((c) => c.connection).filter((c): c is string => c !== null)
  if (filters.connection && !ids.includes(filters.connection)) ids.push(filters.connection)
  return (
    <span className="usage-ctx-field">
      <label className="sr-only" htmlFor={id}>
        Connection
      </label>
      <select id={id} className="select" data-testid="usage-connection" value={filters.connection ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">All connections</option>
        {ids.map((c) => (
          <option key={c} value={c}>
            {connectionLabel(c)}
          </option>
        ))}
      </select>
    </span>
  )
}

/** A select-like trigger: "Projects: All projects" to assistive tech, the value alone on screen. */
function Trigger({ name, children }: { name: string; children: string }): ReactElement {
  return (
    <>
      <span className="sr-only">{name}: </span>
      <span className="usage-trigger-text">{children}</span>
      <Icon icon={ChevronDown} size="sm" />
    </>
  )
}

export interface UsageContextProps {
  /** "1 Dec to 10 Dec · 34 runs · costs are estimates": the visible summary (one line, reserved width). */
  range: string
  runs: number | null
  /** The full scope line for assistive tech and its title. */
  scope: string
  filters: UsageFilters
  onChange: (next: UsageFilters) => void
  groups: ProjectOptionGroup[]
  connections: readonly UsageOverviewConnection[]
  projectName: (id: string) => string
  csv: UsageCsv
  exportDisabled: boolean
  updated: string | null
  liveNote: string | null
  rowRef: Ref<HTMLDivElement>
}

/**
 * The context row (Usage.md section 3 "Context row"): the summary sentence, the period (one radio group; picking moves
 * nothing in the row: the summary has a reserved width and the selected option is never bold), Projects, Kinds, the
 * optional Connection select, then "Updated", the live note and Export. The CSV status line sits under the row.
 */
export function UsageContext(p: UsageContextProps): ReactElement {
  const { filters } = p
  const set = (patch: Partial<UsageFilters>): void => p.onChange({ ...filters, ...patch })
  const runs = p.runs === null ? '' : `${p.runs} ${p.runs === 1 ? 'run' : 'runs'}`
  return (
    <>
      <div className="ui-ctx usage-ctx" data-testid="usage-filters" role="group" aria-label="Usage filters" ref={p.rowRef}>
        <p className="ui-sum is-steady" data-testid="usage-period-label" title={p.scope}>
          {p.range}
          {' · '}
          <b className="usage-sum-runs">{runs}</b>
          {' · costs are estimates'}
        </p>
        <p className="sr-only" data-testid="usage-scope">
          {p.scope}
        </p>
        <div className="ui-ctx-filters">
          <div data-testid="usage-period" className="usage-period">
            <SegmentedControl<PagePeriodChoice>
              label="Period"
              value={choiceOfPeriod(filters.period)}
              options={[...PAGE_PERIODS]}
              onChange={(c) => set({ period: periodOfChoice(c), bucketPick: null })}
            />
          </div>
          <Popover trigger={<Trigger name="Projects">{projectsButtonText(filters, p.projectName)}</Trigger>} triggerClassName="btn sm" triggerTestId="usage-projects" triggerTitle="Projects" label="Projects" className="usage-pick-panel" testId="usage-projects-popover">
            <ProjectsPicker groups={p.groups} filters={filters} onChange={(projectIds) => set({ projectIds })} />
          </Popover>
          <Popover trigger={<Trigger name="Kinds">{kindsButtonText(filters)}</Trigger>} triggerClassName="btn sm" triggerTestId="usage-kinds" triggerTitle="Kinds" label="Kinds" className="usage-pick-panel" testId="usage-kinds-panel">
            <KindsPicker filters={filters} onChange={(kinds) => set({ kinds })} />
          </Popover>
          <ConnectionSelect filters={filters} connections={p.connections} onChange={(connection) => set({ connection })} />
        </div>
        <div className="ui-ctx-actions">
          {p.liveNote && (
            <span className="usage-muted usage-ctx-note" data-testid="usage-live-note" title={p.liveNote}>
              {p.liveNote}
            </span>
          )}
          {p.updated && (
            <span className="usage-muted usage-mono" data-testid="usage-updated">
              {p.updated}
            </span>
          )}
          <ExportMenu
            onCopy={() => void p.csv.copy()}
            onSave={() => void p.csv.save()}
            disabled={p.exportDisabled}
            busy={p.csv.busy}
            testId="usage-export"
            copyTestId="usage-copy-csv"
            saveTestId="usage-save-csv"
          />
        </div>
      </div>
      <p key={p.csv.status?.failed ? 'failed' : 'ok'} className={`usage-csv-status${p.csv.status?.failed ? ' is-failed' : ''}`} role={p.csv.status?.failed ? 'alert' : 'status'} data-testid="usage-csv-status">
        {p.csv.status?.text ?? ''}
      </p>
    </>
  )
}
