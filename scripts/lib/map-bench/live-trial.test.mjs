import { deepEqual, equal, match, ok, throws } from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { tierTrial } from '../loop-bench/tier-trial.mjs'
import { budgets } from './benchmark.mjs'
import { mapFixture } from './cases.mjs'
import { createLiveMapTrial, mapProjectId, readClaudeResultUsage, scoreMapAnswer, validateMapOptions } from './live-trial.mjs'

function checked(condition, message) {
  if (!condition) throw new Error(message)
}

test('only an explicit recovery probe may use the fourth worker slot',()=>{
  const input={provider:'codex',model:'gpt-6-luna',kind:'code',trial:'goal'}
  throws(()=>tierTrial({...input,trial:'auto',goalRetry:true},{},checked),/requires-goal/)
  const prompts=[]
  for (const goalRetry of [false,true]) {
    const telemetry={}
    const trial=tierTrial({...input,goalRetry},telemetry,checked)
    prompts.push(trial.prompt)
    const cap=goalRetry?4:3
    equal(telemetry.workerTurnLimit,cap)
    const start=i=>{
      trial.codexThread({model:input.model},{thread:{id:'t'+i},model:input.model})
      trial.codexTurn({threadId:'t'+i,effort:'low'})
    }
    start(0)
    for(let i=1;i<=cap;i++) start(i)
    throws(()=>start(cap+1),/too-many-worker-turns/)
    equal(telemetry.wires.length,cap)
  }
  equal(prompts[0],prompts[1])
})

function trialFor(arm, kind = 'code', revision = 1) {
  const telemetry = {}
  const failures = []
  const trial = createLiveMapTrial({ kind, map: { arm, revision } }, telemetry, checked, code => failures.push(code))
  return { trial, telemetry, failures }
}

function fixtureAnswers(kind, revision) {
  return Object.fromEntries(mapFixture(kind, revision).cases.map((c, i) => [i + 1, c.answer]))
}

test('the explicit answer probe changes one question per project, preserving gold, prompts across arms and strict grades',()=>{
  for(const kind of ['code','engagement']) for(const revision of [1,2]) {
    const original=trialFor('mapped',kind,revision).trial
    const probe = arm=>createLiveMapTrial({kind,map:{arm,revision,explicit:true}}, {}, checked, ()=>{throw new Error('unexpected')})
    const first=probe('mapped'), second=probe('lexical')
    equal(first.prompt,second.prompt)
    const rows=original.prompt.split('\n')
    equal(first.prompt.split('\n').filter((t,i)=>t!==rows[i]).length,1)
    const values=fixtureAnswers(kind,revision)
    equal(first.grade([],JSON.stringify(values)).correct,8)
    values[kind==='code'?7:8]='Truly incorrect'
    equal(first.grade([],JSON.stringify(values)).correct,7)
    deepEqual(first.grade([],JSON.stringify(values)).grades,original.grade([],JSON.stringify(values)).grades)
  }
})

test('scores all questions and keeps response formatting separate from correctness', () => {
  const { cases } = mapFixture('code', 2)
  const answers = { ...fixtureAnswers('code', 2), 1: ' 05.0 ', 2: ' RCPT ', 6: ' `./src\\delivery\\route.mjs` ', 7: '', 8: 'wrong' }
  const score = scoreMapAnswer(JSON.stringify(answers), cases)
  equal(score.formatValid, true)
  equal(score.total, 8)
  equal(score.correct, 6)
  deepEqual(score.byLevel.critical, { correct: 0, total: 2 })
  deepEqual(score.byLevel.complex, { correct: 2, total: 2 })
  const fenced = scoreMapAnswer('```json\n' + JSON.stringify({ ...answers, 1: 5 }) + '\n```', cases)
  equal(fenced.correct, 0)
  equal(fenced.formatValid, false)
  equal(fenced.format.json, 'fenced')
  equal(fenced.format.parsedNumberedObjects, 1)
  equal(fenced.format.hasFence, true)
  equal(fenced.format.nonStringValues, 1)
  equal(fenced.format.emptyStrings, 1)
  equal(scoreMapAnswer(JSON.stringify({ 1: '5' }), cases).correct, 1)
  const partial = scoreMapAnswer(JSON.stringify({ 1: '5', unrelated: 'hidden' }), cases)
  equal(partial.format.missingKeys, 7)
  equal(partial.format.extraKeys, 1)
  equal(partial.format.numberedKeyHints, 1)
  for (const invalid of ['not JSON', 'null', '[]', '42']) {
    const invalidScore = scoreMapAnswer(invalid, cases)
    equal(invalidScore.total, 8)
    equal(invalidScore.correct, 0)
    equal(invalidScore.formatValid, false)
  }
})

test('normalizes engagement dates and unordered records while preserving attribution order', () => {
  const { cases } = mapFixture('engagement', 2)
  const answers = {
    ...fixtureAnswers('engagement', 2),
    2: '  IRIS    CHEN ', 4: ' 2025-5-9 ', 6: 'the regional manager',
    7: 'the manager approvals and the intake register', 8: 'Priya Shah, Owen Bell'
  }
  const score = scoreMapAnswer(JSON.stringify(answers), cases)
  equal(score.correct, 7)
  equal(score.grades[6].matched, true)
  equal(score.grades[7].matched, false)
  equal(scoreMapAnswer(JSON.stringify(fixtureAnswers('engagement', 1)), cases).correct, 5)
})

test('the two arms share prompts with eight questions and use only final root text for grading', () => {
  const { trial } = trialFor('lexical', 'engagement', 2)
  const { trial: mapped } = trialFor('mapped', 'engagement', 2)
  equal(trial.prompt, mapped.prompt)
  equal(trial.prompt.split('\n').filter(line => /^\d+\. /.test(line)).length, 8)
  ok(!trial.prompt.includes('2025-05-09'))
  ok(!trial.prompt.includes('Iris Chen'))
  const root = block => ({ agentId: 'root', block })
  const score = mapped.grade([
    root({ kind: 'user', text: mapped.prompt }), root({ kind: 'text', text: 'Retrieving source lines first' }),
    root({ kind: 'tool_use' }), root({ kind: 'tool_result' }),
    { ...root({ kind: 'text', text: 'A harness update' }), source: 'harness' },
    root({ kind: 'text', text: JSON.stringify(fixtureAnswers('engagement', 2)) }),
    { agentId: 'report', block: { kind: 'text', text: 'Unused report text' } }
  ], 'I finished the review.')
  equal(score.correct, 0)
  equal(score.answerSource, 'root-result')
  equal(score.finalTranscript.correct, 8)
  equal(score.finalTranscript.textChunks, 1)
  equal(score.semantic.correct, 8)
  equal(score.semantic.source, 'transcript')
  equal(mapped.grade([], JSON.stringify(fixtureAnswers('engagement', 2))).answerSource, 'root-result')
})

test('a single embedded numbered object receives a separate semantic grade and exposes only shape', () => {
  const { trial } = trialFor('mapped', 'code', 2)
  const answers = { ...fixtureAnswers('code', 2), 3: 'private detail with { braces }, [brackets] and an escaped "quote"' }
  const text = 'The plan is complete.\n```json\n' + JSON.stringify(answers) + '\n```\nReview complete.'
  const score = trial.grade([], text)
  equal(score.correct, 0)
  equal(score.formatValid, false)
  equal(score.format.chars, text.length)
  equal(score.format.hasFence, true)
  equal(score.format.hasObjectMarkers, true)
  equal(score.format.numberedKeyHints, 8)
  equal(score.format.parsedNumberedObjects, 1)
  equal(score.semantic.status, 'scored')
  equal(score.semantic.correct, 7)
  equal(score.semantic.source, 'root-result')
  equal(score.finalTranscript.matchedPrompt, false)
  ok(!JSON.stringify(score).includes('private detail'))
  ok(!JSON.stringify(score).includes('Review complete'))
})

test('semantic recovery rejects competing objects, nested objects, duplicate keys and oversized replies', () => {
  const { trial } = trialFor('mapped', 'code', 2)
  const expected = JSON.stringify(fixtureAnswers('code', 2))
  const ambiguous = trial.grade([], 'Candidate: {"1":"0"}. Final: ' + expected)
  equal(ambiguous.semantic.status, 'ambiguous')
  equal(ambiguous.format.parsedNumberedObjects, 2)
  for (const nested of [`[${expected}]`, `{"wrapper":${expected}}`]) {
    equal(trial.grade([], nested).semantic.status, 'no-numbered-object')
  }
  const duplicates = trial.grade([], '{"\\u0031":"wrong",' + expected.slice(1))
  equal(duplicates.correct, 0)
  equal(duplicates.format.duplicateKeys, 1)
  equal(duplicates.semantic.status, 'duplicate-keys')
  equal(trial.grade([], 'x'.repeat(8192) + expected).semantic.status, 'oversize')
})

test('transcript fallback joins only chunks after the current questions and last tool exchange', () => {
  const { trial } = trialFor('mapped', 'code', 2)
  const root = (kind, text) => ({ agentId: 'root', block: { kind, text } })
  const current = JSON.stringify(fixtureAnswers('code', 2))
  const stale = JSON.stringify(fixtureAnswers('code', 1))
  const split = current.indexOf('closed') + 3
  const entries = [
    root('user', 'Questions from an earlier turn'), root('text', stale),
    root('user', trial.prompt), root('text', stale), root('tool_use'), root('tool_result'),
    root('text', current.slice(0, split)), root('text', current.slice(split))
  ]
  const score = trial.grade(entries, 'The task is complete.')
  equal(score.finalTranscript.correct, 8)
  equal(score.finalTranscript.textChunks, 2)
  equal(score.finalTranscript.matchedPrompt, true)
  equal(score.semantic.status, 'scored')
  equal(score.semantic.correct, 8)
  const laterTurn = trial.grade([...entries, root('user', 'New questions'), root('text', stale)], 'The task is complete.')
  equal(laterTurn.finalTranscript.matchedPrompt, false)
  equal(laterTurn.semantic.status, 'no-numbered-object')
})

test('Claude smoke reads aggregate result usage instead of incomplete main-loop snapshots', () => {
  const allowed = model => model.startsWith('claude-haiku-5-5')
  const mix = { inputTokens: 10, outputTokens: 390, cacheReadInputTokens: 720, cacheCreationInputTokens: 530 }
  const result = { type: 'result', num_turns: 3, usage: { output_tokens: 14 }, modelUsage: { 'claude-haiku-5-5': mix } }
  deepEqual(readClaudeResultUsage(result, allowed), { sdkTurns: 3, tokens: { input: 10, output: 390, cacheRead: 720, cacheWrite: 530 } })
  deepEqual(readClaudeResultUsage({ ...result, modelUsage: { 'claude-sonnet-5-5': mix } }, allowed), { unexpectedModel: true })
  equal(readClaudeResultUsage({ ...result, modelUsage: {} }, allowed), undefined)
  equal(readClaudeResultUsage({ ...result, modelUsage: { 'claude-haiku-5-5': { ...mix, outputTokens: -1 } } }, allowed), undefined)
})

test('mapped lookups use production with fixed level budgets and serialize parallel requests', async () => {
  const { trial, failures, telemetry } = trialFor('mapped', 'engagement', 2)
  const requests = []
  let pending = 0
  const ctx = {
    engagementDocument: () => 'charter supplied to the production port',
    projectMap: { async lookup(request) {
      equal(++pending, 1)
      requests.push(request)
      await sleep(1)
      pending--
      return '{"results":[{"file":"engagement.md","lines":["1: fixture line"]}]}'
    } }
  }
  trial.bind(ctx)
  equal(ctx.engagementDocument(), undefined)
  equal(trial.engagementNotes.list('another-project').length, 0)
  const notes = trial.engagementNotes.list(mapProjectId)
  ok(notes.every(note => note.id.startsWith('note_') && !('text' in note)))
  match(trial.engagementNotes.read(mapProjectId, 'note_decisions').text, /Beacon/)
  equal(trial.engagementNotes.read(mapProjectId, 'note_pilot-history'), null)
  const cases = mapFixture('engagement', 2).cases
  await Promise.all(trial.dryWork().map(({ args }) => ctx.projectMap.lookup({ ...args, budget: 480 })))
  deepEqual(requests.map(request => request.query), cases.map(c => c.question))
  deepEqual(requests.map(request => request.budget), cases.map(c => budgets[c.level]))
  equal(telemetry.mapCalls, 8)
  trial.validateDry()
  equal(JSON.stringify(telemetry).includes('fixture line'), false)
  await ctx.projectMap.lookup({ query: '8: more research' })
  deepEqual(failures, ['map-call-limit'])
  equal(requests.length, 8)
})

test('lexical lookups return only fixture lines, honor exact source IDs and reject repeat questions', async () => {
  const { trial, failures, telemetry } = trialFor('lexical')
  const ctx = { projectMap: { lookup: () => { throw new Error('production must stay unused') } } }
  trial.bind(ctx)
  const response = await ctx.projectMap.lookup({ query: '1: REVIEW_LIMIT', file: 'src/config.mjs' })
  ok(response.length <= budgets.simple)
  const { results } = JSON.parse(response)
  equal(results.length, 1)
  equal(results[0].file, 'src/config.mjs')
  ok(results[0].lines.some(line => /export const REVIEW_LIMIT/.test(line)))
  for (const input of [
    { query: '1: a second attempt' }, { query: '2: read other files', file: '../outside' }, { query: '3: rebuild', fresh: true }
  ]) match(JSON.parse(await ctx.projectMap.lookup(input)).error, /one numbered lookup/)
  equal(telemetry.navigation.filter(call => call.status === 'refused').length, 3)
  deepEqual(failures, [])
})

test('map CLI options reject conflicting modes, unrecognized revisions and live arguments on the dry path', () => {
  const parse = pairs => validateMapOptions(new Map(pairs), checked)
  deepEqual(parse([['--map-dry-run', 'mapped'], ['--revision', '2']]), { arm: 'mapped', revision: 2, dry: true })
  deepEqual(parse([['--map-trial', 'lexical']]), { arm: 'lexical', revision: 1, dry: false })
  throws(() => parse([['--map-trial', 'both']]), /invalid-map-arm/)
  throws(() => parse([['--map-trial', 'lexical'], ['--revision', '3']]), /invalid-map-revision/)
  throws(() => parse([['--map-trial', 'mapped'], ['--lead-effort', 'high']]), /choose-one-live-test/)
  throws(() => parse([['--map-dry-run', 'mapped'], ['--provider', 'codex']]), /invalid-map-dry-run-arguments/)
})
