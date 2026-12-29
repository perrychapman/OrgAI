import type { AgentInstance, RunPlan, TranscriptEntry } from '@shared/types'
import { STUDIO_LINES } from '@shared/voiceCues'
import { isWorkingAgent } from '../../lib/agentActivity'
import { conversationText, streamOpening } from './conversationText'
import { blockedSteps, currentSteps, leadActivity, namesOf } from './voiceBriefing'

type Agent = Pick<AgentInstance, 'id' | 'name' | 'parentId' | 'state' | 'activityKind'>
export type SpokenReply = { id: string; text: string }
export type Narration = { text: string; kind: 'opening' | 'answer' | 'progress' }

interface Snapshot {
  summary: { status: string }
  agents: Record<string, Agent>
  partial: Record<string, string>
  plan?: Pick<RunPlan, 'steps' | 'status'>
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export function teamUpdate(agents: Agent[], rootId: string, plan?: Pick<RunPlan, 'steps' | 'status'>): string {
  const reports = agents.filter(a => a.id !== rootId && a.parentId !== null)
  const active = reports.filter(a => isWorkingAgent(a.state))
  const done = reports.filter(a => a.state === 'done')
  const errors = reports.filter(a => a.state === 'error')
  const steps = plan?.steps ?? []
  const blocked = blockedSteps(plan)
  const current = currentSteps(plan)
  const finished = steps.filter(step => step.status === 'done').length
  if (blocked) return blocked
  if (errors.length && !active.length && !current) return errors.length === 1 ? 'One agent reported an error.' : errors.length + ' agents reported errors.'
  if (finished && finished < steps.length) return ('We’ve finished ' + finished + ' of the ' + steps.length + ' steps. ' + current).trim()
  if (current) return current
  if (done.length && active.length) {
    const names = namesOf(active)
    return names ? 'I’m still waiting for ' + names + '.' : done.length + ' of the ' + reports.length + ' agents ' + (done.length === 1 ? 'has' : 'have') + ' finished.'
  }
  if (active.length) {
    const names = namesOf(active)
    if (names) return sentence(names + (active.length === 1 ? ' is' : ' are') + ' working on it.')
    const leads = active.filter(a => a.parentId === rootId)
    const example = leads.length < active.length ? namesOf(leads) : ''
    return active.length === 1 ? 'One agent is working on it.' : 'I’ve got ' + active.length + ' agents working on it' +
      (example ? ', including ' + example : '') + '.'
  }
  if (steps.length && finished === steps.length) return 'All the steps are done. I’m waiting for the final response.'
  const work = leadActivity(agents.find(a => a.id === rootId))
  if (work) return work
  if (reports.length && done.length === reports.length) return 'The specialists have finished their part.'
  if (steps.length && plan?.status === 'active') return 'I’m working through a plan with ' + steps.length + (steps.length === 1 ? ' step.' : ' steps.')
  return ''
}

/** Native generation can take a couple of seconds on a cold start. Check a
 * progress cue just before sound starts, not only when it was scheduled. */
export function progressCheck(run: Snapshot & { transcript: TranscriptEntry[] }, root: string) {
  const facts = teamUpdate(Object.values(run.agents), root, run.plan)
  const lastLead = (entries: TranscriptEntry[]) => entries.findLast(e =>
    e.agentId === root && e.source !== 'harness' && (e.block.kind === 'text' || e.block.kind === 'user'))?.id
  const anchor = lastLead(run.transcript)
  return (latest?: Snapshot & { transcript: TranscriptEntry[] }): boolean =>
    !!latest && latest.summary.status === 'running' && !latest.partial[root] &&
    lastLead(latest.transcript) === anchor && teamUpdate(Object.values(latest.agents), root, latest.plan) === facts
}

/** The provider can revise a streaming sentence while it is being synthesized.
 * Recheck the same visible text immediately before the speaker starts. */
export function openingCheck(run: Snapshot & { transcript: TranscriptEntry[] }, root: string, opening: string) {
  const lead = (entries: TranscriptEntry[]) => entries.findLast(e =>
    e.agentId === root && e.source !== 'harness' && e.block.kind === 'text')
  const anchor = lead(run.transcript)?.id
  return (latest?: Snapshot & { transcript: TranscriptEntry[] }): boolean => {
    if (!latest) return false
    const final = lead(latest.transcript)
    if (final && final.id !== anchor && final.block.kind === 'text') {
      const text = conversationText(final.block.text)
      return text === opening || text.startsWith(opening + ' ')
    }
    return latest.summary.status === 'running' && streamOpening(latest.partial[root] ?? '') === opening
  }
}

/** One turn of live speech. Fully delivered replies take priority. A stable
 * lead sentence can start while the rest streams in. Reconcile its exact prefix
 * against the committed block, even if the user spoke over it or pressed Skip. */
export class VoiceNarrator {
  private candidate = ''
  private candidateSince = 0
  private opening = ''
  private skipped = false
  private lastSpeech = 0
  private reportedActivity = false
  private rosterSize?: number
  private settleUntil = 0
  private startupNotices = 0
  private readonly updates = new Set<string>()

  constructor(private readonly startedAt: number) {}

  /** Called only for an accepted user turn while the selected voice loads.
   * Keep answers unconsumed and give an almost-ready engine the first word. */
  preparing(now: number, run: Snapshot, root: string, replies: SpokenReply[]): string | undefined {
    if (this.startupNotices === 0 && now - this.startedAt >= 450) {
      this.startupNotices++
      return STUDIO_LINES.warming
    }
    if (this.startupNotices !== 1 || !this.lastSpeech || now - this.lastSpeech < 8500) return
    if (run.summary.status === 'idle' && replies.some(r => r.text)) {
      this.startupNotices++
      return STUDIO_LINES.finishing
    }
    if (run.summary.status === 'running' && !replies.length && !run.partial[root] &&
        !teamUpdate(Object.values(run.agents), root, run.plan)) {
      this.startupNotices++
      return STUDIO_LINES.pending
    }
  }

  /** Joining is like having heard the visible opening already. Match
   * it against the committed sentence so corrections still play in full. */
  join(partial: string | undefined): void {
    this.candidate = ''
    const visible = streamOpening(partial ?? '')
    if (visible && visible !== this.opening) {
      this.opening = visible
      this.skipped = false
    }
  }

  finished(now: number): void {
    this.lastSpeech = now
  }

  skipReply(): void {
    if (this.opening) this.skipped = true
  }

  /** Suppress stale progress, and allow a rewritten lead to be read in full. */
  guard(item: Narration, run: Snapshot & { transcript: TranscriptEntry[] }, root: string,
    latest: () => Snapshot & { transcript: TranscriptEntry[] } | undefined) {
    if (item.kind === 'answer') return
    const matches = item.kind === 'progress' ? progressCheck(run, root) : openingCheck(run, root, item.text)
    return () => {
      if (matches(latest())) return true
      if (item.kind === 'opening') {
        this.opening = ''
        this.candidate = ''
        this.skipped = false
      } else {
        // A discarded cue should not silence the corrected update.
        this.updates.delete(item.text)
        this.reportedActivity = false
      }
      return false
    }
  }

  next(
    now: number, run: Snapshot, root: string, replies: SpokenReply[], spoken: Set<string>, progress: boolean
  ): Narration | undefined {
    for (const reply of replies) {
      if (spoken.has(reply.id)) continue
      spoken.add(reply.id)
      let text = reply.text
      if (this.opening) {
        if (text === this.opening || text.startsWith(this.opening + ' ')) {
          text = this.skipped ? '' : text.slice(this.opening.length).trim()
        }
        this.opening = ''
        this.skipped = false
      }
      this.candidate = ''
      if (text) return { text, kind: 'answer' }
    }
    if (run.summary.status !== 'running') return
    const partial = run.partial[root]
    if (partial) {
      if (!this.opening) {
        const prefix = streamOpening(partial)
        if (prefix !== this.candidate) {
          this.candidate = prefix
          this.candidateSince = now
        } else if (prefix && now - this.candidateSince >= 200 && !replies.some(r => r.text.startsWith(prefix))) {
          this.opening = prefix
          return { kind: 'opening', text: prefix }
        }
      }
      return
    }
    this.candidate = ''
    if (!progress) return
    // A nested team can arrive in a burst of individual spawns. Wait for
    // the roster to settle before announcing a partial count. A blocker or
    // committed reply never waits for the roster.
    const agents = Object.values(run.agents)
    if (this.rosterSize !== undefined && agents.length !== this.rosterSize) this.settleUntil = now + 1200
    this.rosterSize = agents.length
    const quiet = now - (this.lastSpeech || this.startedAt)
    // Give a fast answer the floor. Longer tasks get a brief update on a
    // meaningful change and at most one check-in for prolonged quiet.
    if (quiet < (!this.lastSpeech ? 2200 : this.reportedActivity ? 10000 : 4800)) return
    if (now < this.settleUntil && !blockedSteps(run.plan)) return
    const current = teamUpdate(agents, root, run.plan)
    let text = current
    if (!current || this.updates.has(current)) {
      if (!this.lastSpeech && !replies.length) text = 'I’m on it.'
      else if (quiet >= 30000) text = 'I’m still waiting for an update.'
      else return
    }
    if (this.updates.has(text)) return
    if (text === current) this.reportedActivity = true
    this.updates.add(text)
    return { kind: 'progress', text }
  }
}
