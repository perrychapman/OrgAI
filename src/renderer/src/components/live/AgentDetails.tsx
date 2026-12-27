import type { ReactElement } from 'react'
import type { AgentInstance } from '@shared/types'
import { friendlyModelName } from '@shared/modelNames'
import { useAppStore } from '../../store/useAppStore'
import { formatElapsed, formatTokens } from '../../lib/layout'
import { agentStaffingView, assignmentOf } from '../../lib/runStaffing'
import { agentCostInput, costView } from '../../lib/cost'
import { agentStateWord, tokensLabel, wallTimeLabel } from '../../lib/runDetails'
import { connectionTag, connectionTagTitle } from '../../lib/roleConnection'
import { agentLabel } from '../../lib/agentTree'
import { specialistLabel, specialistStatus } from '../../lib/sessionSpecialists'
import { Cost } from '../ui/Cost'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'

/**
 * The selected agent's details in the Agents tab (RunTabs.md A3, moved from the old panel header): its name and "Open
 * agent view", the brief it was given, tags (own worktree, branch, files changed), then every fact with the test ids it
 * had (model with the exact id, runs on, tokens, cost, time, status, branch, staffing). Brief, branch and paths are
 * untrusted plain text.
 */
export function AgentDetails({ runId, agent, onOpen }: { runId: string; agent: AgentInstance; onOpen?: (id: string) => void }): ReactElement {
  const runConnection = useAppStore((s) => s.runs[runId]?.summary.connection)
  const assignment = useAppStore((s) => assignmentOf(s.runs[runId]?.staffing, agent.id))
  const specialist = useAppStore((s) => s.runs[runId]?.sessionLoop?.specialists.find((item) => item.agentId === agent.id || item.workers?.includes(agent.id)))
  const parentName = useAppStore((s) => {
    const p = agent.parentId ? s.runs[runId]?.agents[agent.parentId] : undefined
    return p ? agentLabel(p) : null
  })
  const staffing = agentStaffingView(assignment)
  const tag = connectionTag(agent.connection, runConnection)
  const cost = agentCostInput(agent)
  const time = formatElapsed(agent.startedAt, agent.endedAt)
  const changed = agent.worktree?.changedFiles?.length ?? 0
  return (
    <section className="live-agent-details" aria-label={`Details: ${agentLabel(agent)}`} data-testid="agent-details">
      <div className="live-agent-details-head">
        <span className="live-agent-details-name" title={agent.handle}>{specialist ? specialistLabel(specialist, agent.id) : agentLabel(agent)}</span>
        {onOpen && (
          <Button size="sm" variant="link" testId="agent-focus-open" onClick={() => onOpen(agent.id)}>
            Open agent view
          </Button>
        )}
      </div>
      {specialist ? (
        <p className="live-agent-brief" data-testid="agent-specialist-assignment">
          <strong>Temporary assignment</strong> · {agent.id === specialist.agentId ? specialistStatus(specialist) : 'Earlier attempt'}
          <br />
          {specialist.objective}
          {specialist.agentId === agent.id && specialist.change && <><br />{specialist.change}</>}
        </p>
      ) : agent.brief && (
        <p className="live-agent-brief">
          Brief{parentName ? ` from ${parentName}` : ''}: {agent.brief}
        </p>
      )}
      {agent.worktree && (
        <div className="live-agent-tags">
          <Chip as="span">Own worktree</Chip>
          <Chip as="span" title={agent.worktree.path}>
            {agent.worktree.branch}
          </Chip>
          {changed > 0 && (
            <Chip as="span">
              {changed} file{changed === 1 ? '' : 's'} changed
            </Chip>
          )}
        </div>
      )}
      <div className="agent-meta" data-testid="agent-meta" role="group" aria-label="Agent details">
        <span data-testid="agent-meta-model" title={agent.model ? `Model ${agent.model}` : undefined}>
          Model: {agent.model ? friendlyModelName(agent.model) : 'unknown'}
          {agent.model && friendlyModelName(agent.model) !== agent.model && <span className="sr-only"> ({agent.model})</span>}
        </span>
        {tag && (
          <span data-testid="agent-connection" data-connection={agent.connection} title={connectionTagTitle(agent.connection!, runConnection!, 'run')}>
            Runs on {tag}
          </span>
        )}
        <span data-testid="agent-meta-tokens" title="Input and output tokens">
          Tokens: {tokensLabel(formatTokens(agent.inputTokens), formatTokens(agent.outputTokens))}
        </span>
        {!costView(cost).empty && (
          <span data-testid="agent-meta-cost">
            {/* "Cost $0.12"; unpriced reads "Cost unknown", never $0. */}
            {costView(cost).kind !== 'unknown' && 'Cost '}
            <Cost value={cost} labelled />
          </span>
        )}
        {time && <span data-testid="agent-meta-time">{wallTimeLabel(time, !agent.endedAt)}</span>}
        <span data-testid="agent-meta-state" data-state={agent.state}>
          Status: {agentStateWord(agent.state)}
        </span>
        {agent.worktree && (
          <span title={agent.worktree.path}>
            Branch: {agent.worktree.branch} · {agent.worktree.status}
          </span>
        )}
      </div>
      {staffing && (
        <details className="agent-staffing ui-disc" data-testid="agent-staffing-detail">
          <summary data-testid="agent-staffing-summary" title={staffing.reason}>
            {staffing.label}
          </summary>
          <div className="agent-staffing-body">
            <div data-testid="agent-staffing-reason">{staffing.reason}</div>
            <div data-testid="agent-staffing-model">Model: {staffing.model}</div>
          </div>
        </details>
      )}
    </section>
  )
}
