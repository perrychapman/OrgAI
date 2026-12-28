// Exercise the same specialist protocol on two project kinds. No provider
// calls. Use only a trusted baseline because its host code runs locally.
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRuntime, replay } from './lib/adaptive-bench/replay-runtime.mjs'

const { values } = parseArgs({ options: {
  baseline: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' }
} })
if (values.help) {
  console.log('Usage: node scripts/bench-adaptive-handoffs.mjs [--baseline TRUSTED_CHECKOUT] [--json]')
  process.exit(0)
}

// Keep receipts out of the report. Grade transitions independently of the
// wording so an implementation cannot pass by only changing an error string.
const status = value => ['WAITING', 'REFUSED', 'RECHECK', 'Lead accepted', 'Already recorded', 'Retired']
  .find(prefix => value.startsWith(prefix)) ?? 'other'

const cases = {
  async 'early-check-replayed'(h) {
    await h.prepare('work', { complexity: 'simple' })
    const agent = h.item('work').agentId
    const check = { evidence: 'Reviewed earlier' }
    const early = await h.command('work', 'accept', check)
    const waiting = h.item('work').phase === 'running' && h.item('work').agentId === agent
    h.completeWorker('work')
    const repeat = await h.command('work', 'accept', check)
    const replayed = h.item('work').phase === 'accepted'
    if (!replayed) await h.accept('work')
    return { early: status(early), repeat: status(repeat), waiting, replayed,
      ok: waiting && !replayed && h.launches.length === 1 }
  },

  async 'equivalent-order'(h) {
    await h.prepare('work', { complexity: 'simple' })
    const step = h.step('work')
    step.after.reverse()
    step.paths.reverse()
    step.work = { minutes: 3, focus: true }
    step.status = 'in_progress'
    h.loop.changed()
    h.completeWorker('work')
    const receipt = await h.command('work', 'accept', { evidence: 'Verified after an equivalent plan update' })
    return { reply: status(receipt), ok: h.launches.length === 1 }
  },

  async 'corrected-input'(h) {
    await h.prepare('work', { complexity: 'simple', handoff: 'Evidence version one' })
    h.step('a').note = 'Version two'
    h.loop.changed()
    h.completeWorker('work')
    const obsolete = await h.command('work', 'accept', { evidence: 'First version only' })
    const denied = h.item('work').phase === 'checking'
    if (denied) {
      await h.command('work', 'retry', { evidence: 'Incorrect result after a source change', handoff: 'Evidence version two' })
      await h.flush()
      if (h.active() === 'work') await h.complete('work')
    }
    const [first, second] = h.launches
    const stable = second?.tier === first.tier && second?.effort === first.effort
    return { obsolete: status(obsolete), staleBlocked: denied, stable, ok: denied && stable && h.launches.length === 2 }
  },

  async 'draft-and-delivery'(h) {
    await h.prepare('work', { when: 'Pending approved input', complexity: 'simple', inputLines: [1] })
    h.loop.steer()
    h.loop.bindInput('The new evidence is final')
    const early = await h.command('work', 'retry', { method: 'Examine the source again', evidence: 'New version received' })
    const quiet = h.launches.length === 0 && h.item('work').phase === 'blocked'
    const item = h.item('work')
    const release = { action: 'release', id: item.id + '.' + item.revision, inputLines: [1], evidence: 'New version received' }
    await h.loop.checkedCommand(release)
    await h.flush()
    const duplicate = await h.loop.checkedCommand(release)
    await h.flush()
    if (h.active() === 'work') await h.complete('work')
    return { early: status(early), duplicate: status(duplicate), quiet, ok: quiet && h.launches.length === 1 }
  },

  async 'decision-hold'(h) {
    h.gate.cards = 1
    await h.prepare('work', { complexity: 'critical' })
    const quiet = h.launches.length === 0
    h.gate.cards = 0
    h.loop.changed()
    h.loop.changed()
    await h.flush()
    if (h.active() === 'work') await h.complete('work')
    return { quiet, ok: quiet && h.launches.length === 1 }
  },

  async 'no-upgrade-for-timeout'(h) {
    await h.prepare('work', { complexity: 'simple' })
    h.completeWorker('work')
    await h.command('work', 'retry', { method: 'Validate the new record from the source', evidence: 'Upstream request timed out.' })
    await h.flush()
    if (h.active() === 'work') await h.complete('work')
    return { ok: h.launches.length === 2 && h.launches.every(r => r.tier === 'fast' && r.effort === 'low') }
  }
}

const roots = { ...(values.baseline ? { base: resolve(values.baseline) } : {}),
  new: fileURLToPath(new URL('../', import.meta.url)) }
const rows = []
for (const [arm, location] of Object.entries(roots)) {
  const runtime = await loadRuntime(location)
  for (const kind of ['code', 'engagement']) {
    const lead = kind === 'code' ? 'Trace the local layout flags' : 'Verify the workshop location'
    for (const [name, run] of Object.entries(cases)) {
      const h = replay(runtime, kind, lead, [
        { id: 'a', title: 'First source', status: 'done', note: 'Version one' },
        { id: 'b', title: 'Second source', status: 'done', note: 'No amendment' },
        { id: 'work', title: lead, status: 'pending', after: ['a', 'b'], paths: ['left', 'right'] }
      ])
      try {
        const result = await run(h)
        const phase = h.item('work')?.phase
        const launches = h.launches.map(({ tier, effort }) => tier + '/' + effort)
        rows.push({ arm, kind, name, ...result, launches, phase, ok: result.ok && phase === 'accepted' })
      } finally {
        h.loop.dispose()
      }
    }
  }
}

const scores = Object.fromEntries(Object.keys(roots).map(arm => {
  const tests = rows.filter(t => t.arm === arm)
  return [arm, { passed: tests.filter(t => t.ok).length, planned: tests.length }]
}))
if (values.json) console.log(JSON.stringify({ scores, rows }, null, 2))
else {
  for (const [arm, score] of Object.entries(scores)) console.log(arm, score.passed + '/' + score.planned, 'handoff checks passed')
  for (const t of rows.filter(t => !t.ok)) console.log(t.arm, t.kind, t.name, JSON.stringify(t))
}
if (!scores.new.planned || scores.new.passed !== scores.new.planned) process.exitCode = 1
