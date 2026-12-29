// A paired cell is one combination of connection, project and update.
// Failures and omissions stay in the denominator. Cost, latency and total
// tokens compare the same completed pairs and never price an absent record.
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { evidenceOutcomes, reviewerSections, specialistActions, specialistOutcomes, timingFields } from './handoff.mjs'
import { adaptiveRoutes, higherLeadTiers } from './lead-profile.mjs'

const sides = ['base', 'new']
const providers = ['claude','codex']
const kinds = ['code','engagement']
const changes = ['stable','change']
const fields = ['health','policy','selected','balances']
const counts = ['input','output','cacheRead','cacheWrite']
const finite = n => Number.isFinite(n) && n >= 0
const count = n => Number.isSafeInteger(n) && n >= 0
const sum = (rows, key) => rows.reduce((n,row) => n + (row[key] ?? 0), 0)
const byKey = (keys, value) => Object.fromEntries(keys.map(key => [key, value(key)]))
const groups = { all: () => true }
for (const key of [...providers,...kinds,...changes]) {
  groups[key] = p => p.provider === key || p.kind === key || p.variant === key
}

function handoffDiagnostics(data) {
  if (data?.version !== 1) return undefined
  const { calls, evidence, distinctReviewers, verifiedCompletion, alignedCompletion, staffingEscalations } = data
  if (!count(calls?.attempted) || !count(calls.afterFirstCorrectWorker) || calls.afterFirstCorrectWorker > calls.attempted ||
      !count(staffingEscalations) || typeof distinctReviewers !== 'boolean' || typeof verifiedCompletion !== 'boolean' ||
      typeof alignedCompletion !== 'boolean' ||
      !specialistActions.every(key => count(calls.byAction?.[key])) || !specialistOutcomes.every(key => count(calls.byOutcome?.[key])) ||
      !reviewerSections.every(key => count(evidence?.[key]?.comparableAccepted) && count(evidence[key].correctAccepted) &&
        evidenceOutcomes.includes(evidence[key].final))) return undefined
  return {
    timing: byKey(timingFields, key => finite(data.timing?.[key]) ? data.timing[key] : null),
    calls: { attempted: calls.attempted, afterFirstCorrectWorker: calls.afterFirstCorrectWorker,
      byAction: byKey(specialistActions, key => calls.byAction[key]),
      byOutcome: byKey(specialistOutcomes, key => calls.byOutcome[key]) },
    evidence: byKey(reviewerSections, key => {
      const { comparableAccepted, correctAccepted, final } = evidence[key]
      return { comparableAccepted, correctAccepted, final }
    }),
    distinctReviewers, verifiedCompletion, alignedCompletion, staffingEscalations
  }
}

function grade(record, cell) {
  if (!record) return { status:'missing' }
  const cost = finite(record.estimatedCostUsd) ? record.estimatedCostUsd : null
  const leadTier = cell.leadTier ?? 'fast'
  const leadModel = adaptiveRoutes[cell.provider][leadTier]
  if (record.provider !== cell.provider || record.kind !== cell.kind || record.variant !== cell.variant ||
      record.leadEffort !== cell.effort || !!record.holdout !== cell.holdout ||
      (record.transfer ?? false) !== (cell.transfer ?? false) || record.contract !== 2 ||
      (record.leadTier === undefined ? 'fast' : record.leadTier) !== leadTier ||
      ((leadTier !== 'fast' || record.model !== undefined) && record.model !== leadModel))
    return { status:'invalid', cost }
  const handoff = handoffDiagnostics(record.handoff)
  const diagnostics = handoff ? { handoff } : {}
  if (record.result !== 'adaptive-measured') return { status:'stopped', cost, ...diagnostics }
  if (leadTier !== 'fast' && (record.leadWire !== 'provider-confirmed' || record.leadObservedModel !== leadModel))
    return { status:'mismatch', cost, ...diagnostics }
  const workers = record.grades
  if (record.userUpdates !== 1 || !Array.isArray(workers) || workers.length !== record.workerStarts ||
      !fields.every(k => ['verified','incorrect','missing'].includes(record.answerChecks?.[k])))
    return { status:'incomplete', cost, ...diagnostics }
  const mismatches = workers.filter(w => !w?.staffingMatches || w.usageMismatch ||
    (w.observedModel && w.observedModel !== w.model) || w.wire === 'unconfirmed').length
  if (mismatches || record.usageMismatches) return { status:'mismatch',cost,mismatches, ...diagnostics }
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
    superseded:workers.filter(w=>w.superseded).length,
    ...diagnostics
  }
}

function summarizeHandoffs(pairs, complete) {
  const observed = byKey(sides, side => pairs.filter(pair => pair[side].handoff).length)
  if (observed.base + observed.new === 0) return {}
  const matched = complete.filter(pair => sides.every(side => pair[side].handoff))
  const timings = byKey(timingFields, key => matched.filter(pair => sides.every(side => finite(pair[side].handoff.timing[key]))))
  return { handoff: {
    observed,
    matched: matched.length,
    timingPairs: byKey(timingFields, key => timings[key].length),
    ...byKey(sides, side => {
      const handoffs = matched.map(pair => pair[side].handoff)
      const calls = handoffs.map(row => row.calls)
      const evidence = handoffs.flatMap(row => reviewerSections.map(section => row.evidence[section]))
      return {
        meanTimingMs: byKey(timingFields, key => {
          const rows = timings[key].map(pair => pair[side].handoff.timing)
          return rows.length ? sum(rows, key) / rows.length : null
        }),
        calls: { attempted: sum(calls, 'attempted'), afterFirstCorrectWorker: sum(calls, 'afterFirstCorrectWorker'),
          byAction: byKey(specialistActions, key => sum(calls.map(row => row.byAction), key)),
          byOutcome: byKey(specialistOutcomes, key => sum(calls.map(row => row.byOutcome), key)) },
        staffingEscalations: sum(handoffs, 'staffingEscalations'),
        evidence: { correctSections: evidence.filter(section => section.correctAccepted > 0).length,
          final: byKey(evidenceOutcomes, key => evidence.filter(section => section.final === key).length),
          distinctReviewers: sum(handoffs, 'distinctReviewers'), verifiedCompletion: sum(handoffs, 'verifiedCompletion'),
          alignedCompletion: sum(handoffs, 'alignedCompletion') }
      }
    })
  } }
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
    timed:timings.length, metered:traffic.length, base:arm('base'), new:arm('new'),
    ...summarizeHandoffs(pairs, complete)
  }
}

function summarizeCohorts(pairs) {
  const results=Object.fromEntries(Object.entries(groups).map(([key,include])=>[key,summarize(pairs.filter(include))]))
  const byEffort=Object.fromEntries([...new Set(pairs.map(p=>p.effort))].map(k=>[k,summarize(pairs.filter(p=>p.effort===k))]))
  return {results,byEffort}
}

export function scoreTrials(cohorts, load, leadTier = 'fast') {
  if (leadTier !== 'fast' && !higherLeadTiers.includes(leadTier)) throw new Error('Invalid adaptive report lead tier.')
  const higherLead = leadTier !== 'fast'
  const pairs = [], seen = new Set()
  for(const {round,effort,holdout=false,transfer=false} of cohorts) {
    const nameParts = transfer ? [round,effort,'transfer'] : [round,effort]
    const cohort = nameParts.join('-')
    if (!/^[a-z0-9]+$/.test(round) || !['low','medium','high'].includes(effort) || typeof holdout !== 'boolean' ||
        typeof transfer !== 'boolean' || (holdout && transfer) || seen.has(cohort))
      throw new Error('Use unique alphanumeric rounds, valid lead effort levels and one fixture suite per cohort.')
    seen.add(cohort)
    for(const provider of providers) for(const kind of kinds) for(const variant of changes) {
      const cell = { round, provider, kind, variant, effort, holdout, ...(transfer ? { transfer } : {}),
        ...(higherLead ? { leadTier } : {}) }
      const pair = {...cell}
      for(const side of sides) {
        const filename = [round,side,provider,kind,variant,effort, ...(transfer ? ['transfer'] : []),
          ...(higherLead ? [leadTier] : [])].join('-') + '.json'
        pair[side] = grade(load(filename),cell)
      }
      pairs.push(pair)
    }
  }
  const transferPairs = pairs.filter(pair => pair.transfer)
  return { ...summarizeCohorts(pairs.filter(pair => !pair.transfer)),
    ...(transferPairs.length ? { transfer: summarizeCohorts(transferPairs) } : {}), ...(higherLead ? { leadTier } : {}), pairs }
}

export function readTrials(dir,cohorts,leadTier) {
  return scoreTrials(cohorts, name=>{
    const file=join(dir,name)
    try {
      if (statSync(file).size > 128*1024) return {}
      return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
    } catch (e) { return e.code === 'ENOENT' ? undefined : {} }
  }, leadTier)
}
