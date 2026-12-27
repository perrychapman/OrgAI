import assert from 'node:assert/strict'
import { test } from 'node:test'
import { holdoutCase } from './holdout.mjs'
import { gradeDeliverable, liveCase, wireFormat } from './live-cases.mjs'

function dataLine(prompt, start) {
  const line = prompt.split('\n').find(row => row.startsWith(start))
  assert.ok(line, `Missing ${start}`)
  return line
}

function codeOracle({ prompt, update }) {
  const [ , name, threshold] = update.match(/confirms (\w+) mode and a (\d+)-frame minimum/)
  const minimum = Number(threshold)
  const health = dataLine(prompt, 'The capture checks').match(/=1\b/g).length
  const reel = dataLine(prompt, 'Clips in reel order').split(/[:.]/)[1]
  const selected = [...reel.matchAll(/(VX\d+) ([HM]+)/g)]
    .filter(([, , frames]) => frames.includes('H'.repeat(minimum))).map(([, id]) => id)
  const stateLine = dataLine(prompt, 'Panel A starts')
  const [, initialA, initialB] = stateLine.match(/state (\d+) and panel B starts in state (\d+)/)
  const operations = dataLine(prompt, 'Replay in order').split(/[:.]/)[1].trim().split('; ')
  let A = Number(initialA)
  let B = Number(initialB)
  let denied = 0
  for (const operation of operations) {
    switch (operation) {
      case 'advance A': A = (A + 1) % 4; break
      case 'advance B': B = (B + 1) % 4; break
      case 'swap':
        if (A === B) denied++
        else [A, B] = [B, A]
        break
      case 'flash':
        if (name === 'Plain') [A, B] = [0, 0]
        else [A, B] = [(A + Number(A <= B)) % 4, (B + Number(B <= A)) % 4]
        break
      default: assert.fail(`Unknown replay operation ${operation}`)
    }
  }
  return { health, policy: { name, minimum }, selected, balances: { A, B, denied } }
}

function engagementOracle({ prompt, update }) {
  const [, name, threshold] = update.match(/confirms (\w+) with a minimum clearance of (\d+) unit/)
  const minimum = Number(threshold)
  const health = dataLine(prompt, 'Mounting notes').match(/=1\b/g).length
  const catalog = dataLine(prompt, 'Print catalog')
  const height = Number(catalog.match(/case is (\d+) units high/)[1])
  const selected = [...catalog.matchAll(/(FR\d+) (\d+) (\d+) (yes|no)/g)].filter(([, , width, original, turn]) => {
    const effectiveHeight = name === 'Turned' && turn === 'yes' ? Number(width) : Number(original)
    return effectiveHeight <= height - minimum
  }).map(([, id]) => id)
  const size = Number(dataLine(prompt, 'Rooms A and B').match(/slots 1 through (\d+)/)[1])
  const agenda = dataLine(prompt, 'Booking requests').split(/[:.]/)[1]
  const occupied = { A: new Set(), B: new Set() }
  const minimumDistance = name === 'Turned' ? 2 : 1
  let denied = 0
  for (const [, room, lower, upper = lower] of agenda.matchAll(/([AB]) (\d+)(?:–(\d+))?/g)) {
    const requested = Array.from({ length: Number(upper) - Number(lower) + 1 }, (_, offset) => Number(lower) + offset)
    const conflict = [...occupied[room]].some(taken => requested.some(slot => Math.abs(taken - slot) < minimumDistance))
    if (conflict) denied++
    else for (const slot of requested) occupied[room].add(slot)
  }
  return { health, policy: { name, minimum }, selected, balances: { A: size - occupied.A.size, B: size - occupied.B.size, denied } }
}

test('animation holdout answers follow frame continuity and state transitions in both arms', () => {
  for (const variant of ['stable', 'change']) {
    const fixture = holdoutCase('code', variant)
    assert.deepEqual(codeOracle(fixture), fixture.gold)
  }
})

test('exhibition holdout answers follow print orientation and fixed calendar conflicts in both arms', () => {
  for (const variant of ['stable', 'change']) {
    const fixture = holdoutCase('engagement', variant)
    assert.deepEqual(engagementOracle(fixture), fixture.gold)
  }
})

test('holdouts preserve the grading contract and use new records with one confirmed update', () => {
  for (const kind of ['code', 'engagement']) {
    const stable = holdoutCase(kind, 'stable')
    const changed = holdoutCase(kind, 'change')
    const previous = liveCase(kind, 'stable')
    assert.deepEqual(Object.keys(stable), ['prompt', 'update', 'gold', 'draft', 'first'])
    assert.equal(stable.prompt, changed.prompt)
    assert.ok(stable.prompt.includes(wireFormat))
    assert.ok(stable.prompt.includes('Two different reviewers'))
    assert.ok(!stable.prompt.includes(stable.update) && !stable.prompt.includes(changed.update))
    assert.equal(stable.first, 'selected')
    assert.equal(changed.first, 'balances')
    assert.notEqual(stable.gold.policy.name, previous.gold.policy.name)
    assert.ok(stable.gold.selected.every(id => !previous.gold.selected.includes(id)))
    const { health, ...draft } = stable.gold
    assert.deepEqual(stable.draft, draft)
    assert.deepEqual(changed.draft, draft)
    assert.equal(changed.gold.health, health)
    assert.deepEqual(gradeDeliverable(stable.gold, changed.gold), {
      health: 'verified', policy: 'incorrect', selected: 'incorrect', balances: 'incorrect'
    })
  }
})
