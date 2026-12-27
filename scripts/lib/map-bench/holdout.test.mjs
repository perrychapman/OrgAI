import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { holdoutCases } from './holdout.mjs'

test('frozen holdout has distinct, balanced cases with real single-line evidence', async () => {
  assert.equal(holdoutCases.length, 12)
  assert.equal(new Set(holdoutCases.map(c => c.id)).size, 12)
  assert.equal(new Set(holdoutCases.map(c => c.question)).size, 12)
  for (const level of ['simple', 'standard', 'complex', 'critical']) {
    assert.equal(holdoutCases.filter(c => c.level === level).length, 3)
  }
  const files = new Set()
  const evidenceSets = new Set()
  for (const c of holdoutCases) {
    assert.match(c.id, /^[a-z0-9-]+$/)
    assert.ok(c.question.trim().length > 20)
    assert.ok(c.evidence.length)
    const entries = new Set()
    for (const { file, contains } of c.evidence) {
      assert.match(file, /^src\/(?:[\w.-]+\/)*[\w.-]+\.ts$/)
      assert.ok(contains.length > 0 && contains.length <= 170 && !/[\r\n]/.test(contains))
      const text = await readFile(new URL(`../../../${file}`, import.meta.url), 'utf8')
      assert.ok(text.split(/\r?\n/).some(line => line.includes(contains)), `${c.id}: missing ${file}: ${contains}`)
      files.add(file)
      entries.add(`${file}:${contains}`)
    }
    assert.equal(entries.size, c.evidence.length, `${c.id}: repeated evidence`)
    evidenceSets.add([...entries].sort().join('\n'))
  }
  assert.equal(evidenceSets.size, 12)
  assert.ok(files.size >= 12, 'cases should cover distinct source and test files')
})
