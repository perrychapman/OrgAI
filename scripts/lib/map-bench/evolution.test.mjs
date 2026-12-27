import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runProjectMemoryBenchmark } from './evolution.mjs'

test('real mock sessions evolve project-local memory across the four staffing levels', { timeout: 60_000 }, async () => {
  const report = await runProjectMemoryBenchmark()
  const failures = report.lanes.flatMap(({ kind, complexity, stages }) => stages.flatMap(row =>
    row.failures.map(code => `${kind}/${complexity}/${row.stage}/${code}`)))
  assert.deepEqual(failures, [])
  assert.equal(report.lanes.length, 8)
  const { repeatBytesSaved, ...totals } = report.totals
  assert.deepEqual(totals, {
    runs: 56, accepted: 56, failedRuns: 0, failedChecks: 0, applied: 32, unchangedProcedureReuses: 8,
    sourceInvalidations: 8, mapRecalls: 8, compactRepeats: 56, repeatedOutputs: 0
  })
  assert.ok(repeatBytesSaved > 0)

  const staffing = { simple: ['haiku', 'low'], standard: ['sonnet', 'medium'],
    complex: ['sonnet', 'high'], critical: ['opus', 'high'] }
  for (const [complexity, [model, effort]] of Object.entries(staffing)) {
    const lanes = report.lanes.filter(lane => lane.complexity === complexity)
    assert.deepEqual(lanes.map(lane => lane.kind), ['code', 'engagement'])
    for (const { stages } of lanes) {
      assert.deepEqual(stages.map(row => row.stage), [
        'initial', 'follow-up', 'source-revision', 'other-project', 'corrected', 'forgotten', 'reset'
      ])
      assert.ok(stages.every(row => row.model === model && row.effort === effort && row.memoryRows === 1))
    }
  }

  const output = JSON.stringify(report)
  assert.doesNotMatch(output, /Source confirms|laneThreshold|engagement\.md|evolution-(code|engagement)|\bm1\b|[a-f\d]{32}:[a-f\d]{32}/)
})
