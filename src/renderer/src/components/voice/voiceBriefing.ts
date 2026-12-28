import { readySteps } from '@shared/planGraph'
import type { ActivityKind, AgentInstance, PlanStep, RunPlan, RunStatus, SessionSpecialist, TranscriptEntry } from '@shared/types'
import { isWorkingAgent } from '../../lib/agentActivity'
import { lastReply, type Briefing } from './voiceRun'
import { latestLead, type ReplyReader } from './voiceText'

type Agent = Pick<AgentInstance, 'id' | 'parentId' | 'state' | 'name' | 'activityKind'>
type Plan = Pick<RunPlan, 'status' | 'steps'>
type Snapshot = {
  summary: { status: RunStatus; resumedFrom?: string }
  plan?: Plan
  agents: Record<string, Agent>
  sessionLoop?: { specialists: Pick<SessionSpecialist, 'phase'>[] }
  transcript: TranscriptEntry[]
}

// Use a short, complete plan title or fall back to counts. Never speak free
// form notes, the blocked reason, tool arguments or an agent's private result.
export function stepName(step?: PlanStep): string {
  const title = step?.title.replace(/[*_]{2}/g, '').replace(/\s+/g, ' ').trim().replace(/[.!]$/, '') ?? ''
  return /^[\p{L}\p{N}][\p{L}\p{N} ,’'()&-]{0,73}$/u.test(title) &&
    !/^(?:git|npm|pnpm|npx|node|python|curl|powershell|sudo|yarn)\s/i.test(title) &&
    !/[\p{L}\d]{23,}/u.test(title) ? title : ''
}

// Only short role names qualify for automatic updates, never raw activity.
export function namesOf(agents: Agent[]): string {
  const names = [...new Set(agents.map(a => a.name.trim()))]
  if (names.length > 2 || names.length !== agents.length ||
      names.some(name => !/^[\p{L}][\p{L} '’-]{0,26}$/u.test(name))) return ''
  return names.map(name => /^(?:\w+ )?(?:lead|reviewer|researcher|engineer|implementer|tester|designer|writer)$/i.test(name)
    ? 'the ' + name.toLowerCase() : name).join(' and ')
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const say = (parts: string[]) => parts.filter(Boolean).join(' ')

const activity: Partial<Record<ActivityKind, string>> = {
  read: 'looking through the files', edit: 'working on the changes',
  run: 'running a command', search: 'searching the project', knowledge: 'checking the project notes',
  plan: 'working through the plan', message: 'coordinating with the team'
}

function workingOn(agent?: Agent): string {
  return agent?.state === 'tool' && agent.activityKind ? activity[agent.activityKind] ?? '' : ''
}

export function leadActivity(agent?: Agent): string {
  const work = workingOn(agent)
  return work ? 'I’m ' + work + ' now.' : ''
}

export function blockedSteps(plan?: Plan): string {
  const blocked = plan?.steps.filter(step => step.status === 'blocked') ?? []
  if (!blocked.length) return plan?.status === 'blocked' ? 'There’s a blocker in the plan.' : ''
  const name = stepName(blocked[0])
  if (blocked.length === 1) return name ? 'The blocked step is “' + name + '”.' : 'One step is blocked.'
  return blocked.length + ' steps are blocked' + (name ? ', including ' + name + '.' : '.')
}

export function currentSteps(plan?: Plan): string {
  const active = plan?.steps.filter(step => step.status === 'in_progress') ?? []
  const name = stepName(active[0])
  if (active.length > 1) return active.length + ' steps are in progress' + (name ? ', including ' + name + '.' : '.')
  return name ? 'The current step is “' + name + '”.' : active.length ? 'One step is in progress.' : ''
}

function workAhead(plan?: Plan): string {
  if (plan?.status === 'blocked') return say([blockedSteps(plan), currentSteps(plan)])
  if (!plan?.steps.length) return 'There isn’t a step-by-step plan yet.'
  if (plan.status === 'done' || plan.steps.every(s => s.status === 'done' || s.status === 'skipped')) {
    return 'There are no remaining steps in the plan.'
  }
  const now = currentSteps(plan)
  const blocked = blockedSteps(plan)
  const ready = readySteps(plan)
  const name = stepName(ready[0])
  const next = name ? '“' + name + '” is ready to start.'
    : ready.length === 1 ? 'One step is ready to start.'
      : ready.length ? ready.length + ' steps are ready to start.' : ''
  return say([blocked, now, next]) || 'The remaining steps are waiting on other work.'
}

function team(agents: Agent[], running: boolean): string {
  const reports = agents.filter(agent => agent.parentId !== null)
  const active = reports.filter(agent => isWorkingAgent(agent.state))
  if (!active.length) return running ? 'It’s just me working on this right now.' : 'No specialists are working right now.'
  const names = namesOf(active)
  if (names && active.some(workingOn)) {
    return say(active.map(a => sentence(namesOf([a]) + ' is ' + (workingOn(a) || 'working on it') + '.')))
  }
  if (names) return sentence(names + (active.length === 1 ? ' is' : ' are') + ' working on it.')
  return active.length === 1 ? 'One specialist is working.' : active.length + ' specialists are working.'
}

function blockers(run: Snapshot): string {
  const failed = Object.values(run.agents).filter(a => a.parentId !== null && a.state === 'error').length
  const stalled = run.sessionLoop?.specialists.filter(s => s.phase === 'blocked').length ?? 0
  return say([
    blockedSteps(run.plan),
    stalled ? stalled === 1 ? 'One assignment is blocked.' : stalled + ' assignments are blocked.' : '',
    failed ? failed === 1 ? 'One agent reported an error.' : failed + ' agents reported errors.' : ''
  ])
}

/** Called on demand, from the selected run only. A pending card takes
 * precedence in both playback paths before these local questions can run. */
export function runBriefing(action: Briefing, run: Snapshot, root: string): string {
  const running = run.summary.status === 'running'
  const agents = Object.values(run.agents)
  if (action === 'team') return team(agents, running)
  const latest = action !== 'status' && latestLead(run.transcript, root)
  const reply = latest && !latest.previousTurn ? latest : undefined
  if (action === 'blockers') return blockers(run) || (reply?.restriction
    ? 'The latest reply says, “' + reply.restriction + '”' : 'I don’t see any reported blockers.')
  if (action === 'next') {
    if (reply?.next && run.plan?.status !== 'blocked' && (!run.plan?.steps.length || run.plan.status === 'done')) return reply.next
    return workAhead(run.plan)
  }
  const steps = run.plan?.steps ?? []
  const done = steps.filter(step => step.status === 'done').length
  const skipped = steps.filter(step => step.status === 'skipped').length
  const progress = steps.length > 1 ? done + ' of ' + steps.length + (done === 1 ? ' steps is done.' : ' steps are done.')
    : done ? 'The one planned step is done.' : ''
  const hasReports = agents.some(agent => agent.parentId !== null && isWorkingAgent(agent.state))
  const state = running ? hasReports ? team(agents, true) : leadActivity(run.agents[root]) || 'I’m still working on it.' : 'I’m ready for your next message.'
  const facts = say([progress, skipped ? skipped + ' skipped.' : '', blockers(run), currentSteps(run.plan)])
  if (action === 'status') return say([facts, state])
  const update = reply?.brief ?? (running ? 'I don’t have a new reply yet.' : '')
  return say([run.summary.resumedFrom ? 'This is a continued session.' : '', facts, running || !update ? state : '', update])
}

/** A steady visual reference while the transient caption changes. */
export function runProgress(run: Pick<Snapshot, 'summary' | 'plan' | 'agents'>): string {
  const steps = run.plan?.steps ?? []
  const done = steps.filter(s => s.status === 'done').length
  const blocked = steps.filter(s => s.status === 'blocked').length
  const active = Object.values(run.agents).filter(a => a.parentId !== null && isWorkingAgent(a.state)).length
  return [
    run.summary.status === 'idle' ? 'Session open' : run.summary.status === 'starting' ? 'Starting run' : 'Run in progress',
    steps.length ? done + ' of ' + steps.length + (steps.length === 1 ? ' step done' : ' steps done') : '',
    blocked ? blocked + ' blocked' : run.plan?.status === 'blocked' ? 'Plan blocked' : '',
    active ? active + (active === 1 ? ' specialist working' : ' specialists working') : ''
  ].filter(Boolean).join(' · ')
}

/** Local speech can take seconds to synthesize. Recheck the turn and facts
 * before sound starts. An unrelated tool or log entry can arrive meanwhile. */
export function prepareReading(action: Briefing | 'repeat' | 'more' | 'full', run: Snapshot, root: string, reader: ReplyReader) {
  const anchor = (snapshot: Snapshot) => snapshot.transcript.findLast(e =>
    e.agentId === root && e.source !== 'harness' && e.block.kind === 'user')?.id
  const user = anchor(run)
  const sameTurn = (latest: Snapshot) => user === anchor(latest)
  if (action === 'more' || action === 'repeat' || action === 'full') {
    const lead = latestLead(run.transcript, root)
    const passage = action === 'full' ? { text: lastReply(run.transcript, root), delivered: undefined }
      : reader.prepare(lead, action === 'more')
    return {
      ...passage, update: false,
      current: (latest: Snapshot) => sameTurn(latest) && latestLead(latest.transcript, root)?.id === lead?.id
    }
  }
  const text = runBriefing(action, run, root)
  return {
    text, update: true, delivered: undefined,
    current: (latest: Snapshot) => sameTurn(latest) && runBriefing(action, latest, root) === text
  }
}
