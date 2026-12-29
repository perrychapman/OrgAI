// Offline controller replay. Supply only a trusted local checkout as the
// baseline. All provider callbacks are counters. No account is opened.
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { loadRuntime, replay } from './lib/adaptive-bench/replay-runtime.mjs'

const { values } = parseArgs({ options: {
  baseline: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' }
} })
if (values.help) {
  console.log('Usage: node scripts/bench-verified-delivery.mjs [--baseline TRUSTED_CHECKOUT] [--json]')
  process.exit(0)
}

const arms = { ...(values.baseline ? { base: resolve(values.baseline) } : {}), new: fileURLToPath(new URL('../', import.meta.url)) }
const steps = [
  { id: 'p1', title: 'Check the inputs', status: 'pending' },
  { id: 'p2', title: 'Deliver the result', status: 'pending', after: ['p1'] }
]
const scenarioNames = ['review', 'explicit-wait', 'unclassified-block', 'independent-work', 'interrupted', 'ci-card', 'format']
const summary = {}

async function measure(runtime, kind, name) {
  const goal = kind === 'code' ? 'Check a configuration change.' : 'Confirm a room allocation.'
  const expected = ['explicit-wait', 'unclassified-block', 'independent-work'].includes(name)
  const prompt = goal + (expected ? ' I will send the decision in a follow-up.' : '') +
    (name === 'format' ? ' Return one JSON object. Required fields: label is a string. count is an integer.' : '')
  const h = replay(runtime, kind, prompt, steps)
  const wakes = []
  let early = false
  let writes = 0
  const driver = new runtime.ContinuationDriver({
    kind: 'work', projectKind: kind, sessionLoop: h.loop, getPlan: () => h.plan,
    maxAutoContinues: name === 'ci-card' ? 1 : 8, delayMs: 60_000,
    updatePlan: async p => {
      writes++
      Object.assign(h.plan,p)
      if (name === 'interrupted') driver.hold()
      if (name === 'ci-card') h.gate.cards = 1
    },
    nudge: text => {
      early ||= h.gate.cards > 0 || driver.isHeld()
      wakes.push(text)
    },
    pendingInteractions: () => h.gate.cards, liveReports: () => 0,
    rateLimited: () => false, stopping: () => false, orchestratorBusy: () => false,
    log: () => {}, tellUser: () => {}
  })
  // Model a completed lead turn only after an actual wake. All evaluations
  // are advanced manually, including redundant events within an idle turn.
  async function unchangedWork() {
    for (let n=0; n<6; n++) {
      const count = wakes.length
      await driver.evaluate()
      if (wakes.length > count) driver.turnEnded()
    }
  }
  const result = (pass, before = wakes.length) => ({
    kind, name, pass: !!pass, nudgesBeforeEvent: before, nudgesAfterEvent: wakes.length - before,
    launched: h.launches.length, early, writes
  })
  try {
    if (name === 'ci-card') {
      driver.watchCi(42, async () => 'Complete.')
      await setImmediate()
      await driver.evaluate()
      const before = wakes.length
      h.gate.cards = 0
      await driver.evaluate()
      return result(!early && before === 0 && writes === 1 && wakes.length === 1 && wakes[0].includes('run 42: Complete.'),before)
    }
    if (name === 'interrupted') {
      await driver.evaluate()
      return result(driver.isHeld() && writes === 1 && !wakes.length)
    }
    if (name === 'format') {
      for (const s of h.plan.steps) s.status = 'done'
      const first = h.loop.reviewForClose('{"label":"Fixture","count":"3"}')
      const second = h.loop.reviewForClose('{"label":"Fixture","count":3}')
      return result(first?.check && !second?.check && !wakes.length && !h.launches.length)
    }
    if (name === 'review') {
      await h.prepare('p1',{ complexity:'simple' })
      h.completeWorker('p1')
      await unchangedWork()
      const before = wakes.length
      const stayedOpen = h.item('p1').phase === 'checking' && h.plan.status === 'active'
      await h.accept('p1')
      h.step('p1').status = 'done'
      h.loop.changed()
      await driver.evaluate()
      return result(stayedOpen && before === 2 && h.launches.length === 1 && h.item('p1').phase === 'accepted' &&
        wakes.length === before + 1 && wakes.at(-1).includes('p2'),before)
    }
    h.step('p1').status = 'blocked'
    if (name === 'explicit-wait') h.step('p1').work = { evidence:'pending' }
    if (name === 'independent-work') {
      h.step('p2').after = []
      await driver.evaluate()
      return result(wakes.length === 1 && wakes[0].includes('p2'))
    }
    await unchangedWork()
    const before = wakes.length
    const update = 'We confirm the decision.'
    driver.userMessage()
    h.loop.steer(update)
    h.loop.bindInput(update)
    await driver.evaluate()
    return result(before === Number(name === 'unclassified-block') &&
      h.plan.status === 'active' && !h.launches.length && wakes.length === before + 1,before)
  } finally {
    driver.dispose()
    h.loop.dispose()
  }
}

for (const [arm,location] of Object.entries(arms)) {
  const runtime = await loadRuntime(location)
  const rows = []
  for (const kind of ['code','engagement']) {
    for (const name of scenarioNames) rows.push(await measure(runtime,kind,name))
  }
  const repeated = rows.filter(r=>['review','explicit-wait','unclassified-block'].includes(r.name))
  summary[arm] = { passed:rows.filter(r=>r.pass).length, total:rows.length,
    remindersBeforeEvent:repeated.reduce((sum,r)=>sum+r.nudgesBeforeEvent,0),
    resumed:repeated.filter(r=>r.nudgesAfterEvent === 1).length, rows }
}
if (values.json) console.log(JSON.stringify(summary,null,2))
else for (const [arm,metrics] of Object.entries(summary)) {
  console.log(arm, metrics.passed + '/' + metrics.total, 'checks passed,', metrics.remindersBeforeEvent,
    'reminders before new evidence,', metrics.resumed + '/6', 'resumed on new evidence')
  for (const row of metrics.rows.filter(r=>!r.pass)) console.log(arm,row.kind,row.name,'failed')
}
if (summary.new.passed !== summary.new.total) process.exitCode = 1
