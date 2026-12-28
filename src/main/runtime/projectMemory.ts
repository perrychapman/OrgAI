import { createHash } from 'node:crypto'
import { compareEffort, compareTier, projectKindOf } from '@shared/defaults'
import type { LearningSnapshot, Observation } from '@shared/learning'
import { classifyTask } from '@shared/learningRouter'
import { STEP_LABEL, type ProcedureStep, type ProjectMemory, type Practice } from '@shared/projectMemory'
import type { Effort, ModelTier, Role, SpecialistComplexity, StaffingGoal } from '@shared/types'
import type { MapMode } from '../projectMap/contracts'
import type { RuntimeContext, RunConnection } from './types'

const digest = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32)
const normalize = (s:string) => s.toLowerCase().trim().replace(/\s+/g,' ')
const sorted = (values?: readonly string[]) => [...(values ?? [])].sort()
const ignore = new Set(('and the use this that for from into with where about from should must using these there only do ' +
  'what need have not will how all its our are verify check make sure show result results confirm please provide return').split(' '))

function routeId(route: RunConnection | undefined, ctx: RuntimeContext) {
  // Connection IDs can outlive edits to a proxy. Bind to the endpoint too.
  // Never read an API key, token, login, or arbitrary environment setting.
  return [route?.connection ?? ctx.run.connection, route?.adapter ?? ctx.project.provider.id,
    route?.openaiBaseUrl, route?.env?.ANTHROPIC_BASE_URL]
}

function profile(role: Role | undefined) {
  return role && [role.id, role.slug, role.prompt, role.responsibilities, sorted(role.tools), sorted(role.skills),
    sorted(role.mcpServers), sorted(role.requiredReports), role.reportsTo]
}

export function procedureScope(ctx: RuntimeContext, role: Role, route?: RunConnection): string {
  return digest('practice/v1',ctx.project.id,ctx.project.path,projectKindOf(ctx.project),
    profile(ctx.roles.find(r => r.reportsTo === null)),profile(role),routeId(ctx.connection,ctx),routeId(route,ctx))
}

function topics(scope: string, objective: string, check: string, handoff?:string) {
  const keys = (field:string, text:string, max:number) => {
    const terms = new Set<string>()
    for (const word of normalize(text).match(/[\p{L}\p{N}_]+/gu) ?? []) {
      if (word.length < 3 || word.length > 80 || ignore.has(word) || /^\d+$/.test(word)) continue
      terms.add(digest(scope,field,word))
      if (terms.size >= max) break
    }
    return [...terms]
  }
  const constraints = (s:string) => normalize(s).match(/\b(?:not|no|never|without|only|except|excluding|before|after|above|below|at least|at most|more|less)\b|[<>=]+/g) ?? []
  const work = keys('subject',objective,7)
  const checks = keys('criterion',check,5)
  const guard = digest(scope,'constraints',constraints(objective),constraints(check),check.match(/\d+(?:\.\d+)?%?/g))
  // Procedures may outlive the data. Cost comparisons require the same
  // selected input, including exact quantities, case and ordering.
  return { ids:[digest(scope,'job',normalize(objective)),digest(scope,'check',normalize(check)),guard,
      digest(scope,'input',handoff ?? ''),...work,...checks],
    work,checks }
}

export interface Procedure {
  record: Omit<ProjectMemory, 'result'>
  practice: Practice
  /** An opaque version for cancellation after reset, forget or correction. */
  version: string
}
export interface ProcedureRequest {
  ctx: RuntimeContext
  role: Role
  route?: RunConnection
  history?: LearningSnapshot
  objective: string
  check: string
  handoff?: string
  complexity?: SpecialistComplexity
  steps?: ProcedureStep[]
  anchors: string[]
  modes: MapMode[]
  revised: boolean
}

const matching = (entry: Observation, target: Omit<ProjectMemory,'steps'|'result'|'applied'>, keys: ReturnType<typeof topics>) => {
  const row = entry.memory
  if (!row || row.scope !== target.scope || row.complexity !== target.complexity || row.kind !== target.kind) return
  if (row.anchors.length !== target.anchors.length) return
  const ids = new Set(target.anchors.map(a => a.split(':')[0]))
  if (row.anchors.some(a => !ids.has(a.split(':')[0]))) return
  const sameJob = target.topics[0] === row.topics[0]
  const sameCheck = target.topics[1] === row.topics[1]
  if (!sameJob || !sameCheck) {
    if (target.complexity === 'critical' || row.topics[2] !== target.topics[2]) return
    const overlaps = (terms:string[], ratio:number) =>
      terms.filter(x => row.topics.includes(x)).length >= Math.max(2,Math.ceil(terms.length * ratio))
    if (!sameCheck && (!ids.size || !overlaps(keys.checks,0.75))) return
    if (!sameJob && !overlaps(keys.work,sameCheck ? 0.65 : 0.8)) return
  }
  if (!row.anchors.every(a => target.anchors.includes(a))) return 'changed'
  if (entry.outcome === 'failed' || entry.outcome === 'corrected' || row.result === 'rejected') return 'repair'
  // A lead review can suggest a sequence of checks. It cannot promote a
  // model, count as a user endorsement or mark a run as passed.
  if (entry.outcome === 'passed' || sameJob && sameCheck) return 'reviewed'
}

export function orderedWork(text:string) {
  // A display order alone is not a replay. Look for an operation whose
  // result can depend on an earlier event before spending on more reasoning.
  if (/^\s*(?:list|show|display|print|sort|rank|format)\b/i.test(text) &&
      !/\b(?:apply|simulate|replay|compute|calculate|reconcile|trace|process|state transitions?|stateful|rolling|running (?:total|balance)|undo|rollback|restore|carry forward|supersede[ds]?)\b/i.test(text)) return false
  return /\b(?:stateful|reducer|state transitions?|event log|chronolog(?:y|ical(?:ly)?)|arrival order|in sequence|in order|each revision|revision history|running (?:balance|total)|posted by|latest (?:entry|revision|version|record))\b/i.test(text) &&
    /\b(?:apply|trace|process|reconcile|replay|calculate|evaluate|changes?|revisions?|entries|events?|transactions?|updates?|states?|deltas?|records?|balance|total)\b/i.test(text)
}

/** Locate independent data-heavy sequences in the *current* message.
 * Only line numbers appear in the reminder. Text is never sent to a
 * worker because it was detected here, and no answer key is required. */
export function uncheckedSequences(message:string, checked:readonly string[]):string[] {
  if (message.length>24000 || !orderedWork(message)) return []
  const lines=message.split(/\r\n?|\n/)
  const counts=(s:string)=>(s.match(/\b\d+(?:[.:]\d+)?\b/g) ?? []).length
  const pending:string[]=[]
  for(let i=0;i<lines.length && pending.length<4;i++) {
    if (!orderedWork(lines[i])) continue
    let end=i
    while(end+1<lines.length && end-i<10 && counts(lines[end+1])>=2 &&
        !/^\s*(?:#{1,6}\s|(?:[A-Z]|\d+)[.)]\s)/.test(lines[end+1]) && !orderedWork(lines[end+1])) end++
    const segment=lines.slice(i,end+1)
    const data=segment.filter(x=>counts(x)>=2)
    if (counts(segment.join(' '))>=4 && data.length &&
        !checked.some(text=>data.every(line=>text.includes(line.trim()))))
      pending.push(i===end ? String(i+1) : `${i+1}–${end+1}`)
    i=end
  }
  return pending
}

/** Only fills an omitted preference on an unstaffed step. The existing
 * role ceiling and model approval path still have the final say. */
export function suggestedComplexity(objective:string, check:string, handoff?:string):SpecialistComplexity|undefined {
  const work = objective+' '+check
  const task = classifyTask(work)
  // A subject's name is a poor proxy for the difficulty of reading one
  // label. Keep risk checks separate, and never infer this for a sequence,
  // a judgment, a mutation or a multi-part instruction.
  if (task.kind === 'lookup' && !task.parallel && work.length < 240 && (handoff?.length ?? 0) < 400 &&
      /^(?:find|locate|look up)\b/i.test(objective.trim()) &&
      /\b(?:label|name|title|identifier|version|timestamp|date)\b/i.test(objective) &&
      !/\b(?:and|then|rank|compare|update|publish|change|submit|remove|delete|apply|grant|assign|create|write|authorize|approve|migrate|reconcile|trace|calculate|explain|review|audit|exception|decision|credentials?|permissions?)\b/i.test(work) &&
      !orderedWork(work+' '+(handoff??''))) return 'simple'
  if (task.risky || /\b(?:high impact|irreversible|compliance decision|contractual liability)\b/i.test(work)) return 'critical'
  if (orderedWork(work+' '+(handoff??'')) || task.complexity==='complex') return 'complex'
  if (task.kind==='lookup' && !task.parallel && work.length<240 && (handoff?.length ?? 0)<400 &&
      !/\b(?:rank|compare|reconcile|aggregate|filter|trace|exception|calculate|sum|explain)\b/i.test(work)) return 'simple'
  if (task.kind === 'implementation' || /\b(?:rank|sort|filter|classify)\b/i.test(work)) return 'standard'
}

function defaults(input: ProcedureRequest, kind: ProjectMemory['kind'], complexity: SpecialistComplexity) {
  const steps: ProcedureStep[] = []
  const objective = input.objective + ' ' + input.check
  if (input.anchors.length) steps.push('locate')
  const ordered = orderedWork(objective+' '+(input.handoff ?? ''))
  if (ordered) steps.push('replay')
  if (kind === 'engagement') {
    if (/\b(?:reconcile|totals?|invoice|budget|variance|balance|amount|revenue|sum|ratio|quota)\b/i.test(objective)) steps.push('reconcile')
    if (complexity === 'complex' || complexity === 'critical') steps.push('exceptions')
    steps.push('verify','cite')
  } else {
    if (classifyTask(objective).kind === 'debugging') steps.push('reproduce')
    if (input.modes.includes('impact') || !ordered && (complexity === 'complex' || complexity === 'critical')) steps.push('trace')
    if (complexity === 'critical') steps.push('exceptions')
    steps.push('verify')
  }
  return steps
}

/** Only host-written verbs survive the run. A change of revision or a
 * negative result supersedes older successes and produces a new check,
 * never an attempt to retrieve stale client facts or replay a prompt. */
export function chooseProcedure(input: ProcedureRequest): Procedure {
  const { ctx, role, route, history } = input
  const kind = projectKindOf(ctx.project)
  const complexity = input.complexity ?? 'standard'
  const scope = procedureScope(ctx,role,route)
  const fields = topics(scope,input.objective,input.check,input.handoff)
  const target = { kind, complexity, scope, topics:fields.ids, anchors:sorted(input.anchors) }
  const rows = history?.policy.mode === 'adaptive' && !input.steps ? history.entries
    .filter(e => e.roleId === role.id && e.runId !== ctx.run.id && e.memory)
    .map(e => ({e, status:matching(e,target,fields)})).filter(x => x.status)
    .reverse().sort((a,b) => b.e.at - a.e.at) : []
  const examples = new Set<string>(), corrections = new Set<string>()
  const evidence: string[] = []
  const recent = rows[0]
  let plan = input.steps ?? defaults(input,kind,complexity)
  if (recent) {
    const best = recent.e.memory!
    if (recent.status === 'reviewed') plan = plan.includes('replay') && !best.steps.includes('replay')
      ? ['replay', ...best.steps] : best.steps
    else plan = [recent.status === 'changed' ? 'compare' : 'isolate', ...plan, 'verify']
    for (const row of rows) {
      if (row.status !== recent.status || examples.size >= 8) break
      if (recent.status === 'reviewed' && row.e.memory!.steps.join() !== best.steps.join()) break
      examples.add(row.e.runId)
      evidence.push(digest(row.e.runId,row.e.at,row.status,row.e.memory!.result))
      if (row.status === 'repair' || row.e.memory!.result === 'revised') corrections.add(row.e.runId)
    }
  }
  if (input.revised && !input.steps) plan = ['isolate', ...plan, 'verify']
  const steps = [...new Set(plan)]
  while (steps.length > 5) {
    const optional = steps.findIndex(s=>['locate','trace','reproduce','exceptions'].includes(s))
    steps.splice(optional === -1 ? steps.findIndex(s=>!['replay','verify','cite'].includes(s)) : optional,1)
  }
  return {
    record:{ ...target, steps, applied:!!examples.size },
    practice:{ steps, sources:input.anchors.length, examples:examples.size, corrections:corrections.size,
      ...(recent ? { reason:recent.status === 'changed' ? 'changed' : recent.status === 'repair' ? 'feedback' : 'reuse' } : {}) },
    version:digest(steps,evidence)
  }
}

export function procedureText(steps: readonly ProcedureStep[]) {
  return steps.map(s => s === 'replay' ?
    'Replay in order. Track state per key, including side effects of rejected updates. Cross-check the counts independently' :
    STEP_LABEL[s]).join(' → ') + '.'
}

interface Worker { model: string; tier: ModelTier; effort: Effort }

function matchesTask(e: Observation, target: Procedure['record'], connection: string, goal: StaffingGoal, now: number) {
  const m = e.memory
  return !!m && e.connection === connection && e.goal === goal && m.scope === target.scope &&
    m.kind === target.kind && m.complexity === target.complexity &&
    m.topics[0] === target.topics[0] && m.topics[1] === target.topics[1] &&
    !!m.topics[3] && m.topics[3] === target.topics[3] &&
    sorted(m.anchors).join() === target.anchors.join() &&
    Number.isFinite(e.at) && e.at <= now && now - e.at <= 90*86400000
}

/** Forecast remaining time only for a repeated, independently verified
 * method with identical inputs on the same deployment. Never learn a
 * deadline or a priority. One correction or rejection resets the sample. */
export function measuredMinutes(history: LearningSnapshot | undefined, procedure: Procedure,
  worker: Worker, connection: string, goal: StaffingGoal, now: number): number | undefined {
  if (history?.policy.mode !== 'adaptive') return
  const target = procedure.record
  const examples = new Map<string,number>()
  const rows = history.entries.filter(e => e.model === worker.model && e.tier === worker.tier &&
    e.effort === worker.effort && matchesTask(e,target,connection,goal,now))
    .sort((a,b) => b.at - a.at)
  for (const row of rows) {
    if (row.outcome === 'corrected' || row.outcome === 'failed' || row.memory?.result !== 'accepted') break
    if (row.outcome !== 'passed' || row.interventions || row.retries || row.failure || row.recovered ||
        row.memory.steps.join() !== target.steps.join() || !row.duration || row.duration <= 0 ||
        !Number.isFinite(row.duration) || examples.has(row.runId)) continue
    examples.set(row.runId,row.duration)
    if (examples.size >= 7) break
  }
  if (examples.size < 3) return
  const times = [...examples.values()].sort((a,b) => a-b)
  const midpoint = Math.floor(times.length/2)
  const median = (times[midpoint] + times[Math.floor((times.length-1)/2)]) / 2
  return Math.min(1440, Math.max(1/60,median/60_000))
}

/** Look for a cheaper, independently confirmed configuration for the
 * identical task. Never run a paid exploration or pool comparable-looking
 * roles across projects. The caller still checks current unit prices,
 * the approved route, the exact eligible model, role limits and budget. */
export function measuredWorkers(history: LearningSnapshot | undefined, procedure: Procedure | undefined,
  baseline: Worker, connection: string, goal: StaffingGoal, now: number) {
  const choices: { request: Worker; source: string; examples: number; cost: number }[] = []
  const target = procedure?.record
  if (history?.policy.mode !== 'adaptive' || !target || target.complexity === 'critical' || goal === 'speed') return choices
  const groups = new Map<string,Map<string,Observation>>()
  const veto = new Set<string>()
  const key = (e:Worker) => JSON.stringify([e.model,e.tier,e.effort])
  for (const e of history.entries) {
    const m = e.memory
    if (!m || !e.tier || !e.effort || !e.model || !matchesTask(e,target,connection,goal,now)) continue
    const id = key({ model:e.model,tier:e.tier,effort:e.effort })
    if (e.outcome === 'corrected' || m.result !== 'accepted' || e.outcome === 'failed') veto.add(id)
    if (e.outcome !== 'passed' || e.interventions || e.recovered || e.retries || e.failure ||
        e.task.risky || e.task.ambiguous || m.steps.join() !== target.steps.join() ||
        !e.cost || e.cost <= 0 || !Number.isFinite(e.cost) || !e.duration || e.duration < 0 || !Number.isFinite(e.duration)) continue
    const rows = groups.get(id) ?? new Map()
    if (!rows.has(e.runId)) rows.set(e.runId,e)
    groups.set(id,rows)
  }
  const origin = key(baseline)
  const authors = groups.get(origin)
  if (!authors || authors.size < 2 || veto.has(origin)) return choices
  const refs = [...authors.values()]
  for (const [id,group] of groups) {
    if (id === origin || veto.has(id)) continue
    const trials = [...group.values()].filter(e => !authors.has(e.runId))
    if (trials.length < 3) continue
    const {tier,effort,model} = trials[0]
    if (!tier || !effort || compareTier(tier,baseline.tier) > 0 || compareEffort(effort,baseline.effort) > 0 ||
        (tier === baseline.tier && model !== baseline.model) ||
        (target.complexity === 'complex' && effort === 'low')) continue
    const cost = Math.max(...trials.map(e => e.cost!))
    if (cost >= Math.min(...refs.map(e => e.cost!)) ||
        (goal === 'balanced' && Math.max(...trials.map(e => e.duration!)) > Math.max(...refs.map(e => e.duration!)))) continue
    choices.push({ request:{model,tier,effort},cost,examples:refs.length + trials.length,
      source:digest(id,refs.map(e => e.runId),trials.map(e => e.runId)) })
  }
  return choices.sort((a,b) => a.cost-b.cost)
}

/** Only license a small relevance boost for previously reviewed source
 * versions. The index never opens a source by a remembered location. */
export function previouslyUsed(history: LearningSnapshot | undefined, scopes: ReadonlySet<string>): string[] {
  if (history?.policy.mode !== 'adaptive') return []
  const found = new Map<string, string>()
  for (const entry of [...history.entries].reverse().sort((a,b) => b.at-a.at)) {
    const m = entry.memory
    if (!m || !scopes.has(m.scope)) continue
    const use = m.result !== 'rejected' && entry.outcome !== 'failed' && entry.outcome !== 'corrected'
    for (const pair of m.anchors) {
      const id = pair.split(':')[0]
      if (!found.has(id)) found.set(id, use ? pair : '')
      if (found.size >= 96) return [...found.values()].filter(Boolean)
    }
  }
  return [...found.values()].filter(Boolean)
}
