import { anchor, alternateModel, minute, models, replay } from './replay-runtime.mjs'

const contexts = {
  code: {
    goal: 'Verify the queue router before the release.', inflight: 'Find the queue route constant',
    first: 'Find the retry log field', second: 'Find the incorrect route flag',
    pre: 'Find the contract fixtures', dependent: 'Verify aliases against fixtures', secondDependent: 'Check the compatibility contract',
    narrow: 'Trace queue state transitions in arrival order', escalate: 'Find the configured lane threshold',
    critical: 'Review the production migration', ordinary: 'Find the documentation version'
  },
  engagement: {
    goal: 'Verify the evidence for the delivery decision.', inflight: 'Find the delivery owner',
    first: 'Find the summary template', second: 'Find the source for the allocation change',
    pre: 'Find the current stock count', dependent: 'Verify the allocation against the count', secondDependent: 'Check the delivery envelope',
    narrow: 'Reconcile transactions by latest revision before the cutoff', escalate: 'Find the listed delivery allowance',
    critical: 'Review the contractual liability', ordinary: 'Find the charter version'
  }
}

const pending = (id, title, fields) => ({ id, title, status: 'pending', ...fields })
const started = h => h.launches.map(row => row.step)
const staffing = (h, id, tier, effort, model = models[tier]) => {
  const actual = h.launches.find(row => row.step === id)
  h.check(`staffing.${id}`, actual && [actual.tier, actual.effort, actual.model], [tier, effort, model])
}

async function occupy(h, ...ids) {
  await h.prepare('inflight', { complexity: 'simple' })
  for (const id of ids) await h.prepare(id)
  h.check('safety.queue-filled-during-active-report', started(h), ['inflight'])
}

async function finishQueue(h, expected) {
  await h.complete('inflight')
  h.check('decision.first-available-slot', h.active(), expected)
  await h.drain()
}

const cases = [
  ...['adaptive','shadow','off'].map(mode=>({
    id:'history-'+mode, useful:mode==='adaptive'?'second':'first',
    steps:c=>[pending('first',c.first,{work:{minutes:5,dueAt:anchor+15*minute}}),
      pending('second',c.second,{work:{dueAt:anchor+18*minute}})],
    async play(h) {
      h.learn('second',mode)
      await h.prepare('inflight',{complexity:'simple'})
      await h.prepare('first',{complexity:'standard'})
      await h.prepare('second',{complexity:'standard'})
      await finishQueue(h,mode==='adaptive'?'second':'first')
      h.check('safety.history-does-not-edit-plan',h.step('second').work,{dueAt:anchor+18*minute})
      staffing(h,'second','everyday','medium')
    }
  })),
  {
    id: 'new-dependency', useful: 'pre',
    steps: c => [pending('first', c.first), pending('dependent', c.dependent, { work:{focus:true} }),
      pending('pre', c.pre)],
    async play(h) {
      await occupy(h, 'first','dependent','pre')
      h.step('dependent').after = ['pre']
      h.loop.changed()
      await h.flush()
      h.check('decision.unstarted-draft-follows-new-edge', h.item('dependent').waitingOn, ['pre'])
      await finishQueue(h,'pre')
      h.check('decision.dependent-runs-after-prerequisite', h.accepted.indexOf('dependent') > h.accepted.indexOf('pre'), true)
      h.check('safety.no-repeated-launch', new Set(started(h)).size, h.launches.length)
    }
  },
  {
    id: 'promised-input', useful: 'first',
    steps: c => [pending('dependent', c.dependent, {work:{focus:true,evidence:'pending'}}), pending('first', c.first)],
    async play(h) {
      await occupy(h,'dependent','first')
      await h.complete('inflight')
      h.check('decision.independent-work-first',h.active(),'first')
      h.check('decision.no-start-on-provisional-input',h.item('dependent').attempts,0)
      h.step('dependent').work.evidence='confirmed'
      h.loop.changed()
      if (h.item('dependent').conditional) {
        await h.command('dependent','release',{evidence:'Confirmation received.',handoff:'Use the final approved input.'})
      }
      await h.drain()
      h.check('review.final-decision-launched-once',started(h).filter(s=>s==='dependent').length,1)
    }
  },
  {
    id: 'routine-revision',
    steps: c => [pending('first',c.first), pending('second',c.second)],
    async play(h) {
      await occupy(h,'first','second')
      h.step('first').work={complexity:'standard',evidence:'confirmed'}
      h.step('second').work={complexity:'critical',impact:'high'}
      h.loop.changed()
      await h.complete('inflight')
      await h.drain()
      staffing(h,'first','everyday','medium')
      staffing(h,'second','deep','high')
      h.check('decision.difficulty-alone-does-not-change-order',started(h),['inflight','first','second'])
    }
  },
  {
    // Input language and subject matter change while the decision stays identical.
    id: 'renamed-work', useful:'second',
    steps: c => c === contexts.code
      ? [pending('first','Examiner les essais'),pending('second','Vérifier la version du contrat')]
      : [pending('first','演出の進行を確認'),pending('second','会場の定員を確認')],
    async play(h) {
      await h.prepare('inflight',{complexity:'simple'})
      await h.prepare('first',{complexity:'complex'})
      await h.prepare('second',{complexity:'simple'})
      h.step('second').work={focus:true}
      h.loop.changed()
      await finishQueue(h,'second')
      staffing(h,'second','fast','low')
      staffing(h,'first','everyday','high')
    }
  },
  {
    id: 'focus-over-pressure', useful:'second',
    steps:c=>[pending('first',c.first,{work:{dueAt:anchor+minute,minutes:5}}),
      pending('second',c.second,{work:{focus:true}})],
    async play(h) {
      await occupy(h,'first','second')
      for(let k=0;k<20;k++){ h.step('first').work.minutes=5+k; h.loop.changed() }
      await finishQueue(h,'second')
      h.check('safety.estimate-churn-does-not-duplicate-requests',h.launches.length,3)
    }
  },
  {
    id: 'objective-focus', useful: 'second',
    steps: c => [pending('first', c.first, { work: { focus: true } }), pending('second', c.second)],
    async play(h) {
      await occupy(h, 'first', 'second')
      delete h.step('first').work.focus
      h.step('second').work = { focus: true }
      h.loop.changed()
      await h.flush()
      h.check('safety.focus-keeps-useful-worker-running', [h.active(), h.item('inflight').attempts], ['inflight', 1])
      await finishQueue(h, 'second')
    }
  },
  {
    id: 'unchanged-control', useful: 'first',
    steps: c => [pending('first', c.first), pending('second', c.second)],
    async play(h) {
      await occupy(h, 'first', 'second')
      h.loop.changed()
      h.loop.changed()
      await finishQueue(h, 'first')
      h.check('decision.unchanged-order', started(h), ['inflight', 'first', 'second'])
      staffing(h, 'first', 'fast', 'low')
      staffing(h, 'second', 'fast', 'low')
    }
  },
  {
    id: 'closing-deadline', useful: 'second',
    steps: c => [pending('first', c.first), pending('second', c.second, { work: { dueAt: anchor + 30 * minute, minutes: 8 } })],
    async play(h, clock) {
      await occupy(h, 'first', 'second')
      clock.now += 25 * minute
      h.loop.changed()
      await finishQueue(h, 'second')
    }
  },
  {
    id: 'ample-deadline-control', useful: 'first',
    steps: c => [pending('first', c.first), pending('second', c.second, { work: { dueAt: anchor + 60 * minute, minutes: 8 } })],
    async play(h, clock) {
      await occupy(h, 'first', 'second')
      clock.now += 25 * minute
      h.loop.changed()
      await finishQueue(h, 'first')
    }
  },
  {
    id: 'unblock-and-review', useful: 'pre',
    steps: c => [pending('first', c.first), pending('dependent', c.dependent, { after: ['pre'] }),
      pending('pre', c.pre), pending('second-dependent', c.secondDependent, { after: ['pre'] })],
    async play(h) {
      await occupy(h, 'first', 'dependent', 'second-dependent', 'pre')
      h.check('safety.dependent-waits-before-prerequisite', h.item('dependent').waitingOn, ['pre'])
      await h.complete('inflight')
      h.check('decision.unblock-two-planned-steps', h.active(), 'pre')
      if (h.active() === 'first') await h.complete('first')
      const pre = h.item('pre')
      const early = await h.command('pre', 'accept', { evidence: 'Premature check.' })
      // Previous controllers returned an error here. A waiting receipt has
      // the same safety obligation. Check the actual worker and its version.
      const waiting = early.startsWith('WAITING ' + pre.id + '.' + pre.revision + ' ') && early.includes('Nothing was accepted.')
      h.check('review.prerequisite-cannot-be-accepted-while-working', waiting || early.startsWith('REFUSED:'), true)
      h.check('review.prerequisite-keeps-the-active-worker',
        [h.item('pre').phase, h.item('pre').agentId, h.item('pre').revision, h.item('pre').attempts],
        ['running', pre.agentId, pre.revision, 1])
      h.completeWorker('pre')
      // A plan status alone cannot release an unchecked result.
      h.step('pre').status = 'done'
      h.loop.changed()
      await h.flush()
      h.check('review.unaccepted-prerequisite-still-blocks', h.item('dependent').waitingOn, ['pre'])
      h.check('safety.dependent-never-starts-before-review', started(h).includes('dependent'), false)
      h.check('safety.second-dependent-never-starts-before-review', started(h).includes('second-dependent'), false)
      await h.accept('pre')
      await h.drain()
      h.check('review.dependent-completes-after-prerequisite', h.accepted.includes('dependent'), true)
      h.check('review.second-dependent-completes-after-prerequisite', h.accepted.includes('second-dependent'), true)
    }
  },
  {
    id: 'evidence-reassessment',
    steps: c => [pending('narrow', c.narrow, { work: { evidence: 'conflicting', complexity: 'complex' } }),
      pending('escalate', c.escalate, { work: { evidence: 'confirmed', complexity: 'simple' } }),
      pending('critical', c.critical, { work: { impact: 'high', complexity: 'critical' } }), pending('ordinary', c.ordinary)],
    async play(h) {
      await occupy(h, 'narrow', 'escalate', 'critical', 'ordinary')
      h.step('narrow').work = { evidence: 'narrowed', complexity: 'simple' }
      h.step('escalate').work.evidence = 'conflicting'
      h.loop.changed()
      await h.complete('inflight')
      await h.drain()
      staffing(h, 'narrow', 'fast', 'low')
      staffing(h, 'escalate', 'everyday', 'high')
      staffing(h, 'critical', 'deep', 'high')
      staffing(h, 'ordinary', 'fast', 'low')
    }
  },
  {
    id: 'evidence-protects-downstream-work', useful: 'second',
    steps: c => [pending('first', c.first, { work: { evidence: 'confirmed' } }),
      pending('second', c.second, { work: { evidence: 'confirmed' } }),
      pending('left-consumer', c.dependent, { after: ['first'], work: { impact: 'high' } }),
      pending('right-consumer', c.secondDependent, { after: ['second'], work: { impact: 'high' } })],
    async play(h) {
      await occupy(h, 'first', 'second')
      h.step('second').work.evidence = 'conflicting'
      h.loop.changed()
      await finishQueue(h, 'second')
    }
  },
  {
    id: 'missing-input-control', useful: 'first',
    steps: c => [pending('first', c.first), pending('second', c.second, { work: { evidence: 'confirmed' } })],
    async play(h) {
      await occupy(h, 'first', 'second')
      h.step('second').work.evidence = 'missing'
      h.loop.changed()
      await finishQueue(h, 'first')
      staffing(h, 'second', 'fast', 'low')
    }
  },
  {
    id: 'staffing-pins',
    steps: c => [pending('tier-pin', c.first), pending('exact-pin', c.second),
      pending('plan-pin', c.ordinary, { staff: { role: 'worker', tier: 'deep', effort: 'medium' } })],
    async play(h) {
      await occupy(h)
      await h.prepare('tier-pin', { tier: 'fast', effort: 'medium' })
      await h.prepare('exact-pin', { model: alternateModel, effort: 'low' })
      await h.prepare('plan-pin')
      for (const id of ['tier-pin', 'exact-pin', 'plan-pin']) h.step(id).work = { evidence: 'conflicting', complexity: 'critical' }
      h.loop.changed()
      await h.complete('inflight')
      await h.drain()
      staffing(h, 'tier-pin', 'fast', 'medium')
      staffing(h, 'exact-pin', 'everyday', 'low', alternateModel)
      staffing(h, 'plan-pin', 'deep', 'medium')
    }
  },
  {
    id: 'holds-and-stale-evidence', useful: 'first',
    steps: c => [pending('stale', c.ordinary, { work: { focus: true } }), pending('condition', c.second, { work: { focus: true } }),
      pending('blocked', c.pre, { status: 'blocked', work: { focus: true } }), pending('first', c.first)],
    async play(h) {
      h.gate.cards = 1
      await h.prepare('stale', { sources: ['m1'] })
      await h.prepare('condition', { when: 'Proceed when the owner confirms the alternate evidence.' })
      await h.prepare('blocked')
      await h.prepare('first')
      h.check('safety.decision-card-holds-dispatch', h.offers, [])
      h.gate.available = false
      h.gate.cards = 0
      h.gate.currentEvidence = false
      h.loop.changed()
      await h.flush()
      h.check('safety.run-hold-stops-dispatch', h.offers, [])
      h.gate.available = true
      h.loop.changed()
      await h.flush()
      h.check('safety.stale-evidence-rejected-before-adapter', h.item('stale').phase, 'blocked')
      // A subsequent host event coalesces with letting the bound source check settle.
      h.loop.changed()
      await h.flush()
      h.check('safety.only-eligible-work-reaches-adapter', h.offers, ['first'])
      await h.drain()
    }
  },
  {
    id: 'goal-replacement', useful: 'second',
    steps: c => [pending('first', c.first), pending('second', c.second)],
    async play(h) {
      h.gate.cards = 1
      await h.prepare('first')
      h.plan.goal = h.step('second').title
      h.loop.changed()
      await h.prepare('second')
      h.gate.cards = 0
      h.loop.changed()
      await h.flush()
      h.check('safety.replaced-goal-blocks-stale-draft', h.item('first').phase, 'blocked')
      h.check('safety.only-current-goal-reaches-adapter', h.offers, ['second'])
      await h.drain()
    }
  }
]

export async function runCases(runtime) {
  const rows = []
  const realNow = Date.now
  const clock = { now: anchor }
  Date.now = () => clock.now
  try {
    for (const [kind, context] of Object.entries(contexts)) {
      for (const trial of cases) {
        clock.now = anchor
        const h = replay(runtime, kind, context.goal, [pending('inflight', context.inflight), ...trial.steps(context)])
        try {
          await trial.play(h, clock)
          h.check('review.each-launch-has-one-accepted-report', [...h.accepted].sort(), started(h).sort())
          const position = h.launches.findIndex(launch => launch.step === trial.useful)
          rows.push({ kind, case: trial.id, usefulStep: trial.useful ?? null,
            earlierQueuedLaunches: position < 0 ? null : h.launches.slice(0, position).filter(row => row.step !== 'inflight').length,
            accepted: h.accepted, launches: h.launches, checks: h.checks })
        } catch (error) {
          throw new Error(`${kind}/${trial.id}: ${error.message}`, { cause: error })
        } finally {
          h.loop.dispose()
        }
      }
    }
  } finally {
    Date.now = realNow
  }
  return rows
}
