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
  for (const [name, get] of Object.entries({ calibratedTokens: x => tokenTotal(x.data), costUsd: x => finite(x.data?.observedCostUsd) ? x.data.observedCostUsd : null, wallMs: x => finite(x.data?.wallMs) ? x.data.wallMs : null })) {
    const usable = complete.filter(pair => pair.every(x => get(x) !== null))
    const values = {}
    for (let i = 0; i < 2; i++) {
      const total = sum(usable.map(pair => get(pair[i])))
      const correct = sum(usable.map(pair => pair[i].strict.filter(g => (!level || g.level === level) && g.matched).length))
      // Each level has two of eight questions; usage and time cannot be observed per question.
      const allocation = level ? 0.25 : 1
      values[arms[i]] = { total: total * allocation, meanPerSession: ratio(total * allocation, usable.length), ...(name === 'costUsd' ? { accurateAnswers: correct, costPerAccurateAnswer: ratio(total * allocation, correct) } : {}) }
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
    caveats: ['Synthetic tasks and a small non-random sample do not establish production effects.', 'Primary quality counts every planned question; failed, missing, duplicate, malformed and invalid-format sessions receive zero. Strict and semantic scores are separate; unavailable semantic scores count as zero in the planned denominator and their scored denominator is shown.', 'Matched usage, observed cost and wall time exclude both arms when either session is incomplete; each metric also excludes pairs missing that metric. Cost per accurate answer uses observed cost divided by strict correct answers.', 'Calibrated tokens sum input, output, cache read and cache write as reported by each provider; token accounting and pricing differ between providers. Cost uses observed provider or computed values, not estimates.', 'Level usage, cost and time are one-quarter of session totals because per-question measurements are unavailable; these are allocations, not measured level costs.', 'Spend sums known estimated costs for every matching file including failed runs and out-of-matrix records; unreadable files and missing estimates remain unknown. Choose a cohort-specific prefix to exclude pilots.'] }
}
function pct(n) { return n === null ? 'n/a' : `${(n * 100).toFixed(1)}%` }
function num(n, digits = 2) { return n === null ? 'n/a' : n.toFixed(digits) }
export function markdown(report) {
  const lines = ['# Project map trial report', '', `Cohort prefix: ${report.cohort.prefix}. Planned: ${report.cohort.plannedSessions} sessions / ${report.cohort.plannedQuestions} questions.`, '', '| Group | Primary lexical | Primary mapped | Strict L / M | Semantic L / M | Complete pairs / planned |', '|---|---:|---:|---:|---:|---:|']
  const row = (name, g) => { const l=g.quality.lexical, m=g.quality.mapped; lines.push(`| ${name} | ${l.primaryCorrect}/${l.plannedQuestions} (${pct(l.primaryRate)}) | ${m.primaryCorrect}/${m.plannedQuestions} (${pct(m.primaryRate)}) | ${l.strictCorrect} / ${m.strictCorrect} | ${l.semanticCorrect} / ${m.semanticCorrect} | ${g.matched.completePairs}/${g.matched.plannedPairs} |`) }
  row('Overall', report.overall)
  for (const [name,g] of Object.entries(report.byProvider)) row(`Provider: ${name}`,g)
  for (const [name,g] of Object.entries(report.byProject)) row(`Project: ${name}`,g)
  for (const [name,g] of Object.entries(report.byLevel)) row(`Level: ${name}`,g)
  lines.push('', '| Matched metric | Pairs | Lexical mean/session | Mapped mean/session |', '|---|---:|---:|---:|')
  for (const [name,m] of Object.entries(report.overall.matched.metrics)) lines.push(`| ${name} | ${m.pairs} | ${num(m.lexical.meanPerSession, name === 'costUsd' ? 6 : 2)} | ${num(m.mapped.meanPerSession, name === 'costUsd' ? 6 : 2)} |`)
  const c=report.overall.matched.metrics.costUsd
  lines.push('', `Matched cost per accurate answer: lexical $${num(c.lexical.costPerAccurateAnswer, 6)}, mapped $${num(c.mapped.costPerAccurateAnswer, 6)}.`, `Known estimated spend across ${report.spend.files} readable matching files: $${num(report.spend.knownEstimatedUsd, 6)}; ${report.spend.unknownEstimateCount} missing estimates, ${report.spend.unreadableCount} unreadable files.`, '', 'Session statuses:')
  for (const arm of arms) lines.push(`- ${arm}: ${Object.entries(report.overall.quality[arm].statuses).map(([k,v]) => `${k} ${v}`).join(', ')}`)
  lines.push('', ...report.caveats.map(c => `- ${c}`), '', `Anomalies: ${report.anomalies.length}. See JSON for cell and file accounting.`, '')
  return lines.join('\n')
}
