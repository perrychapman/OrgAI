import type { RunRecord, TokenUsage } from '../../shared/types'
import type { Observation } from '../../shared/learning'
import type { ProjectMemory } from '../../shared/projectMemory'
import { classifyTask } from '../../shared/learningRouter'
import { classifyFailure } from './recoveryPolicy'

const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
const total = (t: TokenUsage): number => t.input + t.output + t.cacheRead + t.cacheWrite

/** Extract bounded, structured evidence without retaining prompts, reports or error text. */
export function runObservations(record: RunRecord, at: number, experience?: (id:string) => ProjectMemory | undefined): Observation[] {
  const { summary } = record
  const agents = Object.values(record.agents ?? {})
  const root = agents.find((a) => a.id === 'root') ?? agents.find((a) => a.parentId === null)
  const assignments = record.staffing?.assignments ?? []
  const goal = record.staffing?.goal ?? 'balanced'
  const usage = summary.usage
  const rootAssignment = assignments.find((a) => a.agentId === root?.id)
  const rootEntry: Observation = {
    runId: summary.id, at, task: classifyTask(summary.prompt || ''), roleId: 'root',
    model: root?.model ?? rootAssignment?.model ?? summary.modelSelection?.model ?? 'unknown',
    connection: root?.connection ?? summary.modelSelection?.connection ?? summary.connection ?? 'unknown',
    tier: rootAssignment?.tier, effort: rootAssignment?.effort ?? summary.rootEffort, goal,
    // A workflow can target an intermediate revision. Require explicit acceptance of the final run.
    outcome: summary.status === 'error' ? 'failed' : 'unknown',
    agents: usage?.agents ?? agents.length, retries: usage?.retries ?? 0,
    interventions: usage?.decisions ?? 0
  }
  if (usage) {
    if (valid(usage.costUsd) && !usage.costPartial) rootEntry.cost = usage.costUsd
    if (valid(usage.wallMs)) rootEntry.duration = usage.wallMs
    if (valid(usage.waitingMs)) rootEntry.wait = usage.waitingMs
    if (usage.tokens && valid(total(usage.tokens))) rootEntry.tokens = total(usage.tokens)
    if (valid(usage.tokens?.cacheRead)) rootEntry.cached = usage.tokens.cacheRead
    if (!usage.legacy && valid(usage.toolCalls)) rootEntry.tools = usage.toolCalls
  }
  if (summary.status === 'error' && summary.error) rootEntry.failure = classifyFailure(summary.error)
  const out = [rootEntry]
  for (const assignment of assignments) {
    if (!assignment.agentId || assignment.agentId === root?.id) continue
    const agent = record.agents?.[assignment.agentId]
    if (!agent) continue
    const step = record.plan?.steps.find((s) => s.id === assignment.stepId)
    const receipts = (record.delegation?.receipts ?? []).filter((r) => r.childId === agent.id)
    const failed = receipts.some((r) => r.verdict === 'failed') || agent.state === 'error'
    const confirmed = !failed && step?.status === 'done' && receipts.some((r) => r.delivered && r.reportChars > 0 && (r.verdict === 'ok' || r.verdict === 'adaptive'))
    const siblings = assignment.stepId ? assignments.filter((a) => a.stepId === assignment.stepId) : []
    const prior = siblings.slice(0, siblings.indexOf(assignment))
    const priorFailed = prior.some((a) => a.agentId && (
      record.agents[a.agentId]?.state === 'error' ||
      (record.delegation?.receipts ?? []).some((r) => r.childId === a.agentId && r.verdict === 'failed')
    ))
    const entry: Observation = {
      runId: summary.id, at, task: classifyTask(step?.title || summary.prompt || ''), roleId: assignment.roleId,
      model: agent.model ?? assignment.model, connection: agent.connection ?? summary.connection ?? 'unknown',
      tier: assignment.tier, effort: assignment.effort, goal,
      outcome: failed ? 'failed' : confirmed ? (priorFailed ? 'corrected' : siblings.length > 1 ? 'unknown' : 'passed') : 'unknown',
      agents: usage?.agents ?? agents.length, retries: agent.usage?.retries ?? 0, interventions: 0
    }
    if (step?.after) entry.dependencies = step.after.length
    if (valid(agent.startedAt) && valid(agent.endedAt) && agent.endedAt >= agent.startedAt) entry.duration = agent.endedAt - agent.startedAt
    const u = agent.usage
    if (u) {
      if (valid(u.costUsd) && !u.costPartial) entry.cost = u.costUsd
      if (u.tokens && valid(total(u.tokens))) entry.tokens = total(u.tokens)
      if (valid(u.tokens?.cacheRead)) entry.cached = u.tokens.cacheRead
      if (!u.legacy && valid(u.toolCalls)) entry.tools = u.toolCalls
    }
    let parent = agent.parentId
    const seen = new Set([agent.id])
    let depth = 0
    while (parent && !seen.has(parent)) {
      seen.add(parent)
      depth++
      const p = record.agents[parent]
      if (!p) break
      parent = p.parentId
    }
    if (!parent) entry.depth = depth
    if (confirmed && priorFailed && prior.length === 1 && assignment.source === 'escalated') {
      entry.recovered = true
      const previous = record.agents[prior[0].agentId ?? '']
      entry.failure = classifyFailure(previous?.result || previous?.activity || '')
      rootEntry.recovered = true
    }
    if (failed) entry.failure = classifyFailure(agent.result || agent.activity || '')
    // A lead review is a procedural signal. Independent receipts still
    // determine whether an assignment qualifies as a staffing success.
    const memory = experience?.(agent.id)
    if (memory && (memory.result === 'rejected' || !failed && summary.status !== 'error' &&
        (!assignment.stepId || step?.status === 'done'))) entry.memory = memory
    out.push(entry)
  }
  return out
}
