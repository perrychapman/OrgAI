import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createLiveAdaptiveTrial, validateAdaptiveOptions } from './live-trial.mjs'
import { scoreTrials } from './report.mjs'

const modelIds = {
  claude: { fast: 'claude-haiku-5-5', everyday: 'claude-sonnet-5-5', deep: 'claude-opus-5-5' },
  codex: { fast: 'gpt-6-luna', everyday: 'gpt-6.2-sol', deep: 'gpt-6.2-astra' }
}
const check = (condition, code) => assert.ok(condition, code)
const options = { adaptive: 'change', kind: 'code', leadEffort: 'medium', transfer: true }

function setup(provider, leadTier, model = modelIds[provider][leadTier ?? 'fast'], normalize) {
  const telemetry = {}
  const trial = createLiveAdaptiveTrial({ ...options, provider, model, leadTier }, telemetry, check, normalize)
  return { trial, telemetry }
}

test('only the requested provider and tier can select a calibration model', () => {
  const flags = leadTier => new Map([['--adaptive-trial', 'change'], ['--lead-tier', leadTier]])
  assert.throws(() => validateAdaptiveOptions(new Map([['--lead-tier', 'deep']]), check), /lead-tier-requires-adaptive-trial/)
  for (const value of ['fast', 'top', 'other']) {
    assert.throws(() => validateAdaptiveOptions(flags(value), check), /invalid-adaptive-lead-tier/)
  }
  for (const [provider, tiers] of Object.entries(modelIds)) {
    const fast = setup(provider)
    assert.equal(Object.hasOwn(fast.telemetry, 'leadTier'), false)
    assert.throws(() => setup(provider, undefined, tiers.everyday), /invalid-adaptive-route/)
    for (const tier of ['everyday', 'deep']) {
      assert.equal(validateAdaptiveOptions(flags(tier), check), 'change')
      assert.throws(() => setup(provider, tier, tiers.fast), /invalid-adaptive-route/)
      const { trial, telemetry } = setup(provider, tier)
      assert.equal(telemetry.leadTier, tier)
      assert.equal(telemetry.model, tiers[tier])
      assert.equal(telemetry.leadEffort, 'medium')
      assert.deepEqual(trial.limits, fast.trial.limits)
      assert.deepEqual(trial.connection, fast.trial.connection)
      assert.equal(trial.prompt, fast.trial.prompt)
      assert.equal(trial.update, fast.trial.update)
      assert.equal(trial.canUseTool(true), false)
      const project = trial.setup({ roles: [{ model: tiers[tier] }, {}] })
      assert.equal(project.roles[0].model, tiers[tier])
      assert.equal(project.roles[0].effort, 'medium')
      assert.equal(project.roles[1].model, tiers.deep)
      assert.equal(project.roles[1].effort, 'high')
      assert.equal(project.maxAgentsPerRun, fast.trial.limits.workerStarts)
    }
  }
})

test('Codex requires the stronger lead on thread requests, responses and turns without changing worker routing', () => {
  const { trial, telemetry } = setup('codex', 'deep')
  const model = modelIds.codex.deep
  const params = { model }
  assert.throws(() => trial.codexThread({ model: modelIds.codex.everyday }), /adaptive-codex-lead-model/)
  assert.equal(trial.codexThread(params), undefined)
  assert.throws(() => trial.codexThreadStarted(undefined, params, { thread: { id: 'lead' } }), /adaptive-lead-model-unconfirmed/)
  assert.throws(() => trial.codexThreadStarted(undefined, params, { thread: { id: 'lead' }, model: modelIds.codex.fast }),
    /invalid-adaptive-thread-response/)
  assert.throws(() => trial.codexThreadStarted(undefined, params, { thread: { id: 'lead', model: modelIds.codex.fast }, model }),
    /adaptive-lead-model-unconfirmed/)
  assert.throws(() => trial.checkLeadConfirmation(), /adaptive-lead-model-unconfirmed/)
  trial.codexThreadStarted(undefined, params, { thread: { id: 'lead', model } })
  trial.codexTurn({ threadId: 'lead', effort: 'medium' }, 'turn/start')
  assert.throws(() => trial.codexTurn({ threadId: 'lead', effort: 'medium', model: modelIds.codex.fast }, 'turn/start'),
    /invalid-adaptive-model-or-effort/)
  assert.doesNotThrow(() => trial.checkLeadConfirmation())
  assert.equal(telemetry.leadObservedModel, model)
  assert.equal(telemetry.leadWire, 'provider-confirmed')

  const workerParams = { model: modelIds.codex.fast }
  trial.bindContext({ bridgedChild: { agentId: 'reviewer' }, roles: [{ ...workerParams, effort: 'low' }] })
  const worker = trial.codexThread(workerParams)
  trial.codexThreadStarted(worker, workerParams, { thread: { id: 'worker' } })
  trial.codexTurn({ threadId: 'worker', effort: 'low' }, 'turn/start')
  assert.equal(telemetry.workerStarts, 1)
  assert.equal(trial.codexCanUseTool({ threadId: 'worker' }), false)
})

test('Claude requires confirmation of the exact stronger lead from the SDK', () => {
  const { trial, telemetry } = setup('claude', 'everyday', undefined, id => id.replace(/-\d{8}$/, ''))
  const model = modelIds.claude.everyday
  const wrong = setup('claude', 'everyday').trial
  assert.throws(() => wrong.claude({}, { model: modelIds.claude.fast, effort: 'medium' }), /invalid-adaptive-model-or-effort/)
  trial.claude({}, { model, effort: 'medium' })
  assert.throws(() => trial.checkLeadConfirmation(), /adaptive-lead-model-unconfirmed/)
  assert.throws(() => trial.confirmLead(undefined), /adaptive-lead-model-unconfirmed/)
  assert.throws(() => trial.confirmLead(modelIds.claude.deep), /adaptive-lead-model-unconfirmed/)
  trial.confirmLead(`${model}-20260101`)
  assert.doesNotThrow(() => trial.checkLeadConfirmation())
  assert.equal(telemetry.leadObservedModel, model)
  assert.equal(telemetry.leadWire, 'provider-confirmed')
})

const run = (script, ...args) => spawnSync(process.execPath,
  [fileURLToPath(new URL(`../../${script}`, import.meta.url)), ...args],
  { encoding: 'utf8', env: { ...process.env, CI: 'true' } })

test('stronger live CLI profiles still require explicit consent, a valid budget and a non-CI session', () => {
  const args = ['--provider', 'codex', '--model', modelIds.codex.everyday, '--budget', '1.25',
    '--adaptive-trial', 'stable', '--lead-tier', 'everyday', '--lead-effort', 'high']
  function refusal(expected, ...flags) {
    const result = run('smoke-session-loops.mjs', ...flags)
    assert.equal(result.status, 2)
    assert.equal(JSON.parse(result.stdout).code, expected)
  }
  refusal('lead-tier-requires-adaptive-trial', '--lead-tier', 'deep')
  refusal('invalid-adaptive-lead-tier', '--adaptive-trial', 'stable', '--lead-tier', 'fast')
  refusal('consent-and-explicit-priced-budget-required', ...args)
  refusal('consent-and-explicit-priced-budget-required', '--yes', ...args.filter(arg => arg !== '--budget' && arg !== '1.25'))
  refusal('consent-and-explicit-priced-budget-required', '--yes', ...args.map(arg => arg === '1.25' ? '1.251' : arg))
  refusal('invalid-adaptive-lead-model', '--yes', ...args.map(arg => arg === 'everyday' ? 'deep' : arg))
  refusal('invalid-adaptive-lead-model', '--yes', ...args.map(arg => arg === 'codex' ? 'claude' : arg))
  refusal('live-smoke-refused-in-ci', '--yes', ...args)
})

const cohort = { round: 'fresh', effort: 'medium', transfer: true }

function calibrationRecord(filename, leadTier) {
  const [, , provider, kind, variant] = filename.split('-')
  const model = modelIds[provider][leadTier]
  return { provider, kind, variant, model, leadTier, leadEffort: 'medium', leadWire: 'provider-confirmed', leadObservedModel: model,
    holdout: false, transfer: true, contract: 2, result: 'adaptive-measured', userUpdates: 1, grades: [], workerStarts: 0,
    answerChecks: { health: 'verified', policy: 'verified', selected: 'verified', balances: 'verified' }, deliverableVerified: true }
}

test('offline grading isolates stronger profiles and rejects mislabeled or unconfirmed calibrations', () => {
  const fast = scoreTrials([cohort], name => {
    assert.match(name, /-medium-transfer\.json$/)
    return calibrationRecord(name, 'everyday')
  })
  assert.equal(fast.transfer.results.all.matched, 0)
  assert.ok(fast.pairs.every(pair => pair.base.status === 'invalid' && pair.new.status === 'invalid'))
  const everyday = scoreTrials([cohort], name => {
    assert.match(name, /-medium-transfer-everyday\.json$/)
    if (name.includes('-new-')) {
      if (name.includes('-change-')) return calibrationRecord(name, 'deep')
      return { ...calibrationRecord(name, 'everyday'), leadWire: 'unconfirmed' }
    }
    return calibrationRecord(name, 'everyday')
  }, 'everyday')
  assert.equal(everyday.leadTier, 'everyday')
  assert.equal(everyday.transfer.results.all.matched, 0)
  assert.equal(everyday.transfer.results.all.base.measured, 8)
  assert.ok(everyday.pairs.every(pair => pair.leadTier === 'everyday'))
  assert.ok(everyday.pairs.filter(pair => pair.variant === 'change').every(pair => pair.new.status === 'invalid'))
  assert.ok(everyday.pairs.filter(pair => pair.variant === 'stable').every(pair => pair.new.status === 'mismatch'))

  const deep = scoreTrials([cohort], name => calibrationRecord(name, 'deep'), 'deep')
  assert.equal(deep.transfer.results.all.matched, 8)
  assert.throws(() => scoreTrials([cohort], () => undefined, 'top'), /Invalid adaptive report lead tier/)
  const mislabeledFast = scoreTrials([cohort], name => ({ ...calibrationRecord(name, 'deep'), leadTier: undefined }))
  assert.equal(mislabeledFast.transfer.results.all.matched, 0)
})

test('offline CLI accepts one explicit stronger profile alongside the existing cohort syntax', () => {
  const dir = fileURLToPath(new URL('./lead-profile.test.mjs/not-a-directory', import.meta.url))
  const report = run('bench-adaptive-report.mjs', dir, '--lead-tier', 'deep', 'fresh:medium:transfer')
  assert.equal(report.status, 1)
  assert.equal(JSON.parse(report.stdout).leadTier, 'deep')
  assert.equal(run('bench-adaptive-report.mjs', dir, '--lead-tier', 'fast', 'fresh:medium:transfer').status, 2)
  assert.equal(run('bench-adaptive-report.mjs', dir, '--lead-tier', 'deep', '--lead-tier', 'everyday', 'fresh:medium:transfer').status, 2)
})
