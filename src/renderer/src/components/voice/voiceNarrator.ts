import type { ActivityKind, AgentInstance, RunPlan, TranscriptEntry } from '@shared/types'
import { STUDIO_LINES } from '@shared/voiceCues'
import { isWorkingAgent } from '../../lib/agentActivity'
import { conversationText, streamOpening } from './conversationText'

type Agent = Pick<AgentInstance, 'id' | 'name' | 'parentId' | 'state' | 'activityKind'>
export type SpokenReply = { id: string; text: string }
export type Narration = { text: string; kind: 'opening' | 'answer' | 'progress' }

interface Snapshot {
  summary: { status: string }
  agents: Record<string, Agent>
  partial: Record<string, string>
  plan?: Pick<RunPlan, 'steps' | 'status'>
}

const activity: Partial<Record<ActivityKind, string>> = {
  read: 'I’m looking through the files now.',
  edit: 'I’m working on the changes now.',
  run: 'I’m running a command now.',
  search: 'I’m searching the project now.',
  knowledge: 'I’m checking the project notes.',
  plan: 'I’m working through the plan.',
  message: 'I’m coordinating with the team.'
}

// Only speak short role names. Tool input, agent instructions, internal messages,
// file paths, raw activity strings and private thinking never supply an update.
function namesOf(agents: Agent[]): string {
  const names = [...new Set(agents.map(a => a.name.trim()))]
  if (names.length > 2 || names.length !== agents.length ||
      names.some(name => !/^[\p{L}][\p{L} '’-]{0,26}$/u.test(name))) return ''
  return names.map(name => /^(?:\w+ )?(?:lead|reviewer|researcher|engineer|implementer|tester|designer|writer)$/i.test(name)
    ? 'the ' + name.toLowerCase() : name).join(' and ')
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export function teamUpdate(agents: Agent[], rootId: string, plan?: Pick<RunPlan, 'steps' | 'status'>): string {
  const reports = agents.filter(a => a.id !== rootId && a.parentId !== null)
  const active = reports.filter(a => isWorkingAgent(a.state))
  const done = reports.filter(a => a.state === 'done')
  const errors = reports.filter(a => a.state === 'error')
  const steps = plan?.steps ?? []
  const blocked = steps.filter(step => step.status === 'blocked').length
  const finished = steps.filter(step => step.status === 'done').length
  if (blocked || plan?.status === 'blocked') return 'There’s a blocker in the plan. I’m waiting for the next update.'
  if (errors.length) return errors.length === 1 ? 'One agent reported an error.' : errors.length + ' agents reported errors.'
  if (finished && finished < steps.length) return 'We’ve finished ' + finished + ' of the ' + steps.length + ' steps.'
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
  if (reports.length && done.length === reports.length) return 'The team has finished. I’m waiting for the final response.'
  if (steps.length && finished === steps.length) return 'All the steps are done. I’m waiting for the final response.'
  const root = agents.find(a => a.id === rootId)
  if (root?.state === 'tool' && root.activityKind) return activity[root.activityKind] ?? ''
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
    const quiet = now - (this.lastSpeech || this.startedAt)
    // Give a fast answer the floor. Longer tasks get a brief update on a
    // meaningful change and at most one check-in for prolonged quiet.
    if (quiet < (!this.lastSpeech ? 2200 : this.reportedActivity ? 10000 : 4800)) return
    const current = teamUpdate(Object.values(run.agents), root, run.plan)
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
