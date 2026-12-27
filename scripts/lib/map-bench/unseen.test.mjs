import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { unseenCases } from './unseen.mjs'
import { holdoutCases } from './holdout.mjs'

test('unseen cases are balanced and anchored to unique real source lines', async () => {
  assert.equal(unseenCases.length, 12)
  assert.equal(new Set(unseenCases.map(c => c.id)).size, 12)
  assert.equal(new Set(unseenCases.map(c => c.question)).size, 12)
  for (const level of ['simple', 'standard', 'complex', 'critical']) {
    assert.equal(unseenCases.filter(c => c.level === level).length, 3)
  }
  const heldFiles = new Set(holdoutCases.flatMap(c => c.evidence.map(e => e.file)))
  const files = new Set()
  for (const c of unseenCases) {
    assert.match(c.id, /^[a-z0-9-]+$/)
    assert.ok(c.question.trim().length > 20)
    assert.ok(c.evidence.length)
    const entries = new Set()
    for (const { file, contains } of c.evidence) {
      assert.match(file, /^src\/(?:[\w.-]+\/)*[\w.-]+\.tsx?$/)
      assert.ok(contains.length > 0 && contains.length <= 170 && !/[\r\n]/.test(contains))
      assert.ok(!heldFiles.has(file), `${c.id}: holdout source ${file}`)
      const source = await readFile(new URL(`../../../${file}`, import.meta.url), 'utf8')
      const matches = source.split(/\r?\n/).filter(line => line.includes(contains))
      assert.equal(matches.length, 1, `${c.id}: ${file}: ${contains}`)
      assert.ok(!matches[0].trim().startsWith('//'), `${c.id}: comment anchor`)
      entries.add(`${file}:${contains}`)
      files.add(file)
    }
    assert.equal(entries.size, c.evidence.length, `${c.id}: repeated evidence`)
  }
  assert.ok(files.size >= 12)
})
