import type { Observation, PickResult, TaskShape } from './learning'
import type { StaffingGoal } from './types'

function demandingScope(t: string): boolean {
  return t.length > 1200 || /\b(complex|multiple|migration|across|redesign)\b/.test(t)
}

/** Staffing may plan for size. A size adjective in a short answer request
 * (a product label, a font or an object) is weaker evidence for buying an
 * extra turn after the lead has answered. Keep scope and risk independent. */
export function directReviewSignal(text: string, ordered = false): boolean {
  const task = classifyTask(text)
  if (task.risky || task.parallel) return true
  if (task.complexity !== 'complex') return false
  return ordered || demandingScope(text.toLowerCase()) || /\blarge[- ]scale\b/i.test(text) ||
    ['implementation','design','debugging','review'].includes(task.kind)
}

export function classifyTask(text: string): TaskShape {
  const t = text.toLowerCase()
  const kind: TaskShape['kind'] = /\b(review|audit|inspect)\b/.test(t) ? 'review'
    : /\b(debug|diagnose|investigate|fix|bug)\b/.test(t) ? 'debugging'
      : /\b(design|architect|architecture|plan)\b/.test(t) ? 'design'
        : /\b(implement|build|create|add|develop)\b/.test(t) ? 'implementation'
          : /\b(rename|format|typo|replace)\b/.test(t) ? 'mechanical'
            : /\b(find|lookup|look up|search|locate)\b/.test(t) ? 'lookup' : 'general'
  return {
    kind,
    complexity: demandingScope(t) || /\blarge\b/.test(t) ? 'complex'
      : /\b(small|simple|minor|one-line|typo)\b/.test(t) ? 'small' : 'standard',
    risky: /\b(security|payment|production|delete|migration|credentials|privacy|permissions?|race|authentication|authorization|data loss)\b/.test(t),
    ambiguous: t.trim().length < 20 || /\b(maybe|somehow|unclear|unsure)\b/.test(t),
    parallel: /\b(parallel|independent|multiple|separate)\b/.test(t)
  }
}

function sameTask(a: TaskShape, b: TaskShape): boolean {
  return a.kind === b.kind && a.complexity === b.complexity && a.risky === b.risky &&
    a.ambiguous === b.ambiguous && a.parallel === b.parallel
}

const excluded = new Set(['transient', 'context', 'dependency', 'workspace', 'permission', 'brief', 'conflict', 'budget', 'ambiguous', 'unknown'])
const ageLimit = 90 * 24 * 60 * 60 * 1000

export function learnedPick(entries: Observation[], task: TaskShape, roleId: string, connection: string, goal: StaffingGoal, now: number, models?: string[]): PickResult | undefined {
  if (task.ambiguous || !Number.isFinite(now)) return undefined
  const groups = new Map<string, Observation[]>()
  for (const e of entries) {
    if (!sameTask(e.task, task) || e.roleId !== roleId || e.connection !== connection ||
      !e.model || !e.tier || !e.effort || (models && !models.includes(e.model)) ||
      !Number.isFinite(e.at) || e.at > now || now - e.at > ageLimit ||
      (e.outcome !== 'passed' && e.outcome !== 'failed' && e.outcome !== 'corrected') ||
      (e.failure && excluded.has(e.failure)) || e.recovered || (e.interventions > 0 && e.outcome === 'passed')) continue
    const key = JSON.stringify([e.model, e.tier, e.effort])
    const group = groups.get(key) ?? []
    if (!group.some(item => item.runId === e.runId)) group.push(e)
    groups.set(key, group)
  }
  const candidates = [...groups.values()].filter(g => g.length >= 5 && g.filter(e => e.outcome === 'passed').length / g.length >= 0.8)
  if (!candidates.length) return undefined
  const median = (values: number[]): number | undefined => {
    if (!values.length) return undefined
    values.sort((a, b) => a - b)
    const middle = Math.floor(values.length / 2)
    return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2
  }
  const metric = (g: Observation[], field: 'cost' | 'duration'): number | undefined =>
    median(g.filter(e => e.outcome === 'passed').map(e => e[field]).filter((v): v is number => v !== undefined && Number.isFinite(v) && v >= 0))
  // Include failed attempts in spend per verified result. Never assume a missing price is free.
  const costs = candidates.map(g => g.every(e=>e.cost!==undefined && Number.isFinite(e.cost) && e.cost>=0)
    ? g.reduce((sum,e)=>sum+e.cost!,0)/g.filter(e=>e.outcome==='passed').length : undefined)
  const times = candidates.map(g => metric(g, 'duration'))
  const normalize = (v: number | undefined, values: (number | undefined)[]): number => {
    if (v === undefined) return 1
    const known = values.filter((n): n is number => n !== undefined)
    const max = Math.max(...known)
    return max > 0 ? v / max : 0
  }
  const scored = candidates.map((g, i) => {
    const success = g.filter(e => e.outcome === 'passed').length
    const confidence = (success + 1) / (g.length + 2)
    const cost = normalize(costs[i], costs)
    const time = normalize(times[i], times)
    const penalty = goal === 'cost' ? cost * 0.2 + time * 0.05 : goal === 'speed' ? time * 0.2 + cost * 0.05 : (cost + time) * 0.125
    return { g, confidence, score: confidence - penalty }
  }).sort((a, b) => b.score - a.score || b.g.length - a.g.length || a.g[0].model.localeCompare(b.g[0].model))
  const best = scored[0]
  return { model: best.g[0].model, tier: best.g[0].tier!, effort: best.g[0].effort!, confidence: best.confidence, samples: best.g.length, reason: 'Based on recent comparable outcomes and normalized cost and duration.' }
}

export function teamAdvice(entries: Observation[], task: TaskShape, goal: StaffingGoal, proactive = false): string {
  const comparable = entries.filter(e => e.roleId === 'root' && sameTask(e.task, task) && e.outcome === 'passed' && Number.isFinite(e.agents) && e.agents >= 1)
  const solo = comparable.filter(e => e.agents === 1).length
  const pooled = entries.filter(e => e.roleId === '' && e.runId === '' && sameTask(e.task,task) && e.agents > 1)
  const team = comparable.filter(e => e.agents > 1).length
  let shape = task.complexity === 'small' || !task.parallel ? 'solo' : task.complexity === 'complex' ? 'lead' : 'flat'
  const median = (group:Observation[],field:'duration'|'cost'|'wait') => {
    const values = group.map(row=>row[field]).filter((v):v is number=>v!==undefined && Number.isFinite(v) && v>=0).sort((a,b)=>a-b)
    return values.length >= 3 ? values[Math.floor(values.length/2)] : undefined
  }
  const individual = comparable.filter(row=>row.agents===1)
  const delegated = comparable.filter(row=>row.agents>1)
  const ratio = (field:'duration'|'cost') => {
    const baseline=median(individual,field)
    const alternative=median(delegated,field)
    return baseline && alternative!==undefined ? alternative/baseline : undefined
  }
  const time = ratio('duration')
  const spend = ratio('cost')
  const score = goal==='speed' ? time : goal==='cost' ? spend :
    time!==undefined && spend!==undefined ? (time+spend)/2 : undefined
  if (score!==undefined && score>1.1) shape='solo'
  if (score!==undefined && score<0.9 && task.parallel && shape==='solo') shape='flat'
  const pooledWait = median(pooled,'wait')
  const estimate = (time===undefined ? '' : ' Team median elapsed time including coordination was ' + Math.round(100*time) + '% of solo.') +
    (pooledWait===undefined ? '' : ' Comparable shared team runs spent a median ' + Math.round(pooledWait/1000) + ' seconds waiting.')
  const overhead = shape === 'solo' ? 'Delegation overhead is avoided' : 'Delegation adds coordination and handoff overhead'
  const savings = task.parallel ? 'independent work may save elapsed time' : 'limited parallel work offers little elapsed-time savings'
  const gates = task.risky ? 'Require independent review and verification.' : 'Require appropriate verification and any mandated review.'
  if (proactive) {
    const counts = solo || team ? ` Comparable successes included ${solo} solo and ${team} team runs.` : ''
    const evidence = spend === undefined ? '' : ` Team median cost was ${Math.round(spend * 100)}% of solo.`
    return `Choose staffing from the current work.${counts}${estimate}${evidence} ${gates}`
  }
  return `Suggest ${shape} staffing for the ${goal} goal. ${overhead}. ${savings}. Comparable successful root runs: ${solo} solo, ${team} team.${estimate} ${gates}`
}
