import { useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactElement } from 'react'
import { isVirtualProjectId, type UsageProjectRollup } from '@shared/types'
import { costSortValue, formatTokens, type CostInput } from '@shared/view/costFormat'
import { RankedBars, type RankedRow } from '../charts'
import { Card } from '../ui/Card'
import { ContextMenu, useContextMenu, type MenuEntry } from '../ui/ContextMenu'
import { ChartTable, type ChartColumn, type ChartRow } from './ChartTable'
import { CostValue } from './CostValue'
import { rankByCost, rollupCost, tokenSum, OTHER_KEY } from '../../lib/usageCharts'
import type { UsageData, UsageNarrowing } from '../../lib/usageOverview'
import { useAppStore } from '../../store/useAppStore'

export type WhereGroup = 'project' | 'model' | 'role' | 'connection'

const GROUPS: { value: WhereGroup; label: string }[] = [
  { value: 'project', label: 'By project' },
  { value: 'model', label: 'By model' },
  { value: 'role', label: 'By role' },
  { value: 'connection', label: 'By connection' }
]

interface Item {
  key: string
  name: string
  cost: CostInput
  runs: number
  tokens: number
  note?: string
  series?: number
  narrow: UsageNarrowing | null
}

/** Opens the project (or assistant) in the app; a removed project has nowhere to go. */
async function openTarget(p: UsageProjectRollup, then?: 'history'): Promise<void> {
  const s = useAppStore.getState()
  if (p.projectRemoved) return
  if (isVirtualProjectId(p.projectId)) await s.openAssistant(p.projectId)
  else await s.openProject(p.projectId)
  if (then === 'history') useAppStore.getState().setView('history')
}

function itemsOf(group: WhereGroup, data: UsageData, series: ReadonlyMap<string, number>): Item[] {
  if (group === 'project') {
    return rankByCost(data.projects, (p) => ({ costUsd: p.costUsd, tokens: tokenSum(p.tokens) })).map((p) => ({
      key: p.projectId,
      name: p.projectName,
      cost: rollupCost(p),
      runs: p.runs,
      tokens: tokenSum(p.tokens),
      ...(p.projectRemoved ? { note: 'Project removed' } : p.client ? { note: p.client } : {}),
      series: series.get(p.projectId) ?? -1,
      narrow: { projectId: p.projectId }
    }))
  }
  if (group === 'model') {
    return rankByCost(data.models, (m) => ({ costUsd: m.costUsd, tokens: tokenSum(m.tokens) })).map((m) => ({
      key: m.model,
      name: m.model,
      cost: rollupCost(m),
      runs: m.runs,
      tokens: tokenSum(m.tokens),
      narrow: { model: m.model }
    }))
  }
  if (group === 'role') {
    return rankByCost(data.roles, (r) => ({ costUsd: r.costUsd, tokens: tokenSum(r.tokens) })).map((r) => {
      const roleKey = r.roleId ?? r.roleSlug
      const label = `${r.projectName} / ${r.roleName}`
      return {
        key: `${r.projectId}\u0000${roleKey}`,
        name: label,
        cost: rollupCost(r),
        runs: r.runs,
        tokens: tokenSum(r.tokens),
        narrow: { role: { projectId: r.projectId, roleKey, label } }
      }
    })
  }
  return rankByCost(data.connections, (c) => ({ costUsd: c.costUsd, tokens: c.agents })).map((c) => ({
    key: c.connection ?? '',
    name: c.name,
    cost: rollupCost(c),
    runs: c.runs,
    tokens: 0,
    narrow: c.connection ? { connection: c.connection } : null
  }))
}

const TABLE_IDS: Record<WhereGroup, string> = {
  project: 'usage-project-table',
  model: 'usage-model-table',
  role: 'usage-role-table',
  connection: 'usage-connection-table'
}

/**
 * Where it went (Usage.md section 3): one Group by select and the kit's RankedBars, largest first. A row narrows the
 * page; a project row also has the row menu (right click, Menu key, Shift+F10: Narrow, Open project, Open History). A
 * ghost Table button swaps the list for the full table. Names are untrusted plain text; model ids are exact.
 */
export function WhereCard({
  data,
  series,
  onNarrow,
  highlight,
  onHighlight,
  draw,
  announce
}: {
  data: UsageData
  series: ReadonlyMap<string, number>
  onNarrow: (n: UsageNarrowing) => void
  highlight: string | null
  onHighlight: (key: string | null) => void
  draw: boolean
  announce: (text: string) => void
}): ReactElement {
  const [group, setGroup] = useState<WhereGroup>('project')
  const [table, setTable] = useState(false)
  const tableId = useId()
  const selectId = useId()
  const menu = useContextMenu<UsageProjectRollup>()
  const listRef = useRef<HTMLDivElement>(null)
  const items = useMemo(() => itemsOf(group, data, series), [group, data, series])
  const max = items.reduce((m, i) => Math.max(m, i.cost.costUsd ?? 0), 0)
  const rows: RankedRow[] = items.map((i) => {
    const f = costSortValue(i.cost)
    const state: RankedRow['state'] = f === null ? 'unknown' : i.cost.costPartial ? 'partial' : 'known'
    return {
      key: i.key,
      name: i.name,
      value: <CostValue value={i.cost} />,
      share: f === null || max <= 0 ? 0 : f / max,
      state,
      ...(i.series !== undefined ? { series: i.series } : {}),
      ...(i.note ? { note: i.note } : {}),
      ...(i.narrow ? { onPress: () => onNarrow(i.narrow!) } : {})
    }
  })
  const projectOf = (key: string): UsageProjectRollup | undefined => data.projects.find((p) => p.projectId === key)
  const entries = (p: UsageProjectRollup): MenuEntry[] => [
    { id: 'narrow', label: 'Narrow to this project', testId: 'usage-project-narrow', onSelect: () => onNarrow({ projectId: p.projectId }) },
    { id: 'open', label: 'Open project', testId: 'usage-project-open', disabled: !!p.projectRemoved, onSelect: () => void openTarget(p) },
    { id: 'history', label: 'Open History', testId: 'usage-project-history', disabled: !!p.projectRemoved, onSelect: () => void openTarget(p, 'history') }
  ]
  const rowOf = (e: { target: EventTarget }): { el: HTMLElement; p: UsageProjectRollup } | null => {
    if (group !== 'project' || !(e.target instanceof Element)) return null
    const li = e.target.closest<HTMLElement>('li[data-key]')
    const p = li ? projectOf(li.dataset.key ?? '') : undefined
    const el = li?.querySelector<HTMLElement>('button') ?? li
    return p && el ? { el, p } : null
  }
  const columns: ChartColumn[] = [
    { key: 'name', label: GROUPS.find((g) => g.value === group)!.label.replace('By ', '').replace(/^./, (c) => c.toUpperCase()) },
    { key: 'runs', label: 'Runs', numeric: true },
    ...(group === 'connection' ? [] : [{ key: 'tokens', label: 'Tokens', numeric: true }]),
    { key: 'cost', label: 'Cost', numeric: true }
  ]
  const tableRows: ChartRow[] = items.map((i) => ({
    key: i.key,
    data: { id: i.key },
    cells: [i.note ? `${i.name} (${i.note})` : i.name, i.runs, ...(group === 'connection' ? [] : [formatTokens(i.tokens)]), <CostValue key="c" value={i.cost} />],
    sort: [i.name, i.runs, ...(group === 'connection' ? [] : [i.tokens]), costSortValue(i.cost)]
  }))
  const hl = group === 'project' && highlight !== null && highlight !== OTHER_KEY ? highlight : null
  return (
    <Card
      title="Where it went"
      testId="usage-where"
      className="usage-where"
      action={
        <div className="usage-card-tools">
          <label className="sr-only" htmlFor={selectId}>
            Group by
          </label>
          <select id={selectId} className="select usage-sm-select" aria-label="Group by" data-testid="usage-where-group" value={group} onChange={(e) => setGroup(e.target.value as WhereGroup)}>
            {GROUPS.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
          <button type="button" className="btn ghost sm" data-testid="usage-where-table-toggle" aria-expanded={table} aria-controls={tableId} onClick={() => setTable((v) => !v)}>
            {table ? 'List' : 'Table'}
          </button>
        </div>
      }
    >
      <div
        ref={listRef}
        hidden={table}
        data-group={group}
        data-testid={`usage-where-${group}`}
        onContextMenu={(e: MouseEvent<HTMLDivElement>) => {
          const r = rowOf(e)
          if (r) menu.onContextMenu(e, r.p, { invoker: r.el })
        }}
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
          const r = rowOf(e)
          if (r) menu.onKeyDown(e, r.p, { anchor: r.el, invoker: r.el })
        }}
      >
        <RankedBars
          rows={rows}
          highlight={hl}
          onHighlight={group === 'project' ? (k) => onHighlight(k === null ? null : series.has(k) ? k : OTHER_KEY) : undefined}
          draw={draw}
          empty="No runs in this view."
          ariaLabel={`Estimated cost ${GROUPS.find((g) => g.value === group)!.label.toLowerCase()}. Press a row to narrow the page to it.`}
          testId="usage-where-list"
        />
      </div>
      <ChartTable open={table} id={tableId} testId={TABLE_IDS[group]} caption={`Where it went, ${GROUPS.find((g) => g.value === group)!.label.toLowerCase()}`} columns={columns} rows={tableRows} announce={announce} />
      <ContextMenu control={menu} label={(p) => `Actions for ${p.projectName}`} items={entries} testId="usage-project-menu" />
    </Card>
  )
}
