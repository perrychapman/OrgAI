import assert from 'node:assert/strict'
import { fixtures } from './fixtures.mjs'
import { liveCases } from './live-cases.mjs'
import { makeRuntime } from './runtime.mjs'

const staff = (tier, effort) => ({ role: 'specialist', tier, effort })
const status = (id, value) => ({ id, status: value })
const prepareTicks = 3

/** Both paths must deliver byte-for-byte identical evidence to the same
 * worker. Measure the call, its acknowledgement and that worker packet. */
export async function inputReferenceTrial(kind, dir) {
  const example = liveCases(kind).find(c => c.level === 'complex')
  const fixture = { ...fixtures[kind], goal: ['Check the attached records.', example.handoff, 'EXCLUDED_CASE'].join('\n') }
  const samples = []
  for (const input of [{ handoff: example.handoff }, { inputLines: [2] }]) {
    const rt = makeRuntime(kind, fixture, dir, 1)
    try {
      await rt.plan()
      const first = rt.messages.length
      const reply = await rt.call('specialist', { action: 'prepare', name: example.name, role: 'specialist',
        objective: example.objective, method: example.method, check: example.check, complexity: 'complex', ...input })
      assert.match(reply, /automatic start/)
      assert.equal(rt.launches.length, 1)
      assert.ok(rt.launches[0].brief.includes(JSON.stringify(example.handoff)))
      assert.ok(!rt.launches[0].brief.includes('EXCLUDED_CASE'))
      samples.push({ brief: rt.launches[0].brief, messages: rt.messages.slice(first) })
    } finally { rt.dispose() }
  }
  assert.equal(samples[0].brief, samples[1].brief)
  return samples.map(s => s.messages)
}

export async function runScenario({ kind, impact, mode, transfer = 'reuse', capacity = 2, compaction = false }, dir) {
  const fixture = fixtures[kind]
  const rt = makeRuntime(kind, fixture, dir, capacity)
  const specialist = args => rt.call('specialist', args)
  const probe = (name, args) => rt.call(name, args, { probe: true })
  const update = (...steps) => rt.call('update_plan', { steps })
  const current = (i = 0) => rt.snapshot().specialists[i]
  const draft = {
    action: 'prepare', name: 'Release specialist', role: 'specialist', objective: `${fixture.objective}, alpha wave`,
    when: 'The two source reports confirm at least one affected team.', check: fixture.check,
    method: fixture.initial, after: ['p1', 'p2'], tier: 'everyday', effort: 'medium'
  }
  const artifact = fixture.fixture('alpha', impact)
  const assigned = new Set(artifact.assigned.map(row => typeof row === 'string' ? row : row[0]))
  const detected = new Set(artifact.source.filter(row => row.status === 'open' && assigned.has(row.team)).map(row => row.team)).size
  assert.equal(detected, impact, 'the reports identify the known fixture impact')
  const handoff = fixture.impactEvidence(detected)
  const receipts = []
  let now = 0
  let prepReady = null
  let firstLaunch = null
  let transferPayload = null
  let compactBytes = 0
  const lookahead = mode !== 'reactive'
  const tick = next => { now = next; rt.setClock(next) }

  try {
    await rt.plan()
    await rt.startPrimary(1)
    if (capacity === 2) await rt.startPrimary(2)
    tick(1)
    rt.emit('signal', fixture.signal)
    if (lookahead) {
      if (mode === 'lookahead') {
        await rt.driver.evaluate()
        assert.equal(rt.nudges.length, 1, 'continuation sends a lookahead wake-up')
        assert.equal(rt.nudges[0].live, capacity, 'lookahead used the active primary reports')
        await rt.driver.evaluate()
        assert.equal(rt.nudges.length, 1, 'duplicate continuation evaluation sends no duplicate opportunity')
      }
      prepReady = now + prepareTicks
      tick(prepReady)
      assert.match(await specialist(draft), /preparing/)
      assert.deepEqual(current().waitingOn, ['p1', 'p2'])
      assert.equal(rt.record.plan.steps.length, 2, 'draft does not create an unauthorized plan step')
      assert.equal(rt.launches.length, 0, 'preparation consumes no worker slots')
    }

    tick(4)
    rt.finish('report-1', `${fixture.sources[0]} confirmed. Relevant records are ready for reconciliation.`)
    await update(status('p1', 'done'))
    if (capacity === 1) await rt.startPrimary(2)
    tick(5)
    // A plan update can arrive before the report has submitted its actual results.
    await update(status('p2', 'done'))
    assert.equal(rt.record.plan.steps[1].status, 'done')
    if (lookahead) {
      assert.deepEqual(current().waitingOn, ['p2'], 'a completed plan tick does not supersede the report handback')
      assert.match(await probe('specialist', { action: 'release', id: rt.version(current()), evidence: 'Still awaiting the second report.' }), /^REFUSED:/)
    }
    assert.equal(rt.launches.length, 0)
    const primaryHandoff = capacity === 2 ? 8 : 12
    tick(primaryHandoff)
    rt.finish('report-2', handoff)
    await rt.flush()

    if (lookahead) {
      const before = rt.nudges.length
      await rt.driver.evaluate()
      const after = rt.nudges.length
      await rt.driver.evaluate()
      assert.ok(after <= before + 1)
      assert.equal(rt.nudges.length, after, 're-evaluation cannot duplicate the handback wake-up')
      assert.equal(current().phase, 'ready')
    } else if (impact > 0) {
      prepReady = now + prepareTicks
      tick(prepReady)
      await specialist(draft)
      assert.equal(current().phase, 'ready')
    }
    assert.equal(rt.launches.length, 0, 'a ready conditional draft still needs a release decision')

    if (impact === 0) {
      if (lookahead) {
        assert.match(await specialist({ action: 'retire', id: rt.version(current()), evidence: handoff }), /^Retired/)
        assert.equal(current().attempts, 0, 'the obsolete draft must never launch')
        rt.loop.changed()
        await rt.flush()
      }
      const noImpactOutput = fixture.produce(`Method: ${fixture.revised}`, artifact)
      const check = fixture.verify(dir, noImpactOutput, artifact)
      assert.equal(check.ok, true, check.evidence)
      receipts.push({ wave: artifact.wave, ...check })
    } else {
      const pick = impact === 2 ? staff('deep', 'high') : staff('everyday', 'medium')
      const next = { action: 'prepare', name: 'Follow-up specialist', role: 'specialist', objective: `${fixture.objective}, beta wave`, check: fixture.check, step: 'p4' }
      const deferred = transfer === 'deferred-reuse'
      let preparePayload
      await rt.call('update_plan', { add: [
        { title: 'Release the first deliverable', staff: pick, after: ['p1', 'p2'] },
        { title: 'Apply verified method to the next wave', staff: staff('fast', 'low'), after: ['p3'] }
      ] })
      assert.deepEqual(rt.ready(), ['p3'], 'only the first deliverable can go now')
      assert.deepEqual(rt.waiting('p4'), ['p3'])
      rt.setCards(1)
      assert.match(await specialist({ action: 'release', id: rt.version(current()), step: 'p3', ...pick,
        evidence: handoff, handoff: 'Use the confirmed alpha report and the current owner list.' }), /automatic start/)
      assert.equal(rt.launches.length, 0, 'an open interaction blocks a released assignment')
      rt.setCards(0)
      rt.loop.changed()
      rt.loop.changed()
      await rt.flush()
      assert.equal(rt.launches.length, 1, 'event burst dispatches the released assignment only once')
      const first = rt.launches[0]
      firstLaunch = first.tick
      assert.equal(first.step, 'p3')
      assert.equal(first.tier, pick.tier)
      assert.equal(first.effort, pick.effort)
      assert.equal(first.model, impact === 2 ? 'fixture/expert' : 'fixture/general')
      assert.match(first.brief, /confirmed alpha report/)
      if (deferred) {
        const offset = rt.messages.length
        assert.match(await specialist({ ...next, reuse: current().id }), /preparing/)
        preparePayload = rt.messages.slice(offset)
        assert.deepEqual(current(1).waitingOn, ['p3'])
        assert.equal(rt.launches.length, 1, 'preparing a follow-up does not launch an unaccepted method')
      }
      if (compaction) {
        const context = rt.compact()
        assert.ok(context.includes(rt.version(current())))
        assert.ok(!context.includes(fixture.initial), 'post-compaction status contains identity, without replaying methods')
        compactBytes += Buffer.byteLength(context)
      }

      tick(now + 2)
      const failed = fixture.verify(dir, fixture.produce(first.brief, artifact), artifact)
      assert.equal(failed.ok, false, 'the flawed first method must fail the independent evaluator')
      rt.finish(first.agentId, 'First version of the artifact is available for independent verification.')
      assert.equal(current().phase, 'checking')
      assert.match(await probe('complete_plan', { summary: 'First version is ready.' }), /^REFUSED:/)
      assert.match(await probe('specialist', { action: 'retry', id: rt.version(current()), method: fixture.initial, evidence: failed.evidence }), /^REFUSED:/)
      assert.match(await specialist({ action: 'retry', id: rt.version(current()), method: fixture.revised, evidence: failed.evidence }), /automatic start/)
      assert.equal(rt.launches.length, 2)
      if (deferred) assert.equal(current(1).phase, 'preparing', 'source retry keeps the successor pending')
      const retry = rt.launches[1]
      assert.ok(retry.brief.includes(failed.evidence), 'worker receives precise earlier failures on retry')
      const retryId = rt.version(current())
      const correction = { action: 'guide', id: retryId, handoff: 'Confirm the current owner list before returning the revised artifact.' }
      assert.match(await specialist(correction), /^Sent/)
      assert.match(await probe('specialist', correction), /^REFUSED:/)
      assert.equal(rt.guides.length, 1)
      assert.equal(rt.guides[0].id, retry.agentId)
      assert.match(rt.guides[0].text, /current owner list/)
      tick(now + 3)
      const verified = fixture.verify(dir, fixture.produce(retry.brief, artifact), artifact)
      assert.equal(verified.ok, true, verified.evidence)
      rt.finish(retry.agentId, 'Revised artifact is available; the prior check failures were addressed.')
      if (deferred) {
        await update(status('p3', 'done'))
        assert.equal(rt.launches.length, 2, 'the plan cannot release an independently checked method before acceptance')
      }
      assert.match(await specialist({ action: 'accept', id: retryId, evidence: verified.evidence }), /^Lead accepted/)
      receipts.push({ wave: artifact.wave, initialFailures: failed.failures, ...verified })
      if (!deferred) await update(status('p3', 'done'))
      let recoveredId
      if (compaction) {
        const context = rt.compact()
        assert.match(context, /accepted/)
        assert.ok(!context.includes(fixture.revised), 'accepted method text stays in the session controller')
        compactBytes += Buffer.byteLength(context)
        recoveredId = context.match(/\b(s\d+)\.\d+\b/)?.[1]
        assert.ok(recoveredId, 'a lead can recover the source ID from the compaction notice')
      }

      if (!deferred) {
        if (transfer === 'reuse') next.reuse = recoveredId ?? current().id
        if (transfer.startsWith('repeat')) next.method = fixture.revised
        if (transfer === 'repeat-history') next.handoff = `${fixture.history}\n${fixture.signal}\n${handoff}\n${failed.evidence}\nPrevious batch: ${JSON.stringify(artifact.source)}`
        const offset = rt.messages.length
        assert.match(await specialist(next), /automatic start/)
        preparePayload = rt.messages.slice(offset).filter(message => message.type !== 'worker')
      }
      assert.equal(rt.launches.length, 3)
      const peer = rt.launches[2]
      const workerMessage = rt.messages.find(message => message.type === 'worker' && message.body === peer.brief)
      assert.ok(workerMessage)
      transferPayload = [...preparePayload, workerMessage]
      assert.equal(peer.step, 'p4')
      assert.equal(peer.model, 'fixture/lookup')
      assert.ok(peer.brief.includes(fixture.revised), 'the next worker uses the revised method')
      assert.equal(current(1).reusedFrom, current().id)
      assert.equal(rt.snapshot().reuses, 1)
      if (transfer !== 'repeat-history') {
        assert.ok(!peer.brief.includes(failed.evidence) && !peer.brief.includes(handoff), 'source results and failed-check evidence did not leak into the next worker')
      }
      tick(now + 2)
      const peerArtifact = fixture.fixture('beta', 3 - impact)
      const peerCheck = fixture.verify(dir, fixture.produce(peer.brief, peerArtifact), peerArtifact)
      assert.equal(peerCheck.ok, true, peerCheck.evidence)
      rt.finish(peer.agentId, 'The second-wave artifact is available for independent verification.')
      assert.match(await specialist({ action: 'accept', id: rt.version(current(1)), evidence: peerCheck.evidence }), /^Lead accepted/)
      await update(status('p4', 'done'))
      receipts.push({ wave: peerArtifact.wave, ...peerCheck })
    }
    const verdicts = receipts.map(({ wave, evidence }) => `${wave}: ${evidence}`).join('; ')
    assert.match(await rt.call('complete_plan', { summary: verdicts }), /^Plan marked complete/)
    assert.equal(rt.record.plan.status, 'done')
    assert.equal(rt.liveReports(), 0)
    return {
      kind, impact, mode, transfer, capacity, compaction, compactBytes, receipts,
      primaryHandoff, preparationTicks: prepReady === null ? 0 : prepareTicks,
      discardedPreparationTicks: lookahead && impact === 0 ? prepareTicks : 0,
      firstLaunch, completionTick: now, peakReports: rt.peak(),
      nudges: rt.nudges.map(({ summary, tick, live }) => ({ summary, tick, live })),
      launches: rt.launches.map(({ brief: _brief, ...details }) => details),
      reuseCount: rt.snapshot()?.reuses ?? 0, messages: rt.messages, transferPayload
    }
  } finally {
    rt.dispose()
  }
}

export async function runInvalidation(kind, dir) {
  const fixture = fixtures[kind]
  const rt = makeRuntime(kind, fixture, dir, 2)
  const call = args => rt.call('specialist', args)
  const draft = { action: 'prepare', name: 'Provisional extension', role: 'specialist', objective: 'Check the previously described source',
    check: fixture.check, method: fixture.revised, tier: 'fast', effort: 'low', after: ['p2'] }
  try {
    await rt.plan()
    await rt.startPrimary(1)
    await rt.startPrimary(2)
    await call(draft)
    await call({ ...draft, name: 'Another proposal', objective: 'Check whether additional review is needed', after: ['p1'] })
    const [source, steered] = rt.snapshot().specialists.map(rt.version)
    await rt.call('update_plan', { steps: [{ id: 'p2', paths: ['updated-source.json'] }] })
    assert.equal(rt.snapshot().specialists[0].phase, 'blocked', 'changed prerequisite identity invalidates the draft')
    rt.loop.steer()
    assert.equal(rt.snapshot().specialists[1].phase, 'blocked', 'user steering invalidates pending work')
    for (const id of [source, steered]) {
      assert.match(await call({ action: 'retire', id, evidence: 'The old objective and its inputs were superseded.' }), /^Retired/)
    }
    rt.finish('report-1', 'Report completed after the user changed the scope.')
    rt.finish('report-2', 'Replacement source results were available after the old drafts retired.')
    await rt.call('update_plan', { steps: [status('p1', 'done'), status('p2', 'done')] })
    assert.equal(rt.launches.length, 0, 'late handbacks cannot start an invalidated or retired draft')
    assert.ok(rt.snapshot().specialists.every(item => item.phase === 'retired' && item.attempts === 0))
    return { kind, planRevisionInvalidated: true, userSteeringInvalidated: true, retiredWithoutLaunch: rt.snapshot().specialists.length }
  } finally {
    rt.dispose()
  }
}

/** Costs are controlled inputs. The tested decision is whether to use and
 * then withdraw the cheaper configuration, never a forecast of real spend. */
export async function runAdaptiveStaffing(kind, dir) {
  const fixture = fixtures[kind]
  const rt = makeRuntime(kind, fixture, dir, 2)
  try {
    await rt.plan()
    // The reference must be the configuration an unpinned task would use.
    // A manually pinned deep example cannot price an everyday baseline.
    const base = { action: 'prepare', role: 'specialist', check: fixture.check, complexity: 'standard' }
    const batches = [
      { name: 'Reference case', method: fixture.revised },
      { name: 'Lower-cost comparison', tier: 'fast', effort: 'low', reuse: 's1' },
      { name: 'First unstaffed case', reuse: 's1' },
      { name: 'Changed input', reuse: 's1' },
      { name: 'After recovery', reuse: 's1' }
    ]
    const observed = []
    const specialist = args => rt.call('specialist', args)
    const supply = async (index, incorrect = false) => {
      const worker = rt.launches.at(-1)
      const item = rt.snapshot().specialists[index]
      const artifact = fixture.fixture(index % 2 ? 'beta' : 'alpha', index % 2 + 1)
      const content = fixture.produce(worker.brief, artifact)
      const check = fixture.verify(dir, incorrect ? fixture.produce('Method: ' + fixture.initial, artifact) : content, artifact)
      assert.equal(check.ok, !incorrect, 'the artifact evaluator must observe the injected regression')
      observed.push({ model: worker.model, effort: worker.effort, accepted: check.ok, staffedFrom: item.staffedFrom })
      rt.finish(worker.agentId, 'Review the produced artifact.', worker.tier === 'fast' ? 0.01 : 0.03)
      await rt.flush()
      if (incorrect) {
        assert.match(await specialist({ action: 'retry', id: rt.version(item), handoff: 'Use the corrected source records.', evidence: check.evidence }), /automatic start/)
      } else {
        assert.match(await specialist({ action: 'accept', id: rt.version(item), evidence: check.evidence }), /^Lead accepted/)
      }
    }
    for (const [index, input] of batches.entries()) {
      assert.match(await specialist({ ...base, ...input, objective: `${fixture.objective} for ${input.name}` }), /automatic start/)
      if (index === 3) await supply(index, true)
      await supply(index)
    }
    assert.deepEqual(observed.map(s => s.model), ['fixture/general', 'fixture/lookup', 'fixture/lookup', 'fixture/lookup', 'fixture/general', 'fixture/general'])
    assert.deepEqual(observed.map(s => s.effort), ['medium', 'low', 'low', 'low', 'medium', 'medium'])
    assert.deepEqual(observed.map(s => s.staffedFrom), [undefined,undefined,'s2','s2',undefined,undefined])
    assert.deepEqual(observed.map(s => s.accepted), [true,true,true,false,true,true])
    await rt.call('update_plan', { steps: [status('p1', 'done'), status('p2', 'done')] })
    assert.match(await rt.call('complete_plan', { summary: 'Five checked outputs with one corrected regression.' }), /^Plan marked complete/)
    return { kind, simulatedCosts: true, observed }
  } finally { rt.dispose() }
}

export async function runDispatchContention(kind, dir) {
  const fixture = fixtures[kind]
  const rt = makeRuntime(kind, fixture, dir, 2)
  try {
    await rt.plan()
    await rt.startPrimary(1)
    await rt.startPrimary(2)
    for (const wave of ['alpha', 'beta']) {
      await rt.call('specialist', { action: 'prepare', name: `Queued ${wave} check`, role: 'specialist', objective: `${fixture.objective}, contention test for ${wave}`,
        method: fixture.revised, check: fixture.check, tier: 'fast', effort: 'low' })
    }
    assert.equal(rt.launches.length, 0, 'ready specialists cannot exceed two live reports')
    assert.ok(rt.snapshot().specialists.every(item => item.phase === 'ready'))
    rt.finish('report-1', 'First source report returned and freed a slot.')
    await rt.flush()
    assert.equal(rt.launches.length, 1, 'a freed slot starts one specialist from the queue')
    assert.equal(rt.liveReports(), 2)
    const beforeBurst = rt.publications()
    const unchangedEvents = 50
    for (let i = 0; i < unchangedEvents; i++) rt.loop.changed(rt.launches[0].agentId)
    await rt.flush()
    assert.equal(rt.publications(), beforeBurst, 'unchanged worker state does not republish a snapshot')
    assert.equal(rt.launches.length, 1, 'unchanged worker state does not consume another slot')
    const checks = []
    for (const [i, wave] of ['alpha', 'beta'].entries()) {
      const work = rt.launches[i]
      assert.ok(work, 'completion wakes the next queued assignment')
      const artifact = fixture.fixture(wave, i + 1)
      const check = fixture.verify(dir, fixture.produce(work.brief, artifact), artifact)
      assert.ok(check.ok, check.evidence)
      rt.finish(work.agentId, `${wave} artifact is ready for verification.`)
      await rt.flush()
      assert.match(await rt.call('specialist', { action: 'accept', id: rt.version(rt.snapshot().specialists[i]), evidence: check.evidence }), /^Lead accepted/)
      checks.push(check.evidence)
    }
    rt.finish('report-2', 'Second source report completed after the queued independent checks.')
    await rt.call('update_plan', { steps: [status('p1', 'done'), status('p2', 'done')] })
    assert.match(await rt.call('complete_plan', { summary: checks.join('; ') }), /^Plan marked complete/)
    assert.equal(rt.launches.length, 2)
    assert.equal(rt.peak(), 2)
    return { kind, capacity: 2, firstStartOnWorkerCompletion: true, secondStartOnWorkerCompletion: true,
      unchangedEvents, burstPublications: 0, checks }
  } finally {
    rt.dispose()
  }
}
