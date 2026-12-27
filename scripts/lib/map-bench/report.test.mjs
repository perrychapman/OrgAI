import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { summarize, markdown } from './report.mjs'

const levels = ['simple','standard','complex','critical']
function trial(arm, extra = {}) {
  return { provider:'claude', kind:'code', revision:1, arm, result:'map-measured', formatValid:true,
    grades: Array.from({length:8}, (_,i) => ({ question:i+1, level:levels[Math.floor(i/2)], matched:i<6 })),
    tokens:{ input:1, output:2, cacheRead:3, cacheWrite:4 }, observedCostUsd:0.08, estimatedCostUsd:0.09, wallMs:100, ...extra }
}
function fixture(fn) { const dir=mkdtempSync(join(tmpdir(),'map-report-')); try { fn(dir, (name, value) => writeFileSync(join(dir,name), typeof value === 'string' ? value : JSON.stringify(value))) } finally { rmSync(dir,{recursive:true,force:true}) } }
test('planned denominator, complete matched metrics, and measured result sizes for each level', () => fixture((dir,write) => {
  const navigation=Array.from({length:8},(_,i)=>({question:i+1,status:'ok',resultChars:10+i}))
  write('field-l.json', trial('lexical',{navigation})); write('field-m.json', trial('mapped',{navigation}))
  write('pilot.json', trial('mapped'))
  const r=summarize(dir,'field-'); assert.equal(r.overall.quality.lexical.plannedQuestions,64)
  assert.equal(r.overall.quality.lexical.primaryCorrect,6); assert.equal(r.overall.matched.plannedPairs,8)
  assert.equal(r.overall.matched.completePairs,1); assert.equal(r.overall.matched.metrics.calibratedTokens.lexical.total,10)
  assert.equal(r.overall.matched.metrics.costUsd.lexical.costPerAccurateAnswer,0.08/6)
  assert.equal(r.byLevel.simple.matched.metrics.costUsd,undefined)
  assert.equal(r.byLevel.simple.matched.metrics.lookupCharacters.lexical.total,21)
  assert.equal(r.byLevel.critical.matched.metrics.lookupCharacters.mapped.meanPerLookup,16.5)
  assert.equal(r.spend.knownEstimatedUsd,0.18); assert.match(markdown(r), /Complete pairs/)
}))
test('failures and invalid formats are zero for primary, and drop both paired arms', () => fixture((dir,write) => {
  write('field-l.json', trial('lexical', { formatValid:false, semantic:{status:'scored', grades:trial('lexical').grades} }))
  write('field-m.json', trial('mapped', { result:'refused-or-failed', estimatedCostUsd:0.05 }))
  const r=summarize(dir,'field-'); const q=r.overall.quality
  assert.equal(q.lexical.primaryCorrect,0); assert.equal(q.lexical.strictCorrect,6); assert.equal(q.lexical.semanticCorrect,6)
  assert.equal(q.lexical.semanticScoredQuestions,8); assert.equal(q.mapped.statuses.failed,1)
  assert.equal(r.overall.matched.completePairs,0); assert.equal(r.spend.knownEstimatedUsd,0.14)
}))
test('duplicate, unreadable, invalid grades, and missing metric are explicit', () => fixture((dir,write) => {
  write('field-a.json',trial('lexical')); write('field-b.json',trial('lexical'))
  write('field-c.json',trial('mapped')); write('field-d.json','{')
  const r=summarize(dir,'field-'); assert.equal(r.overall.quality.lexical.statuses.duplicate,1)
  assert.equal(r.spend.unreadableCount,1); assert.equal(r.overall.matched.completePairs,0)
}))
test('missing measurements exclude an entire complete pair per metric', () => fixture((dir,write) => {
  write('field-l.json',trial('lexical')); write('field-m.json',trial('mapped',{tokens:undefined}))
  const r=summarize(dir,'field-'); assert.equal(r.overall.matched.completePairs,1)
  assert.equal(r.overall.matched.metrics.calibratedTokens.pairs,0); assert.equal(r.overall.matched.metrics.wallMs.pairs,1)
}))
test('a malformed navigation record cannot inflate the result size sample', () => fixture((dir,write) => {
  const navigation=Array.from({length:8},(_,i)=>({question:i+1,status:'ok',resultChars:20}))
  write('field-l.json',trial('lexical',{navigation}))
  write('field-m.json',trial('mapped',{navigation:[...navigation,null]}))
  const report=summarize(dir,'field-')
  assert.equal(report.overall.matched.metrics.lookupCharacters.pairs,0)
  assert.equal(report.byLevel.complex.matched.metrics.lookupCharacters.pairs,0)
  assert.equal(report.overall.matched.metrics.costUsd.pairs,1)
}))
test('bad grade shape is invalid rather than trusted', () => fixture((dir,write) => {
  write('field-l.json',trial('lexical',{grades:[]})); const r=summarize(dir,'field-')
  assert.equal(r.overall.quality.lexical.statuses['invalid-record'],1)
}))
