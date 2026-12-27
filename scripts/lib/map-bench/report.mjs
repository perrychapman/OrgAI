import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const providers = ['claude', 'codex'], arms = ['lexical', 'mapped'], kinds = ['code', 'engagement'], revisions = [1, 2]
const levels = ['simple', 'standard', 'complex', 'critical']
const finite = n => typeof n === 'number' && Number.isFinite(n) && n >= 0
const sum = xs => xs.reduce((a, b) => a + b, 0)
const ratio = (a, b) => b ? a / b : null
const key = (p, k, r, a) => `${p}/${k}/${r}/${a}`
const expectedLevel = q => levels[Math.floor((q - 1) / 2)]

function grades(value) {
  if (!Array.isArray(value) || value.length !== 8) return null
  const sorted = [...value].sort((a, b) => a?.question - b?.question)
  return sorted.every((g, i) => g?.question === i + 1 && g.level === expectedLevel(i + 1) && typeof g.matched === 'boolean') ? sorted : null
}
function inspect(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d) || d.result !== 'map-measured') return { status: 'failed' }
  const strict = grades(d.grades)
  if (!strict || typeof d.formatValid !== 'boolean') return { status: 'invalid-record' }
  const semantic = d.formatValid ? strict : d.semantic?.status === 'scored' ? grades(d.semantic.grades) : null
  return { status: d.formatValid ? 'complete' : 'invalid-format', strict, semantic }
}
function tokenTotal(d) {
  const t = d?.tokens
  return t && ['input', 'output', 'cacheRead', 'cacheWrite'].every(k => finite(t[k])) ? sum(['input', 'output', 'cacheRead', 'cacheWrite'].map(k => t[k])) : null
}
function quality(records, level) {
  const out = {}
  for (const arm of arms) {
    const selected = records.filter(x => x.arm === arm), qs = level ? 2 : 8
    const count = (r, field) => (r[field] ?? []).filter(g => (!level || g.level === level) && g.matched).length
    out[arm] = { plannedQuestions: selected.length * qs, primaryCorrect: sum(selected.map(r => r.status === 'complete' ? count(r, 'strict') : 0)),
      strictCorrect: sum(selected.map(r => count(r, 'strict'))), semanticCorrect: sum(selected.map(r => count(r, 'semantic'))),
      semanticScoredQuestions: sum(selected.map(r => r.semantic ? qs : 0)), statuses: Object.fromEntries(['complete','invalid-format','failed','invalid-record','missing','duplicate'].map(s => [s, selected.filter(r => r.status === s).length])) }
    for (const field of ['primaryCorrect', 'strictCorrect', 'semanticCorrect']) out[arm][field.replace('Correct','Rate')] = ratio(out[arm][field], out[arm].plannedQuestions)
  }
  return out
}
function comparison(records, level) {
  const pairs = []
  for (const p of providers) for (const k of kinds) for (const r of revisions) {
    const l = records.find(x => x.provider === p && x.kind === k && x.revision === r && x.arm === 'lexical')
    const m = records.find(x => x.provider === p && x.kind === k && x.revision === r && x.arm === 'mapped')
    if (l && m) pairs.push([l,m])
  }
  const complete = pairs.filter(pair => pair.every(x => x.status === 'complete'))
  const metrics = {}
  const chars = r => {
    if (!Array.isArray(r.data?.navigation) ||
        r.data.navigation.some(n=>!n || typeof n !== 'object' || Array.isArray(n))) return null
    const calls = r.data.navigation.filter(n=>!level || expectedLevel(n.question) === level)
    if (calls.length !== (level ? 2 : 8) || new Set(calls.map(n=>n.question)).size !== calls.length ||
        calls.some(n=>n.status !== 'ok' || !finite(n.resultChars) ||
          !Number.isInteger(n.question) || n.question < 1 || n.question > 8)) return null
    return sum(calls.map(n=>n.resultChars))
  }
  const measurements = level ? {lookupCharacters:chars} : {
    calibratedTokens: x => tokenTotal(x.data),
    costUsd: x => finite(x.data?.observedCostUsd) ? x.data.observedCostUsd : null,
    wallMs: x => finite(x.data?.wallMs) ? x.data.wallMs : null,
    lookupCharacters:chars
  }
  for (const [name, get] of Object.entries(measurements)) {
    const usable = complete.filter(pair => pair.every(x => get(x) !== null))
    const values = {}
    for (let i = 0; i < 2; i++) {
      const total = sum(usable.map(pair => get(pair[i])))
      const correct = sum(usable.map(pair => pair[i].strict.filter(g => (!level || g.level === level) && g.matched).length))
      values[arms[i]] = { total, meanPerSession: ratio(total, usable.length),
        ...(name === 'costUsd' ? { accurateAnswers: correct, costPerAccurateAnswer: ratio(total, correct) } : {}),
        ...(name === 'lookupCharacters' ? {meanPerLookup:ratio(total,usable.length*(level?2:8))} : {}) }
    }
    metrics[name] = { pairs: usable.length, excludedForMissingMetric: complete.length - usable.length, ...values }
  }
  return { plannedPairs: pairs.length, completePairs: complete.length, droppedIncompletePairs: pairs.length - complete.length, metrics }
}
function group(records, level) { return { quality: quality(records, level), matched: comparison(records, level) } }
export function summarize(dir, prefix = 'field-') {
  if (!prefix || prefix.includes('/') || prefix.includes('\\')) throw new Error('Prefix must be a nonempty filename prefix')
  const entries = [], anomalies = []
  for (const file of readdirSync(dir).filter(f => f.startsWith(prefix) && f.endsWith('.json')).sort()) {
    let d
    try { d = JSON.parse(readFileSync(join(dir, file), 'utf8')) } catch { anomalies.push({ file, reason: 'unreadable-or-invalid-json' }); continue }
    entries.push({ file, data: d })
  }
  const records = []
  for (const provider of providers) for (const kind of kinds) for (const revision of revisions) for (const arm of arms) {
    const matches = entries.filter(({data: d}) => d?.provider === provider && d?.kind === kind && d?.revision === revision && d?.arm === arm)
    const record = { provider, kind, revision, arm, id: key(provider, kind, revision, arm) }
    if (!matches.length) record.status = 'missing'
    else if (matches.length > 1) { record.status = 'duplicate'; anomalies.push({ id: record.id, reason: 'duplicate-cell', files: matches.map(x => x.file) }) }
    else Object.assign(record, { file: matches[0].file, data: matches[0].data }, inspect(matches[0].data))
    records.push(record)
  }
  const recognized = new Set(records.flatMap(r => r.file ? [r.file] : (anomalies.find(a => a.id === r.id)?.files ?? [])))
  for (const e of entries) if (!recognized.has(e.file)) anomalies.push({ file: e.file, reason: 'outside-planned-matrix' })
  // Spend covers every matching input once, including duplicates and failed or out-of-matrix runs.
  const spend = { files: entries.length, knownEstimatedUsd: sum(entries.map(e => finite(e.data?.estimatedCostUsd) ? e.data.estimatedCostUsd : 0)), unknownEstimateCount: entries.filter(e => !finite(e.data?.estimatedCostUsd)).length, unreadableCount: anomalies.filter(a => a.reason === 'unreadable-or-invalid-json').length }
  const byProvider = Object.fromEntries(providers.map(p => [p, group(records.filter(x => x.provider === p))]))
  const byProject = Object.fromEntries(kinds.map(k => [k, group(records.filter(x => x.kind === k))]))
  const byLevel = Object.fromEntries(levels.map(l => [l, group(records, l)]))
  return { schemaVersion: 1, cohort: { prefix, plannedSessions: records.length, plannedQuestions: records.length * 8, records: records.map(({ data, strict, semantic, ...safe }) => safe) }, overall: group(records), byProvider, byProject, byLevel, spend, anomalies,
    caveats: [
      'These are small synthetic samples. Real project results will vary.',
      'Primary accuracy counts every planned question. Failed, missing, duplicate and invalid sessions score zero. Separate strict and semantic scores keep formatting issues visible.',
      'Usage, cost and wall time include only complete pairs with both measurements. Cost per correct answer divides their estimated spend by their correct answers.',
      'Total tokens include input, output, cache reads and cache creation. Provider accounting differs. Costs are estimates at reported or configured prices.',
      'Each difficulty level reports measured characters per result. Only whole sessions have provider token and cost figures.',
      'Spend includes every readable file in the cohort, including failed runs. Costs for unreadable files and missing estimates are unknown.'
    ] }
}
function pct(n) { return n === null ? 'n/a' : `${(n * 100).toFixed(1)}%` }
function num(n, digits = 2) { return n === null ? 'n/a' : n.toFixed(digits) }
export function markdown(report) {
  const lines = ['# Project map trials', '',
    `The ${report.cohort.prefix} cohort covers ${report.cohort.plannedSessions} sessions and ${report.cohort.plannedQuestions} planned questions.`,
    '', '| Group | Search | Map | Search result chars | Map result chars | Pairs |', '|---|---:|---:|---:|---:|---:|']
  const row=(label,g)=>{
    const l=g.quality.lexical, m=g.quality.mapped, chars=g.matched.metrics.lookupCharacters
    lines.push(`| ${label} | ${l.primaryCorrect}/${l.plannedQuestions} (${pct(l.primaryRate)}) | ${m.primaryCorrect}/${m.plannedQuestions} (${pct(m.primaryRate)}) | ${num(chars.lexical.meanPerLookup,0)} | ${num(chars.mapped.meanPerLookup,0)} | ${g.matched.completePairs}/${g.matched.plannedPairs} |`)
  }
  row('Overall',report.overall)
  for (const group of [report.byProvider,report.byProject,report.byLevel]) {
    for (const [key,g] of Object.entries(group)) row(key==='codex'?'Codex':key[0].toUpperCase()+key.slice(1),g)
  }
  lines.push('','| Mean per session | Complete pairs | Search | Map |','|---|---:|---:|---:|')
  const labels={calibratedTokens:'Total tokens',costUsd:'Estimated USD',wallMs:'Elapsed ms',lookupCharacters:'Result characters'}
  for (const [name,m] of Object.entries(report.overall.matched.metrics)) {
    const places=name==='costUsd'?6:2
    lines.push(`| ${labels[name]} | ${m.pairs} | ${num(m.lexical.meanPerSession,places)} | ${num(m.mapped.meanPerSession,places)} |`)
  }
  const c=report.overall.matched.metrics.costUsd
  lines.push('',`Estimated cost per correct answer was $${num(c.lexical.costPerAccurateAnswer,6)} for search and $${num(c.mapped.costPerAccurateAnswer,6)} for the map.`,
    `Known estimated spend was $${num(report.spend.knownEstimatedUsd,6)} across ${report.spend.files} files. The cohort had ${report.spend.unknownEstimateCount} missing estimates and ${report.spend.unreadableCount} unreadable files.`,
    '', '## Session counts','', '| Method | Complete | Invalid format | Failed | Missing | Duplicate | Invalid record |','|---|---:|---:|---:|---:|---:|---:|')
  for (const arm of arms) {
    const v=report.overall.quality[arm].statuses
    lines.push(`| ${arm==='mapped'?'Map':'Search'} | ${v.complete} | ${v['invalid-format']} | ${v.failed} | ${v.missing} | ${v.duplicate} | ${v['invalid-record']} |`)
  }
  lines.push('','## Interpretation','', ...report.caveats.map(c=>`- ${c}`),'',`See the JSON report for individual sessions and ${report.anomalies.length} input anomalies.`,'')
  return lines.join('\n')
}
