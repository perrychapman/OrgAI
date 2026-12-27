import { test } from 'node:test'
import assert from 'node:assert/strict'
import { measure, mapLines, traffic } from './measure-holdout.mjs'
test('strict file and literal single-line evidence; unique file coverage', () => {
  const gold = [{ file: 'src/a.ts', contains: '  long exact text' }, { file: 'src/a.ts', contains: 'second' }, { file: 'src/b.ts', contains: 'x' }]
  const lines = [{ file: 'src/a.ts', text: '  long exact text' }, { file: 'src/b.ts', text: 'x' }]
  assert.deepEqual(measure(gold, lines, ['src/a.ts', 'src/a.ts']), { filesFound: 1, filesTotal: 2, top1: true, linesFound: 2, linesTotal: 3, wholeCase: false })
  assert.equal(measure(gold, [{ file: 'src/a.ts', text: 'long exact text' }], []).linesFound, 0)
  assert.equal(measure([{file:'src/a.ts', contains:'one two'}], [{file:'src/a.ts', text:'one'}, {file:'src/a.ts', text:'two'}], []).linesFound, 0)
})
test('map output strips line number only and traffic supports tokenizer', () => {
  assert.deepEqual(mapLines({text: JSON.stringify({results:[{file:'src/a.ts',lines:['42  exact']}]})}), {paths:['src/a.ts'],lines:[{file:'src/a.ts',text:' exact'}]})
  assert.equal(traffic('a','b', s => s.length).tokens, 6)
})

test('runner preserves partial and warm results without saving evidence text', async () => {
  const { runHoldout } = await import('./measure-holdout.mjs')
  const source = { list: async () => ({files:['src/a.ts'], partial:false}), read: async () => ({text:'secret anchor', revision:'1'}) }
  let n = 0
  class FakeIndex { async query() { n++; return {text:JSON.stringify({results:[{file:'src/a.ts',lines:['1 secret anchor']}]}),partial:n===1,indexed:1,parsed:n===1?1:0} } }
  const report = await runHoldout({ProjectIndex:FakeIndex,open:async()=>source,cases:[{id:'one',level:'simple',question:'find the anchor?',evidence:[{file:'src/a.ts',contains:'secret anchor'}]}]})
  assert.equal(report.rows[0].routing.partial, true)
  assert.equal(report.rows[0].routing.warmPartial, false)
  assert.equal(report.rows[0].warmParity, true)
  assert.equal(report.rows[0].extraRead.coverage.wholeCase, true)
  assert.ok(!JSON.stringify(report).includes('secret anchor'))
})
