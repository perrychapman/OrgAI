import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { holdoutCase } from './holdout.mjs'
import { gradeDeliverable, liveCase, sections, wireFormat } from './live-cases.mjs'
import { createLiveAdaptiveTrial, validateAdaptiveOptions } from './live-trial.mjs'
import { scoreTrials } from './report.mjs'
import { transferCase } from './transfer.mjs'

const kinds = ['code', 'engagement']
const variants = ['stable', 'change']

function promptLine(prompt, prefix) {
  const line = prompt.split('\n').find(value => value.startsWith(prefix))
  assert.ok(line, 'Expected one named source row')
  return line
}

function confirmedPolicy(update) {
  const match = /sign-off (?:confirms|specifies) (\w+) mode and a minimum (?:of |middle score of )(\d+)/.exec(update)
  assert.ok(match, 'Expected a controlling sign-off with a mode and threshold')
  return { name: match[1], minimum: Number(match[2]) }
}

function codeAnswers({ prompt, update }, { countDuplicates = false, ignoreMultiplicity = false } = {}) {
  const health = [...promptLine(prompt, 'Build status flags:').matchAll(/=(\d)/g)]
    .reduce((total, [, value]) => total + Number(value), 0)
  const policy = confirmedPolicy(update)
  const formulaData = promptLine(prompt, 'Formula catalog').split('): ')[1].slice(0, -1)
  // Accumulate leaves in declaration order so any unresolved reference causes a failure.
  const leaves = new Map()
  for (const entry of formulaData.split('; ')) {
    const [id, rawInputs] = entry.split(': ')
    const reached = rawInputs.split(' ').flatMap(input => {
      if (/^[a-z]$/.test(input)) return [input]
      assert.ok(leaves.has(input), 'Expected a declared prerequisite')
      return leaves.get(input)
    })
    leaves.set(id, countDuplicates ? reached : [...new Set(reached)])
  }
  const selected = [...leaves].filter(([, cells]) => cells.length >= policy.minimum).map(([id]) => id)

  const tests = [...promptLine(prompt, 'Independent export tests').matchAll(/(\d{3}) (\d{3}) (\d{3})/g)]
  assert.ok(['Strict', 'Reordered'].includes(policy.name))
  function matches(actual, reference) {
    if (policy.name === 'Strict') return actual === reference
    return [...new Set(reference)].every(item => ignoreMultiplicity
      ? actual.includes(item)
      : actual.split(item).length === reference.split(item).length)
  }
  const balances = { A: 0, B: 0, denied: 0 }
  for (const [, reference, A, B] of tests) {
    const matchesA = matches(A, reference)
    const matchesB = matches(B, reference)
    balances.A += Number(matchesA)
    balances.B += Number(matchesB)
    balances.denied += Number(!matchesA && !matchesB)
  }
  return { health, policy, selected, balances }
}

function engagementAnswers({ prompt, update }, { useAverage = false, assignTies = false } = {}) {
  const health = [...promptLine(prompt, 'Readiness flags:').matchAll(/=(\d)/g)]
    .reduce((total, [, value]) => total + Number(value), 0)
  const policy = confirmedPolicy(update)
  const rows = [...promptLine(prompt, 'Trial site ratings').matchAll(/(\w+\d+) (\d+) (\d+) (\d+)/g)]
  const selected = rows.filter(([, , ...ratings]) => {
    const scores = ratings.map(Number)
    const sum = scores.reduce((total, score) => total + score, 0)
    const low = Math.min(...scores)
    const middle = useAverage ? sum / scores.length : sum - low - Math.max(...scores)
    return low >= 2 && middle >= policy.minimum
  }).map(([, id]) => id)

  const [A, B, ...stops] = [...promptLine(prompt, 'The depot routing check').matchAll(/\((\d+),(\d+)\)/g)]
    .map(([, x, y]) => [Number(x), Number(y)])
  assert.ok(['Flat', 'Stairs'].includes(policy.name))
  const verticalWeight = policy.name === 'Flat' ? 1 : 2
  const balances = { A: 0, B: 0, denied: 0 }
  for (const [x, y] of stops) {
    const distance = ([a, b]) => Math.abs(x - a) + verticalWeight * Math.abs(y - b)
    const difference = distance(A) - distance(B)
    if (difference < 0 || (assignTies && difference === 0)) balances.A++
    else if (difference > 0) balances.B++
    else balances.denied++
  }
  return { health, policy, selected, balances }
}

test('transfer answer keys agree with independent derivations from the four prompts and updates', () => {
  for (const [kind, solve] of [['code', codeAnswers], ['engagement', engagementAnswers]]) {
    for (const variant of variants) {
      const fixture = transferCase(kind, variant)
      assert.deepEqual(solve(fixture), fixture.gold)
    }
  }
})

test('plausible shortcuts do not pass either changed reviewer check', () => {
  const code = transferCase('code', 'change')
  const engagement = transferCase('engagement', 'change')
  for (const [fixture, candidate, section] of [
    [code, codeAnswers(code, { countDuplicates: true }), 'selected'],
    [code, codeAnswers(code, { ignoreMultiplicity: true }), 'balances'],
    [engagement, engagementAnswers(engagement, { useAverage: true }), 'selected'],
    [engagement, engagementAnswers(engagement, { assignTies: true }), 'balances']
  ]) {
    const grades = gradeDeliverable(candidate, fixture.gold)
    assert.equal(grades[section], 'incorrect')
    for (const other of sections.filter(key => key !== section)) assert.equal(grades[other], 'verified')
  }
})

test('transfer keeps the four-section contract and both independent results change on the new decision', () => {
  for (const kind of kinds) {
    const stable = transferCase(kind, 'stable')
    const changed = transferCase(kind, 'change')
    assert.deepEqual(Object.keys(stable), ['prompt', 'update', 'gold', 'draft', 'first'])
    assert.equal(stable.prompt, changed.prompt)
    assert.ok(stable.prompt.includes(wireFormat))
    assert.ok(stable.prompt.includes('two different reviewers'))
    assert.ok(!stable.prompt.includes(stable.update) && !stable.prompt.includes(changed.update))
    assert.equal(stable.first, 'selected')
    assert.equal(changed.first, 'balances')
    const { health, ...draft } = stable.gold
    assert.deepEqual(stable.draft, draft)
    assert.deepEqual(changed.draft, draft)
    assert.equal(changed.gold.health, health)
    assert.deepEqual(gradeDeliverable(stable.gold, changed.gold), {
      health: 'verified', policy: 'incorrect', selected: 'incorrect', balances: 'incorrect'
    })
    for (const previous of [liveCase, holdoutCase]) {
      for (const variant of variants) {
        const { gold } = previous(kind, variant)
        assert.ok(stable.gold.selected.every(id => !gold.selected.includes(id)))
        assert.notEqual(stable.gold.policy.name, gold.policy.name)
        assert.notEqual(changed.gold.policy.name, gold.policy.name)
      }
    }
    const reversed = { ...changed.gold, selected: [...changed.gold.selected].reverse() }
    assert.equal(gradeDeliverable(reversed, changed.gold).selected, 'incorrect')
  }
  assert.throws(() => transferCase('other', 'stable'), RangeError)
  assert.throws(() => transferCase('code', 'other'), RangeError)
})

const check = (condition, code) => assert.ok(condition, code)
const routes = { model: 'gpt-6-luna', effort: 'low' }
const record = (gold, answers) => ({
  sessionLoop: { specialists: Object.keys(answers).map(id => ({
    id: `check-${id}`, agentId: id, phase: 'accepted', attempts: 1
  })) },
  agents: Object.fromEntries(Object.entries(answers).map(([id, result]) => [id, {
    state: 'done', result: JSON.stringify(result), endedAt: Date.now()
  }])),
  transcript: gold ? [{ agentId: 'root', block: { kind: 'text', text: JSON.stringify(gold) } }] : []
})

test('transfer change needs fresh accepted evidence from two workers, even when the final answer is right', () => {
  for (const kind of kinds) {
    const telemetry = {}
    const config = { provider: 'codex', model: routes.model, kind, adaptive: 'change' }
    const trial = createLiveAdaptiveTrial({ ...config, transfer: true }, telemetry, check)
    const previous = createLiveAdaptiveTrial({ ...config, holdout: true }, {}, check)
    assert.deepEqual(trial.limits, previous.limits)
    assert.deepEqual(trial.connection, previous.connection)
    assert.equal(telemetry.transfer, true)
    assert.equal(telemetry.holdout, false)
    assert.equal(telemetry.contract, 2)
    assert.ok(!trial.canUseTool(true))
    const { gold, draft } = transferCase(kind, 'change')
    const start = id => trial.bindContext({ bridgedChild: { agentId: id }, roles: [routes] })
    trial.markStarted()
    start('old-selection')
    trial.beginUpdate(record(undefined, {}))
    trial.markUpdateSent()
    start('new-balances')
    start('new-selection')

    const stale = { selected: draft.selected }
    const balances = { balances: gold.balances }
    const selection = { selected: gold.selected }
    trial.snapshot(record(gold, { 'old-selection': stale, 'new-balances': balances }))
    assert.equal(telemetry.acceptedSuperseded, 1)
    assert.equal(telemetry.deliverableVerified, true)
    assert.equal(telemetry.independentChecks, false)
    trial.snapshot(record(gold, { 'old-selection': selection, 'new-balances': balances }))
    assert.equal(telemetry.independentChecks, false)
    trial.snapshot(record(gold, { 'new-balances': { ...selection, ...balances } }))
    assert.equal(telemetry.independentChecks, false)
    trial.snapshot(record(gold, { 'new-balances': balances, 'new-selection': selection }))
    assert.equal(telemetry.independentChecks, true)
    assert.equal(telemetry.verifiedCompletion, true)
    assert.equal(telemetry.rank.matched, true)
  }
})

test('transfer and previous report records cannot be substituted or silently pooled', () => {
  const legacy = { round: 'sample', effort: 'medium', holdout: true }
  const fresh = { round: 'sample', effort: 'medium', transfer: true }
  const filenames = []
  const report = scoreTrials([legacy, fresh], name => {
    filenames.push(name)
    const isTransfer = name.endsWith('-transfer.json')
    const [, side, provider, kind, variant] = name.split('-')
    const record = { provider, kind, variant, leadEffort: 'medium', holdout: !isTransfer, contract: 2,
      result: 'adaptive-measured', userUpdates: 1, grades: [], workerStarts: 0,
      answerChecks: Object.fromEntries(sections.map(section => [section, 'verified'])), deliverableVerified: true }
    if (variant === 'change' && side === 'new') record.transfer = !isTransfer
    else if (isTransfer) record.transfer = true
    return record
  })
  assert.equal(new Set(filenames).size, 32)
  assert.equal(report.pairs.length, 16)
  for (const cohort of [report, report.transfer]) {
    assert.equal(cohort.results.all.planned, 8)
    assert.equal(cohort.results.all.base.measured, 8)
    assert.equal(cohort.results.all.new.measured, 4)
    assert.equal(cohort.byEffort.medium.matched, 4)
  }
  assert.equal(Object.hasOwn(scoreTrials([legacy], () => undefined), 'transfer'), false)
  assert.throws(() => scoreTrials([fresh, fresh], () => undefined))
  assert.throws(() => scoreTrials([{ ...legacy, transfer: true }], () => undefined))
})

test('transfer selectors require one adaptive suite and retain the previous CLI classifications', () => {
  const optionMap = (...flags) => new Map([['--adaptive-trial', 'stable'], ...flags.map(flag => [flag, true])])
  assert.equal(validateAdaptiveOptions(optionMap(), check), 'stable')
  assert.equal(validateAdaptiveOptions(optionMap('--holdout'), check), 'stable')
  assert.equal(validateAdaptiveOptions(optionMap('--transfer'), check), 'stable')
  assert.throws(() => validateAdaptiveOptions(optionMap('--holdout', '--transfer'), check), /choose-one-adaptive-cohort/)
  assert.throws(() => validateAdaptiveOptions(optionMap('--map-trial', '--transfer'), check), /choose-one-live-test/)

  const run = (script, ...args) => spawnSync(process.execPath, [fileURLToPath(new URL(`../../${script}`, import.meta.url)), ...args],
    { encoding: 'utf8' })
  for (const [args, code] of [
    [['--transfer'], 'transfer-requires-adaptive-trial'],
    [['--holdout'], 'holdout-requires-adaptive-trial'],
    [['--adaptive-trial', 'change', '--transfer', '--holdout'], 'choose-one-adaptive-cohort'],
    [['--adaptive-trial', 'stable', '--transfer'], 'consent-and-explicit-priced-budget-required'],
    [['--adaptive-trial', 'change', '--holdout'], 'consent-and-explicit-priced-budget-required']
  ]) {
    const result = run('smoke-session-loops.mjs', ...args)
    assert.equal(result.status, 2)
    assert.equal(JSON.parse(result.stdout).code, code)
  }

  // A nonexistent directory ensures no accidental dependence on saved trial records.
  const dir = fileURLToPath(new URL('./transfer.test.mjs/not-a-directory', import.meta.url))
  const report = run('bench-adaptive-report.mjs', dir, 'sample:low:holdout', 'sample:low:transfer')
  assert.equal(report.status, 1)
  const parsed = JSON.parse(report.stdout)
  assert.equal(parsed.results.all.planned, 8)
  assert.equal(parsed.transfer.results.all.planned, 8)
  assert.equal(run('bench-adaptive-report.mjs', dir, 'sample:low:unknown').status, 2)
})
