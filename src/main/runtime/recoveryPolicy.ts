import { statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import type { AgentInstance } from '@shared/types'
import type { Autonomy, Failure, Observation } from '@shared/learning'

const patterns: [Failure, RegExp][] = [
  ['budget', /budget|spending limit|insufficient credits/i],
  ['permission', /permission denied|access denied|read.only|eacces|not authorized|sandbox|forbidden/i],
  ['dependency', /missing dependency|cannot find (module|package)|module not found|command not found/i],
  ['workspace', /wrong (directory|branch|checkout)|worktree|working directory|enoent|outside .*workspace/i],
  ['conflict', /merge conflict|conflicting edits|unmerged paths/i],
  ['context', /context (window|length|limit)|too many tokens|prompt is too long/i],
  ['model', /model (unavailable|not found|not supported)|unsupported model/i],
  ['transient', /timed? ?out|econnreset|temporarily unavailable|rate limit|connection reset|\b(429|503)\b/i],
  ['ambiguous', /need clarification|ambiguous requirements/i],
  ['brief', /missing (brief|instructions)|unclear (scope|brief)/i],
  ['reasoning', /assertion failed|test failure|incorrect result|failed tests|type error/i]
]
export function classifyFailure(text: string): Failure {
  const tail = text.slice(-4096)
  return patterns.find(([, re]) => re.test(tail))?.[0] ?? 'unknown'
}
export const remedies: Record<Failure,string> = {
  budget: 'Pause and review the spending limit. Never raise it automatically.',
  permission: 'Check access and use an authorized role or request permission before continuing.',
  workspace: 'Check the repository, base revision and authorized working directory before writing.',
  dependency: 'Check the missing dependency and use the approved installation flow.',
  conflict: 'Inspect the conflicting edits, establish ownership and preserve unrelated changes.',
  context: 'Resume from a short summary of verified results and open questions. Load only relevant files.',
  transient: 'Check whether the previous operation took effect before retrying. Never replay uncertain writes.',
  model: 'Check model availability and request a compatible alternative.',
  ambiguous: 'Ask one focused question about the missing requirement.',
  brief: 'Restate the acceptance criteria and narrow the assignment.',
  reasoning: 'Try an independent diagnosis with a new test before modifying the implementation.',
  unknown: 'Inspect the previous evidence and change strategy before trying again.'
}
export interface AssignmentInput { roleId: string; brief: string; parentId?: string }
export class StopUnconfirmed extends Error {}

export interface Reservation { release(agentId?:string): void; current?(): boolean; denial?: string; guidance?: string }
const refused = (denial:string):Reservation => ({ denial, release() {} })
const marker = '\n\n[OrgAI recovery] '
const identity = (brief:string) => brief.split(marker)[0].trim()
/** One instance per run. Exact brief collisions only, including concurrent requests awaiting a decision. */
export class AssignmentGuard {
  private pending = new Set<string>()
  private identities = new Map<string,string>()
  private retries = 0
  constructor(private readonly deps: {
    path: string
    agents(): AgentInstance[]
    autonomy: Autonomy
    current(parentId?:string): boolean
    epoch?(parentId?:string): number
    approve(roleId:string, reason:string,parentId?:string):Promise<boolean>
    note(message:string):void
    sleep?(ms:number):Promise<void>
  }) {}
  async prepare(input:AssignmentInput):Promise<Reservation> {
    const d = this.deps
    const epoch = d.epoch?.(input.parentId)
    const current = () => d.epoch?.(input.parentId) === epoch && d.current(input.parentId)
    const brief = identity(input.brief)
    const key = createHash('sha256').update(JSON.stringify([input.roleId,brief])).digest('hex')
    if (!brief) return refused(remedies.brief)
    if (this.pending.has(key)) return refused('This assignment is already starting. Wait for the original report.')
    const prior = d.agents().filter(a => a.id !== 'root' && a.roleId === input.roleId &&
      (this.identities.has(a.id) ? this.identities.get(a.id) === key : a.brief && identity(a.brief) === brief))
    if (prior.some(a => a.state !== 'done' && a.state !== 'error')) return refused('This assignment is already active. Use the existing report.')
    const last = prior.at(-1)
    const failed = last?.state === 'error'
    const reason = failed ? classifyFailure(last.result || last.activity || '') : undefined
    const remedy = reason && remedies[reason]
    if (reason && (['budget','permission','model','ambiguous','dependency','workspace','conflict'].includes(reason) ||
        prior.filter(a => a.state === 'error').length >= 2 || this.retries >= 3)) {
      return refused('Identical retry stopped. ' + remedy)
    }
    this.pending.add(key)
    let released = false
    const release = (agentId?:string) => {
      if (released) return
      if (agentId) this.identities.set(agentId,key)
      released = true
      this.pending.delete(key)
    }
    let reserved = false
    try {
      if (!current()) return refused('Run changed before assignment.')
      if (d.autonomy === 'ask' && !await d.approve(input.roleId, remedy || 'Start this assignment?',input.parentId)) return refused('Assignment declined.')
      if (reason === 'transient') await (d.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve,ms))))(500)
      if (!current()) return refused('Run changed before assignment.')
      try {
        if (!statSync(d.path).isDirectory()) return refused(remedies.workspace)
      } catch { return refused(remedies.workspace) }
      if (reason) {
        if (this.retries >= 3) return refused('Recovery limit reached. Review the failed work.')
        this.retries++
        d.note('Recovery for ' + reason + '. ' + remedy)
      }
      reserved = true
      return { release, current, ...(remedy ? { guidance: marker + remedy } : {}) }
    } finally {
      if (!reserved) release()
    }
  }
}
export function recoveryMemory(rows:Observation[], now:number):string {
  const seen = new Set<Failure>()
  for (const row of rows) {
    if (row.recovered && row.failure && row.at <= now && now-row.at < 30*86400000 && Object.hasOwn(remedies,row.failure)) seen.add(row.failure)
  }
  return [...seen].slice(0,3).map(f => remedies[f]).join(' ')
}
