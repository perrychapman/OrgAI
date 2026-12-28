// A paired cell is one combination of connection, project and update.
// Failures and omissions stay in the denominator. Cost, latency and total
// tokens compare the same completed pairs and never price an absent record.
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const sides = ['base', 'new']
const providers = ['claude','codex']
const kinds = ['code','engagement']
const changes = ['stable','change']
const fields = ['health','policy','selected','balances']
const counts = ['input','output','cacheRead','cacheWrite']
const finite = n => Number.isFinite(n) && n >= 0
const sum = (rows, key) => rows.reduce((n,row) => n + (row[key] ?? 0), 0)
const groups = { all: () => true }
for (const key of [...providers,...kinds,...changes]) {
  groups[key] = p => p.provider === key || p.kind === key || p.variant === key
}

function grade(record, cell) {
  if (!record) return { status:'missing' }
  const cost = finite(record.estimatedCostUsd) ? record.estimatedCostUsd : null
  if (record.provider !== cell.provider || record.kind !== cell.kind || record.variant !== cell.variant ||
      record.leadEffort !== cell.effort || !!record.holdout !== cell.holdout || record.contract !== 2)
    return { status:'invalid', cost }
  if (record.result !== 'adaptive-measured') return { status:'stopped', cost }
  const workers = record.grades
  if (record.userUpdates !== 1 || !Array.isArray(workers) || workers.length !== record.workerStarts ||
      !fields.every(k => ['verified','incorrect','missing'].includes(record.answerChecks?.[k])))
    return { status:'incomplete', cost }
  const mismatches = workers.filter(w => !w?.staffingMatches || w.usageMismatch ||
    (w.observedModel && w.observedModel !== w.model) || w.wire === 'unconfirmed').length
  if (mismatches || record.usageMismatches) return { status:'mismatch',cost,mismatches }
  const right = fields.filter(k => record.answerChecks[k] === 'verified').length
  const final = right === fields.length && record.deliverableVerified === true
  const independent = record.independentChecks === true
  const comparable = record.rank?.comparable === true && typeof record.rank.matched === 'boolean'
  return {
    status:'measured', right, final, independent, verified:final && independent && record.verifiedCompletion === true,
    comparable, prioritized:comparable && record.rank.matched, cost,
    tokens:counts.every(k => finite(record.tokens?.[k])) ? counts.reduce((n,k)=>n+record.tokens[k],0) : null,
    seconds:finite(record.wallMs) ? record.wallMs / 1000 : null,
    attempts:workers.length, early:workers.filter(w => w.phase === 'before-update').length,
    usedEstimates:record.planWorkMetadataSeen > 0, revisedEstimates:record.planWorkMetadataChanges > 0,
    prepared:record.scheduling?.conditions > 0,
    superseded:workers.filter(w=>w.superseded).length
  }
}

function summarize(pairs) {
  const complete = pairs.filter(pair => sides.every(side => pair[side].status === 'measured'))
  const prices = complete.filter(pair => sides.every(side => finite(pair[side].cost)))
  const timings = complete.filter(pair => sides.every(side => finite(pair[side].seconds)))
  const traffic = complete.filter(pair => sides.every(side => finite(pair[side].tokens)))
  const arm = side => {
    const all = pairs.map(p => p[side])
    const done = all.filter(row => row.status === 'measured')
    const matched = complete.map(p=>p[side])
    return {
      measured:done.length, failed:all.length-done.length,
      fields:sum(done,'right'), final:sum(done,'final'), independent:sum(done,'independent'),
      verified:sum(done,'verified'), opportunities:sum(done,'comparable'), first:sum(done,'prioritized'),
      usedEstimates:sum(done,'usedEstimates'), revisedEstimates:sum(done,'revisedEstimates'), conditional:sum(done,'prepared'),
      knownCost:sum(all,'cost'), unpriced:all.filter(t=>!finite(t.cost)).length,
      matched:{
        fields:sum(matched,'right'), final:sum(matched,'final'), independent:sum(matched,'independent'),
        verified:sum(matched,'verified'), starts:sum(matched,'attempts'), early:sum(matched,'early'),
        superseded:sum(matched,'superseded'), tokens:sum(traffic.map(p=>p[side]),'tokens'),
        cost:sum(prices.map(p=>p[side]),'cost'), seconds:sum(timings.map(p=>p[side]),'seconds')
      }
    }
  }
  return {
    planned:pairs.length, matched:complete.length, priced:prices.length,
    timed:timings.length, metered:traffic.length, base:arm('base'), new:arm('new')
  }
}

export function scoreTrials(cohorts, load) {
  const pairs = [], seen = new Set()
  for(const {round,effort,holdout=false} of cohorts) {
    if (!/^[a-z0-9]+$/.test(round) || !['low','medium','high'].includes(effort) || typeof holdout !== 'boolean' ||
        seen.has(round+'-'+effort)) throw new Error('Use unique alphanumeric rounds and valid lead effort levels.')
    seen.add(round+'-'+effort)
    for(const provider of providers) for(const kind of kinds) for(const variant of changes) {
      const cell = { round, provider, kind, variant, effort, holdout }
      const pair = {...cell}
      for(const side of sides) {
        const filename = [round,side,provider,kind,variant,effort].join('-')+'.json'
        pair[side] = grade(load(filename),cell)
      }
      pairs.push(pair)
    }
  }
  const results=Object.fromEntries(Object.entries(groups).map(([key,include])=>[key,summarize(pairs.filter(include))]))
  const byEffort=Object.fromEntries([...new Set(pairs.map(p=>p.effort))].map(k=>[k,summarize(pairs.filter(p=>p.effort===k))]))
  return {results,byEffort,pairs}
}

export function readTrials(dir,cohorts) {
  return scoreTrials(cohorts, name=>{
    const file=join(dir,name)
    try {
      if (statSync(file).size > 128*1024) return {}
      return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
    } catch (e) { return e.code === 'ENOENT' ? undefined : {} }
  })
}
