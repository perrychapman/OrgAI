import type { ReactElement, ReactNode } from 'react'
import { useMemo, useState } from 'react'
import { ArrowLeft, ArrowUpRight, Info } from 'lucide-react'
import type { AgentInstance, KnowledgeServedUsage, RunUsage } from '@shared/types'
import { knowledgeUsageRows } from '../lib/runKnowledge'
import { totalTokens } from '@shared/defaults'
import { costFigure } from '@shared/view/costFormat'
import { useAppStore, useProjectSummaries } from '../store/useAppStore'
import { formatDuration, formatTokens, sumCosts, unpricedModels, type CostInput } from '../lib/cost'
import { requestModelPrice } from '../lib/settingsTarget'
import { agentRow, agentRows, agentSignals, formatHitRate, roleRows, runSignals, skillLoadsFromTranscript, skillRows, timeRows, tokenRows, type AgentRow } from '../lib/usageView'
import { connectionLabel } from '../lib/connectionLabel'
import { noResultAgentsLine } from '../lib/usageEfficiency'
import { planProgress, initials } from '../lib/layout'
import { agentLabel } from '../lib/agentTree'
import { isWorkingAgent } from '../lib/agentActivity'
import { columnsHint, Columns, HeroTile, RankedBars, RunLanes, StatTile } from './charts'
import { onPace, usageLanes, usageSeriesKeys, usageSlots, usageSpark, usageXLabels, type UsageMetric } from '../lib/runUsageModel'
import { usePageArrival } from '../lib/usePageArrival'
import { useReducedMotion } from '../lib/canvas'
import { limitFor, limitText } from './RunMeta'
import { chainOf } from '../lib/runChains'
import { Cost } from './ui/Cost'
import { Icon } from './ui/Icon'
import { Button, buttonClass } from './ui/Button'
import { SegmentedControl } from './ui/SegmentedControl'
import { Table, cellClass } from './ui/Table'

const LEGACY_NOTE = 'Recorded before usage tracking: approximate.'

function Stat({ label, children, testId }: { label: string; children: ReactNode; testId?: string }): ReactElement {
  return (
    <div className="usage-fact" data-testid={testId}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Signals({ lines }: { lines: string[] }): ReactElement | null {
  if (lines.length === 0) return null
  return (
    <ul className="usage-signals" data-testid="usage-signals" aria-label="Efficiency notes">
      {lines.map((l) => (
        <li key={l}>
          <Icon icon={Info} size="sm" />
          <span>{l}</span>
        </li>
      ))}
    </ul>
  )
}

/** Where an unknown or partial cost can be fixed: names each unpriced model and opens its price form. */
function UnpricedNote({ models, partial }: { models: CostInput['models']; partial: boolean }): ReactElement | null {
  const setView = useAppStore((s) => s.setView)
  const ids = unpricedModels(models)
  if (ids.length === 0) return null
  return (
    <div className="usage-unpriced" data-testid="usage-unpriced">
      <p>{partial ? 'The cost is a lower bound: no price is known for' : 'Not priced: no price is known for'}:</p>
      <ul>
        {ids.slice(0, 4).map((id) => (
          <li key={id}>
            <code className="mono" title={id}>
              {id}
            </code>
            <button
              type="button"
              className={buttonClass('link', 'sm')}
              data-testid="usage-set-price"
              onClick={() => {
                requestModelPrice(id)
                setView('appSettings')
              }}
            >
              Set a price
            </button>
          </li>
        ))}
      </ul>
      {ids.length > 4 && <p className="muted">and {ids.length - 4} more.</p>}
    </div>
  )
}

/** Every number the totals hold, behind "More numbers" (tokens by kind, turns, tool calls, retries, times). */
function MoreNumbers({ row, run }: { row?: AgentRow; run?: RunUsage }): ReactElement {
  const tokens = row ? row.tokens : run!.tokens
  const turns = row ? row.turns : run!.turns
  const toolCalls = row ? row.toolCalls : run!.toolCalls
  const retries = row ? row.retries : run!.retries
  const times = run ? timeRows(run) : []
  return (
    <details className="usage-more ui-disc" data-testid="usage-more">
      <summary>More numbers</summary>
      <dl className="usage-facts">
        <Stat label="Cache hit">
          <span title="Share of prompt tokens served from the cache">{formatHitRate(tokens)}</span>
        </Stat>
        {tokenRows(tokens).map((t) => (
          <Stat key={t.kind} label={t.label} testId={`usage-tokens-${t.kind}`}>
            <span title={`${t.value.toLocaleString()} tokens`}>{t.text}</span>
          </Stat>
        ))}
        <Stat label="Turns">{turns}</Stat>
        <Stat label="Tool calls">{toolCalls}</Stat>
        <Stat label="Retries">{retries}</Stat>
        {run && <Stat label="Auto-continues">{run.nudges}</Stat>}
        {times.map((t) => (
          <Stat key={t.id} label={t.label}>
            {t.text}
          </Stat>
        ))}
      </dl>
    </details>
  )
}

function AgentTable({ rows, selectedId, onSelect }: { rows: AgentRow[]; selectedId?: string; onSelect: (id: string) => void }): ReactElement {
  return (
    <Table label="By agent" testId="usage-agents">
      <thead>
        <tr>
          <th scope="col">Agent</th>
          <th scope="col" className={cellClass(true)}>Tokens</th>
          <th scope="col" className={cellClass(true)}>Cost</th>
          <th scope="col" className={cellClass(true)}>Turns</th>
          <th scope="col" className={cellClass(true)}>Tools</th>
          <th scope="col" className={cellClass(true)}>Retries</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className={r.id === selectedId ? 'is-current' : undefined} data-testid="usage-agent-row" data-agent-id={r.id} data-dim={r.producedNothing || undefined}>
            <th scope="row" title={r.sub ? `${r.label} (${r.sub})` : r.label}>
              <button type="button" className={buttonClass('link', 'sm')} onClick={() => onSelect(r.id)} title={`${r.sub ? `${r.label} (${r.sub})` : r.label}${r.producedNothing ? ': ended without a result' : ''}`} aria-current={r.id === selectedId ? 'true' : undefined}>
                {r.label}
              </button>
              {r.sub && <span className="usage-sub"> {r.sub}</span>}
              {r.producedNothing && (
                <span className="usage-nr-tag" data-testid="usage-no-result-tag">
                  {' '}
                  No result
                </span>
              )}
            </th>
            <td className={cellClass(true)} title={r.approximate ? LEGACY_NOTE : undefined}>
              {r.approximate ? '~' : ''}
              {formatTokens(r.total)}
            </td>
            <td className={cellClass(true)}>
              <Cost value={r.cost} />
            </td>
            <td className={cellClass(true)}>{r.turns}</td>
            <td className={cellClass(true)}>{r.toolCalls}</td>
            <td className={cellClass(true)}>{r.retries}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

function SkillsLoaded({ rows }: { rows: ReturnType<typeof skillRows> }): ReactElement | null {
  if (rows.length === 0) return null
  return (
    <Table label="Skills loaded" testId="usage-skills">
      <thead>
        <tr>
          <th scope="col">Skill</th>
          <th scope="col" className={cellClass(true)}>Loads</th>
          <th scope="col">By</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.skillId} data-testid="usage-skill">
            <th scope="row" title={r.name}>
              {r.name}
            </th>
            <td className={cellClass(true)}>{r.loadsText}</td>
            <td>
              {r.agentsText || r.roles}
              {r.agentsText && r.roles && <span className="usage-sub"> {r.roles}</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

/** What the knowledge graph gave agents in this run. Counts only; it never claims a saving. */
function KnowledgeServed({ usage }: { usage: KnowledgeServedUsage }): ReactElement {
  return (
    <dl className="usage-facts" data-testid="usage-knowledge" aria-label="Knowledge">
      {knowledgeUsageRows(usage).map((r) => (
        <Stat key={r.id} label={r.label} testId={`usage-knowledge-${r.id}`}>
          {r.text}
        </Stat>
      ))}
    </dl>
  )
}

function RoleTable({ run, rows: agentRowsList }: { run: RunUsage; rows: AgentRow[] }): ReactElement | null {
  const rows = roleRows(run, agentRowsList)
  if (rows.length === 0) return null
  return (
    <Table label="By role" testId="usage-roles">
      <thead>
        <tr>
          <th scope="col">Role</th>
          <th scope="col" className={cellClass(true)}>Tokens</th>
          <th scope="col" className={cellClass(true)}>Cost</th>
          <th scope="col" className={cellClass(true)}>Agents</th>
          <th scope="col" className={cellClass(true)}>Turns</th>
          <th scope="col" className={cellClass(true)}>Tools</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} data-testid="usage-role-row" data-dim={r.dim || undefined}>
            <th scope="row">{r.name}</th>
            <td className={cellClass(true)}>{formatTokens(r.total)}</td>
            <td className={cellClass(true)}>
              <Cost value={r.role} />
            </td>
            <td className={cellClass(true)}>{r.agents}</td>
            <td className={cellClass(true)}>{r.role.turns}</td>
            <td className={cellClass(true)}>{r.role.toolCalls}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

/** "By connection": shown only when agents ran on two or more connections. An unknown cost is never $0. */
function ConnectionTable({ run }: { run: RunUsage }): ReactElement | null {
  const rows = Object.entries(run.connections ?? {}).filter((e): e is [string, { costUsd: number | null; agents: number }] => !!e[1])
  if (rows.length < 2) return null
  return (
    <Table label="By connection" testId="usage-connections">
      <thead>
        <tr>
          <th scope="col">Connection</th>
          <th scope="col" className={cellClass(true)}>Agents</th>
          <th scope="col" className={cellClass(true)}>Cost</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([id, v]) => (
          <tr key={id} data-testid="usage-connection" data-connection={id}>
            <th scope="row">{connectionLabel(id)}</th>
            <td className={cellClass(true)}>{v.agents}</td>
            <td className={cellClass(true)}>
              <Cost value={{ costUsd: v.costUsd, costSource: v.costUsd === null ? 'unknown' : 'computed', sourceMixed: true }} />
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

/** A headed group of the tab (RunTabs.md C2: one column of sections). */
function Section({ title, aside, children, testId }: { title: string; aside?: ReactNode; children: ReactNode; testId?: string }): ReactElement {
  return (
    <section className="usage-sect" data-testid={testId}>
      <div className="usage-sect-head">
        <h3>{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

/**
 * The run's Usage tab (RunTabs.md Part C): a small dashboard built only from the chart kit. The cost hero against the run
 * limit with an "on pace" projection; Tokens, Time and Agents tiles; Spend over time (Cost / Tokens) from the main-owned
 * series; Where it went by agent; Who worked when; then every number the old panel had, in today's order. Unknown cost
 * is never $0 and a partly priced run reads as a lower bound. Nothing here spends. Selecting an agent scopes the tab.
 */
export default function UsagePanel({ runId, agent }: { runId: string; agent: AgentInstance | undefined }): ReactElement {
  const summary = useAppStore((s) => s.runs[runId]?.summary)
  const usage = summary?.usage
  const agents = useAppStore((s) => s.runs[runId]?.agents)
  const series = useAppStore((s) => s.runs[runId]?.usageSeries)
  const plan = useAppStore((s) => s.runs[runId]?.plan)
  const selectAgent = useAppStore((s) => s.selectAgent)
  const openUsage = useAppStore((s) => s.openUsage)
  const transcript = useAppStore((s) => s.runs[runId]?.transcript)
  const selectedId = useAppStore((s) => s.selectedAgentId)
  // This tab shows this session's cost: a continuation reads it against its own cap only (lib: limitFor).
  const summaries = useProjectSummaries()
  const hasEarlier = !!summary && chainOf(summaries, summary.id).some((m) => m.id !== summary.id && m.startedAt <= summary.startedAt)
  const projectRunCap = useAppStore((s) => (summary ? s.projects.find((p) => p.id === summary.projectId)?.maxBudgetUsd : undefined))
  const reduced = useReducedMotion()
  const [metric, setMetric] = useState<UsageMetric>('cost')
  const rows = useMemo(() => (agents ? agentRows(agents) : []), [agents])
  // The lead agent shows the whole run; any other agent selected on the chart scopes the tab to itself. The prop wins for
  // callers that pass one; otherwise the chart's selection.
  const chosen = (selectedId && agents ? agents[selectedId] : undefined) ?? agent
  const scoped = chosen && chosen.id !== 'root' && chosen.parentId ? chosen : undefined
  const scopedRow = scoped ? agentRow(scoped) : undefined
  const noResultLine = useMemo(() => noResultAgentsLine(rows.filter((r) => r.producedNothing).map((r) => r.label)), [rows])
  const skills = useMemo(() => {
    if (!usage) return []
    const seen = skillLoadsFromTranscript(transcript ?? [], scoped?.id)
    return skillRows(usage, seen, !!scoped)
  }, [usage, transcript, scoped])
  const nameOf = (id: string): string => (agents?.[id] ? agentLabel(agents[id]) : id === 'other' ? 'Other' : 'An agent')
  const keys = useMemo(() => usageSeriesKeys(series, nameOf), [series, agents])
  const live = !!summary && !summary.endedAt
  const startedAt = summary?.startedAt ?? 0
  const slots = useMemo(() => usageSlots(series, keys, metric, startedAt), [series, keys, metric, startedAt])
  const arriving = usePageArrival('runUsage', `${runId}:${(series?.points.length ?? 0) > 0 ? "series" : "none"}`)
  const draw = arriving && !reduced

  if (!summary || (!usage && rows.length === 0)) {
    return (
      <div className="run-usage" data-testid="usage-panel">
        <p className="panel-note" data-testid="usage-empty">
          No usage recorded for this run yet.
        </p>
      </div>
    )
  }

  const legacy = usage?.legacy === true
  const fallbackCost = sumCosts(rows.map((r) => r.cost))
  const cost: CostInput = scopedRow ? scopedRow.cost : (usage ?? fallbackCost)
  const tokens = scopedRow ? scopedRow.total : usage ? totalTokens(usage.tokens) : rows.reduce((n, r) => n + r.total, 0)
  const fig = costFigure(cost)
  const limit = scoped ? null : limitFor(summary, 'session', hasEarlier, projectRunCap)
  const share = limit !== null && fig.value !== null ? fig.value / limit : null
  const progress = plan ? planProgress(plan) : { done: 0, total: 0 }
  const pace = scoped ? null : onPace({ costUsd: fig.value, partial: fig.lowerBound, live, done: progress.done, total: progress.total })
  const wall = usage ? timeRows(usage).find((t) => t.id === 'wall') : undefined
  const trailingWait = usage?.trailingIdleMs ?? 0
  const list = Object.values(agents ?? {})
  const working = list.filter((a) => isWorkingAgent(a.state)).length
  const top = [...rows].sort((a, b) => b.total - a.total)[0]
  const maxCost = Math.max(0, ...rows.map((r) => r.cost.costUsd ?? 0))
  const ranked = rows.map((r, i) => {
    const c = costFigure(r.cost)
    return {
      key: r.id,
      name: r.label,
      value: c.text,
      share: c.value !== null && maxCost > 0 ? c.value / maxCost : 0,
      series: keys.findIndex((k) => k.key === r.id) >= 0 ? keys.findIndex((k) => k.key === r.id) : i % 5,
      state: (c.kind === 'unknown' ? 'unknown' : c.lowerBound ? 'partial' : 'known') as 'known' | 'partial' | 'unknown',
      onPress: () => selectAgent(r.id),
      note: r.producedNothing ? 'Ended without a result' : undefined
    }
  })
  const runEnd = summary.endedAt ?? Date.now()
  const lanes = usageLanes(
    list.map((a) => ({ id: a.id, name: agentLabel(a), mark: initials(a.name), parentId: a.parentId, startedAt: a.startedAt, endedAt: a.endedAt, producedNothing: rows.find((r) => r.id === a.id)?.producedNothing })),
    startedAt,
    runEnd
  )
  const unpricedAgents = rows.filter((r) => costFigure(r.cost).kind === 'unknown').length

  return (
    <div className="run-usage" data-testid="usage-panel">
      {scoped && scopedRow && (
        <div className="usage-scope" data-testid="usage-scope">
          <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => selectAgent('root')} testId="usage-whole-run">
            Whole run
          </Button>
          <span className="usage-scope-name" title={scoped.name}>
            {scopedRow.label}
          </span>
        </div>
      )}
      {(legacy || scopedRow?.approximate) && (
        <p className="panel-note" data-testid="usage-legacy">
          {LEGACY_NOTE}
        </p>
      )}
      {!usage && !scoped && (
        <p className="panel-note" data-testid="usage-legacy">
          No run totals. Agent figures below are approximate.
        </p>
      )}
      <div className="usage-figures" data-testid="usage-totals">
        <HeroTile
          label="Estimated cost"
          periodWord="so far"
          cost={cost}
          variant="tile"
          meter={limit !== null ? { value: share, level: 'auto', text: share !== null ? `${Math.round(share * 100)}% of the ${limitText(limit)} run limit` : `Run limit ${limitText(limit)}; the cost so far is not priced` } : null}
          pace={pace !== null ? `On pace for about ${costFigure({ costUsd: pace, costSource: 'computed' }).text} (a projection: the cost so far over the share of plan steps done)` : null}
          arriving={draw}
          still={!draw}
          drawSeq={0}
          testId="usage-stat-cost"
        />
        <div className="usage-tiles">
          <StatTile
            label="Tokens"
            value={formatTokens(tokens)}
            delta={!scoped && top ? { dir: 'same', text: `${formatTokens(top.total)} by ${top.label}` } : null}
            sparkline={series && series.points.length > 1 ? { points: usageSpark(series, 'tokens'), draw } : null}
            size="tile"
            arriving={draw}
            still={!draw}
            drawSeq={0}
          />
          {/* Usage's wallMs runs from the start to the end of the agents' activity: it leaves out the quiet stretch at the end while the
              session only waited for you. The run details time (the status sentence) keeps counting through that wait, so the two
              differ by exactly that stretch (walk M9: 4 s here, 17 s there). Named for what it measures, with the difference said. */}
          <StatTile
            label="Working time"
            value={wall?.text ?? '—'}
            state={wall ? 'known' : 'empty'}
            title="From the start to the agents' last activity. The time in Run details also counts the wait at the end."
            delta={wall && !scoped && trailingWait > 0 ? { dir: 'same', text: `Without the last ${formatDuration(trailingWait)} of waiting` } : null}
            size="tile"
            arriving={draw}
            still={!draw}
            drawSeq={0}
            testId="usage-stat-working-time"
          />
          <StatTile label="Agents" value={String(list.length)} delta={{ dir: 'same', text: `${working} working now` }} size="tile" arriving={draw} still={!draw} drawSeq={0} />
        </div>
      </div>
      {!scoped && (
        <Section
          title="Spend over time"
          testId="usage-over-time"
          aside={<SegmentedControl size="sm" label="Measure" value={metric} options={[{ value: 'cost', label: 'Cost' }, { value: 'tokens', label: 'Tokens' }]} onChange={setMetric} />}
        >
          {slots.length > 0 && metric === 'cost' && slots.every((x) => x.state === 'unknown' || x.state === 'empty') ? (
            <p className="panel-note" data-testid="usage-over-time-unpriced">
              Not priced: the cost per interval is unknown. Tokens shows the work over time.
            </p>
          ) : slots.length > 0 ? (
            <Columns
              slots={slots}
              metric={metric}
              series={keys}
              height={120}
              xLabels={usageXLabels(slots, startedAt, live)}
              ariaLabel={`${metric === 'cost' ? 'Cost' : 'Tokens'} per ${Math.round((series?.intervalMs ?? 30_000) / 1000)} seconds, by agent`}
              hint={columnsHint('interval', false)}
              draw={draw}
              drawKey={metric === 'cost' ? 0 : 1}
              poolSize={Math.max(slots.length, 4)}
              testId="usage-columns"
            />
          ) : (
            <p className="panel-note">The run records its spend every 30 seconds once it starts spending.</p>
          )}
        </Section>
      )}
      {!scoped && rows.length > 0 && (
        <Section title="Where it went" aside={<span className="muted">by agent</span>} testId="usage-where">
          <RankedBars rows={ranked} draw={draw} ariaLabel="Cost by agent" limit={8} />
        </Section>
      )}
      {!scoped && lanes.lanes.length > 1 && (
        <Section title="Who worked when" testId="usage-lanes">
          <RunLanes lanes={lanes.lanes} axis={lanes.axis} legend={['lead', 'report', 'none']} ariaLabel={`${lanes.lanes.length} agents over ${lanes.axis[lanes.axis.length - 1]?.label ?? ''}: ${lanes.lanes.map((l) => l.name).join(', ')}`} draw={draw} />
        </Section>
      )}
      <p className="usage-note">
        {unpricedAgents > 0 && (
          <span>
            {unpricedAgents} agent{unpricedAgents === 1 ? ' has' : 's have'} no known price, so cost is a lower bound.{' '}
          </span>
        )}
        {summary.projectId && (
          <button type="button" className={buttonClass('link', 'sm')} data-testid="run-usage-all" onClick={() => openUsage({ projectIds: [summary.projectId] })}>
            All usage
            <Icon icon={ArrowUpRight} size="xs" />
          </button>
        )}
      </p>
      {scoped && scopedRow ? <Signals lines={agentSignals(scopedRow)} /> : usage ? <Signals lines={runSignals(usage, rows)} /> : null}
      <UnpricedNote models={scopedRow ? scopedRow.cost.models : (usage?.models ?? [])} partial={(scopedRow ? scopedRow.cost.costUsd : usage?.costUsd) !== null} />
      {!scoped && noResultLine && (
        <p className="panel-note" data-testid="usage-no-result-line">
          {noResultLine}.
        </p>
      )}
      {rows.length > 0 && <AgentTable rows={rows} selectedId={scoped?.id} onSelect={selectAgent} />}
      <SkillsLoaded rows={skills} />
      {usage?.knowledge && !scoped && <KnowledgeServed usage={usage.knowledge} />}
      {usage && !scoped && <RoleTable run={usage} rows={rows} />}
      {usage && !scoped && <ConnectionTable run={usage} />}
      {scoped && scopedRow ? <MoreNumbers row={scopedRow} /> : usage ? <MoreNumbers run={usage} /> : null}
    </div>
  )
}
