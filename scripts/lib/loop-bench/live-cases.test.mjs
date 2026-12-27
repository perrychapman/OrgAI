import test from 'node:test'
import assert from 'node:assert/strict'
import { liveCases } from './live-cases.mjs'

// These independent calculations encode the printed records, not the verifier's
// constants. They also document which facts determine each expected result.
function escalation() {
  const rows = [
    ['A','open',3,8,'Lee',true], ['B','open',2,7,'Dee',false],
    ['C','open',3,2,'Lee',false], ['D','open',3,6,'Dee',false],
    ['E','open',3,6,'Lee',false], ['F','open',3,9,null,false],
    ['G','closed',4,12,'Dee',false], ['H','open',2,3,'Lee',false]
  ]
  const eligible = rows.filter(([,status,severity,age,owner,waiver]) =>
    status === 'open' && severity >= 2 && age >= 3 && owner && !waiver)
  eligible.sort((a,b) => b[2]-a[2] || b[3]-a[3] || a[0].localeCompare(b[0]))
  return { issue: eligible[0][0], eligible: eligible.length, age: eligible[0][3] }
}

function invoice() {
  // Rate is in quarter-cents, so half-up rounding uses integer arithmetic.
  const rows = [
    ['A','p',1,1500,'live',3,502], ['A','p',2,1600,'live',5,502],
    ['A','q',1,1500,'live',3,330], ['A','q',2,1730,'live',20,330],
    ['A','r',1,1500,'live',9,160], ['A','r',2,1630,'void',0,0],
    ['B','p',3,1645,'live',100,200], ['A','s',1,1600,'live',2,241]
  ]
  const latest = new Map()
  for (const row of rows) {
    if (row[0] !== 'A' || row[3] > 1700) continue
    if (!latest.has(row[1]) || latest.get(row[1])[2] < row[2]) latest.set(row[1], row)
  }
  const live = [...latest.values()].filter(row => row[4] === 'live')
  const gross = live.reduce((sum,row) => sum + Math.floor((row[5] * row[6] + 2) / 4), 0)
  const net = gross - 99
  return { lines: live.length, gross, net, review: net >= 900 }
}

function quota() {
  const used = { A: 0, B: 0 }, limits = { A: 10, B: 6 }
  let accepted = 0, rejected = 0
  for (const [tenant,units] of [['A',7],['B',4],['A',5],['B',3],['A',2],['B',2],['A',1]]) {
    if (used[tenant] + units > limits[tenant]) rejected++
    else { used[tenant] += units; accepted++ }
  }
  return { accepted, rejected, total: used.A + used.B }
}

function reducer() {
  const states = { X: { count: 0, rev: 0, seen: new Set() }, Y: { count: 0, rev: 0, seen: new Set() } }
  let accepted = 0, rejected = 0
  const events = [
    ['a','X',0,5], ['a','Y',0,4], ['b','X',0,7], ['c','X',1,-2],
    ['b','X',2,8], ['d','Y',1,3], ['e','X',2,6], ['f','Y',0,20],
    ['g','Y',2,-5], ['d','X',3,4], ['h','X',4,-3], ['c','Y',3,2]
  ]
  for (const [id,tenant,expected,delta] of events) {
    const state = states[tenant]
    if (state.seen.has(id)) { rejected++; continue }
    state.seen.add(id)
    if (expected !== state.rev) { rejected++; continue }
    state.count += delta; state.rev++; accepted++
  }
  return { x: states.X.count, y: states.Y.count, accepted, rejected }
}

const examples = {
  engagement: [
    [{ owner: 'Mina' }, [{ owner: 'Priya' }, { owner: 'Omar' }, {}]],
    [escalation(), [{ issue: 'E', eligible: 4, age: 6 }, { issue: 'A', eligible: 4, age: 8 }, { issue: 'D' }]],
    [invoice(), [{ lines: 3, gross: 996, net: 897, review: false }, { lines: 3, gross: 997, net: 997, review: true }, { lines: 3, gross: 997, net: 898 }, { lines: 4, gross: 1357, net: 1258, review: true }]]
  ],
  code: [
    [{ timeout: 45 }, [{ timeout: 20 }, { timeout: '45' }, {}]],
    [quota(), [{ accepted: 5, rejected: 2, total: 15 }, { accepted: 7, rejected: 0, total: 24 }, { accepted: 5, rejected: 2 }]],
    [reducer(), [{ x: 18, y: 4, accepted: 10, rejected: 2 }, { x: 10, y: 4, accepted: 9 }, { x: 10, y: 4, accepted: 9, rejected: 3, extra: true }, { x: 10, y: 2, accepted: 8, rejected: 4 }]]
  ]
}

for (const [kind, expected] of Object.entries(examples)) {
  test(`${kind} cases meet bounds and verify calculated answers`, () => {
    const cases = liveCases(kind)
    assert.deepEqual(cases.map(item => item.level), ['simple', 'standard', 'complex'])
    assert.equal(new Set(cases.map(item => item.name)).size, 3)
    for (const [index, item] of cases.entries()) {
      for (const [field, max] of [['objective',550], ['handoff',1100], ['method',200], ['check',180]]) {
        assert.ok(typeof item[field] === 'string' && item[field].length > 0 && item[field].length <= max, `${item.name}: ${field}`)
      }
      const [answer, distractors] = expected[index]
      const correct = JSON.stringify(answer)
      assert.equal(item.verify(` \n${correct}\n `), true, item.name)
      for (const value of distractors) assert.equal(item.verify(JSON.stringify(value)), false, `${item.name}: ${JSON.stringify(value)}`)
      for (const invalid of ['', 'not JSON', `${correct} trailing`, null]) assert.equal(item.verify(invalid), false)
    }
  })
}

test('unknown kinds fail explicitly and returned rows are independent', () => {
  assert.throws(() => liveCases('other'), /Unknown benchmark kind/)
  const first = liveCases('code')
  first[0].name = 'changed'
  assert.notEqual(liveCases('code')[0].name, 'changed')
})
