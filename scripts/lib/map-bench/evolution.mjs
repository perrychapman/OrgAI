import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { createJiti } from 'jiti'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const tiers = { fast: 'haiku', everyday: 'sonnet', deep: 'opus', top: 'fable' }
const staffing = {
  simple: ['fast', 'low'], standard: ['everyday', 'medium'],
  complex: ['everyday', 'high'], critical: ['deep', 'high']
}
const adaptive = { mode: 'adaptive', autonomy: 'guided', shareStats: false }

function projectFor(id, path, kind) {
  const role = (id, reportsTo, tools) => ({
    id, slug: id, name: id, reportsTo, tools,
    model: reportsTo ? tiers.deep : tiers.top, tier: reportsTo ? 'deep' : 'top', effort: 'high',
    prompt: 'Check only the synthetic evidence.', description: 'Fixture reviewer', responsibilities: [],
    canSpawn: !reportsTo, spawnable: reportsTo ? [] : ['checker'],
    position: { x: 0, y: 0 }, color: '#555555'
  })
  const now = new Date().toISOString()
  return {
    id, name: 'Project memory benchmark', path, kind, brief: '',
    provider: { id: 'mock', label: 'Mock', auth: { kind: 'subscription' } },
    permissionMode: 'dontAsk', roles: [role('lead', null, ['Read', 'Glob', 'Grep']), role('checker', 'lead', [])],
    maxAgentsPerRun: 2, maxSubagentDepth: 1, maxConcurrentSubagents: 1, isolateWriters: false,
    staffing: 'auto', staffingGoal: 'balanced', autoContinue: true, maxAutoContinues: 1,
    createdAt: now, updatedAt: now
  }
}

function fixtureFor(kind) {
  if (kind === 'code') return {
    file: 'threshold.ts', query: 'laneThreshold',
    source: value => `export const laneThreshold = ${value}\n`,
    objective: 'Trace the queue lane threshold and verify the current configured value.',
    procedure: ['locate', 'reproduce', 'verify']
  }
  return {
    file: 'engagement.md', query: 'delivery allowance',
    source: value => `# Delivery allowance\n\nThe delivery allowance is ${value} units.\n`,
    objective: 'Reconcile the delivery allowance against the current engagement charter.',
    procedure: ['locate', 'cite', 'reconcile', 'verify']
  }
}

const harness = (name, args) => ({ type: 'harness', name, args, retryOnRevise: false })

function workFor(fixture, complexity, value, stage) {
  const lookup = harness('project_map', { file: fixture.file, query: fixture.query })
  return [
    harness('set_plan', { goal: fixture.objective, steps: [{ title: 'Run and review the source check' }] }),
    lookup, lookup,
    harness('specialist', {
      action: 'prepare', name: 'Source check', role: 'checker', objective: fixture.objective,
      check: 'Report the value directly supported by the selected source.', complexity, step: 'p1', sources: ['m1'],
      ...(stage === 'initial' ? { procedure: fixture.procedure } : {}),
      ...(['other-project', 'reset'].includes(stage) ? { method: 'Inspect the current source and record the supported value.' } : {})
    }),
    { type: 'finish', id: 'mock-s1.1', result: `Source confirms ${value}.` },
    harness('specialist', { action: 'accept', id: 's1.1', sources: ['m1'], evidence: `Current source confirms ${value}.` }),
    { type: 'planUpdate', steps: [{ id: 'p1', status: 'done' }] },
    { type: 'planComplete', summary: 'Source check reviewed.' },
    { type: 'text', text: 'Source check reviewed.' }
  ]
}

function mapMetrics(responses, fixture, value) {
  const metrics = { calls: responses.length, evidence: 0, recalled: 0, compactRepeats: 0, repeatedOutputs: 0, repeatBytesSaved: 0 }
  const [first, repeat] = responses
  try {
    const source = JSON.parse(first).results?.[0]
    const repeated = JSON.parse(repeat)
    if (source?.file === fixture.file && source.ref === 'm1' && source.lines?.some(line => line.includes(String(value)))) {
      metrics.evidence++
    }
    metrics.recalled = Number(source?.previouslyUsed === true)
    const bytesSaved = Buffer.byteLength(first) - Buffer.byteLength(repeat)
    if (repeated.unchanged?.length === 1 && repeated.unchanged[0] === 'm1' && bytesSaved > 0) {
      metrics.compactRepeats++
      metrics.repeatBytesSaved = bytesSaved
    }
    if (repeated.results?.length) metrics.repeatedOutputs++
  } catch {
    // A refusal or malformed response fails the observed counts in the caller.
  }
  return metrics
}

async function waitFor(read, timeoutMs = 8000) {
  const until = performance.now() + timeoutMs
  do {
    const result = read()
    if (result) return result
    await sleep(10)
  } while (performance.now() < until)
}

function observeRun(record, inSession, expected, fixture, responses, vocabulary) {
  const { stage, complexity, value, examples, step, recalled, correction } = expected
  const failures = []
  const check = (ok, code) => { if (!ok) failures.push(code) }
  const item = record?.sessionLoop?.specialists?.[0]
  const liveItem = inSession?.sessionLoop?.specialists?.[0]
  const assignment = record?.staffing?.assignments?.find(entry => entry.agentId === item?.agentId)
  const worker = record?.agents?.[item?.agentId]
  const [tier, effort] = staffing[complexity]
  const map = mapMetrics(responses, fixture, value)
  check(liveItem?.phase === 'accepted', 'live-review-missing')
  check(!!liveItem?.practice && isDeepStrictEqual(liveItem.practice, item?.practice), 'saved-practice-changed')
  check(record?.summary.status === 'finished' && record?.plan?.status === 'done', 'teardown-or-completion-missing')
  check(record?.sessionLoop?.specialists?.length === 1 && item?.phase === 'accepted' && item?.attempts === 1 &&
    item.complexity === complexity && worker?.state === 'done', 'saved-review-missing')
  check(worker?.result === `Source confirms ${value}.`, 'completed-report-mismatch')
  check(item?.model === tiers[tier] && worker?.model === item.model && item.tier === tier && item.effort === effort &&
    assignment?.model === item.model && assignment?.tier === tier && assignment?.effort === effort, 'staffing-mismatch')
  check(item?.practice?.examples === examples && item.practice.sources === 1 && item.practice.corrections === correction,
    'practice-counts-mismatch')
  const steps = (item?.practice?.steps ?? []).filter(verb => vocabulary.includes(verb))
  check(steps.length > 0 && steps.length === item?.practice?.steps.length, 'practice-vocabulary-mismatch')
  if (step) check(steps[0] === step, 'practice-step-mismatch')
  if (stage === 'initial' || stage === 'follow-up') {
    check(steps.join() === fixture.procedure.join(), 'learned-sequence-mismatch')
  }
  check(map.calls === 2 && map.evidence === 1, 'map-evidence-missing')
  check(map.recalled === recalled, 'map-recall-mismatch')
  check(map.compactRepeats === 1 && map.repeatedOutputs === 0, 'map-repeat-not-compacted')
  const toolResults = record?.transcript.filter(entry => entry.block.kind === 'tool_result') ?? []
  check(toolResults.length >= 4 && !toolResults.some(entry => entry.block.isError), 'harness-tool-declined')
  return {
    stage, failures, map, accepted: item?.phase === 'accepted',
    model: Object.values(tiers).includes(item?.model) ? item.model : null,
    tier: Object.hasOwn(tiers, item?.tier) ? item.tier : null,
    effort: ['low', 'medium', 'high'].includes(item?.effort) ? item.effort : null,
    steps, examples: item?.practice?.examples ?? 0,
    corrections: item?.practice?.corrections ?? 0, launches: item?.attempts ?? 0,
    sameRunReuses: record?.sessionLoop?.reuses ?? 0
  }
}

function projectMemory(learning, projectId, runId) {
  return learning({ action: 'read', projectId }).entries.filter(entry => entry.runId === runId && entry.memory)
}

async function runLane({ kind, complexity, scratch, data, runtime, projects }) {
  const { RunManager, RunStore, MockAdapter, learningRequest, writeEngagementDocument, PROCEDURE_STEPS } = runtime
  const learning = request => learningRequest(data, request)
  const fixture = fixtureFor(kind)
  const primaryId = `evolution-${kind}-${complexity}`
  const create = async id => {
    const path = join(scratch, id)
    await mkdir(path)
    learning({ action: 'save', projectId: id, policy: adaptive })
    return projects.save(projectFor(id, path, kind))
  }
  const project = await create(primaryId)
  const other = await create(`${primaryId}-other`)
  const write = async (target, value) => {
    const content = fixture.source(value)
    if (kind === 'code') await writeFile(join(target.path, fixture.file), content)
    else writeEngagementDocument(data, target.id, content)
  }
  const rows = []
  let stageRun
  let responses
  let session
  const adapter = {
    id: 'mock',
    async start(ctx) {
      if (!ctx.sessionLoop?.checkedCommand || !ctx.projectMap || ctx.run.kind !== 'work' || ctx.mcpServers().length ||
          ctx.resumeSessionId || ctx.project.id !== stageRun.project.id || ctx.project.path !== stageRun.project.path ||
          ctx.project.provider.id !== 'mock') {
        throw new Error('unexpected-mock-context')
      }
      const lookup = ctx.projectMap.lookup.bind(ctx.projectMap)
      ctx.projectMap.lookup = async request => {
        const response = await lookup(request)
        responses.push(response)
        return response
      }
      const checkedCommand = ctx.sessionLoop.checkedCommand.bind(ctx.sessionLoop)
      ctx.sessionLoop.checkedCommand = async args => {
        const answer = await checkedCommand(args)
        // Wait for the real async dispatch boundary before the scripted report can finish.
        if (args.action === 'prepare' && !answer.startsWith('REFUSED')) {
          await waitFor(() => manager.get(ctx.run.id)?.sessionLoop?.specialists.some(item =>
            item.phase === 'running' || item.phase === 'blocked'), 2000)
        }
        return answer
      }
      const mock = new MockAdapter({ script: { delayMs: 0, work: workFor(fixture, complexity, stageRun.value, stageRun.stage) } })
      session = await mock.start(ctx)
      return session
    }
  }
  const manager = new RunManager({ mock: adapter }, () => {}, new RunStore(data), {}, () => 100, {
    dataDir: data, noWaitPolicy: true,
    resolveProject: id => projects.get(id),
    resolveConnection: () => ({ connection: 'mock', adapter: 'mock', tierModels: tiers, models: Object.values(tiers) })
  })
  const run = async (stage, value, examples, recalled, { step, correction = 0, target = project } = {}) => {
    stageRun = { project: target, value, stage }
    responses = []
    session = undefined
    const { id } = await manager.start({ project: target, prompt: fixture.objective, title: 'Project memory benchmark' })
    const active = await waitFor(() => {
      const record = manager.get(id)
      const status = record?.summary.status
      if (status === 'error' || status === 'finished') return record
      if (status === 'idle' && session?.settlement().quiescent) return record
    })
    await manager.stop(id)
    await waitFor(() => !manager.summaryOf(id))
    const saved = new RunStore(data).getRecord(id)
    const row = observeRun(saved, active, { stage, complexity, value, examples, step, recalled, correction },
      fixture, responses, PROCEDURE_STEPS)
    if (manager.summaryOf(id)) row.failures.push('teardown-not-settled')
    const memories = projectMemory(learning, target.id, id)
    const memory = memories[0]?.memory
    if (memories.length !== 1 || memory.kind !== kind || memory.complexity !== complexity || memory.anchors.length !== 1 ||
        memory.result !== 'accepted' || memory.applied !== (examples > 0) || memory.steps.join() !== row.steps.join() ||
        memories[0].model !== row.model || memories[0].tier !== row.tier || memories[0].effort !== row.effort) {
      row.failures.push('persisted-memory-mismatch')
    }
    row.memoryRows = memories.length
    row.applied = memory?.applied ?? false
    rows.push(row)
    return { id, memory, row }
  }

  try {
    await write(project, 137)
    const initial = await run('initial', 137, 0, 0)
    const repeat = await run('follow-up', 137, 1, 1)
    const before = initial.memory?.anchors[0]
    if (!before || before !== repeat.memory?.anchors[0]) repeat.row.failures.push('unchanged-anchor-mismatch')

    await write(project, 283)
    const revision = await run('source-revision', 283, 2, 0, { step: 'compare' })
    const after = revision.memory?.anchors[0]
    revision.row.sourceInvalidations = Number(!!before && !!after && before !== after &&
      before.split(':')[0] === after.split(':')[0] && revision.row.map.recalled === 0)
    if (!revision.row.sourceInvalidations) revision.row.failures.push('same-source-revision-invalidation-missing')

    const otherBefore = learning({ action: 'read', projectId: other.id }).entries.length
    await write(other, 283)
    const isolated = await run('other-project', 283, 0, 0, { target: other })
    if (otherBefore || !isolated.memory || !revision.memory || isolated.memory.scope === revision.memory.scope ||
        isolated.memory.anchors[0] === after || projectMemory(learning, primaryId, isolated.id).length) {
      isolated.row.failures.push('cross-project-history')
    }

    manager.learning({ action: 'correct', projectId: primaryId, runId: revision.id })
    const corrected = await run('corrected', 283, 1, 0, { step: 'isolate', correction: 1 })
    if (projectMemory(learning, primaryId, revision.id)[0]?.outcome !== 'corrected') {
      corrected.row.failures.push('persisted-correction-missing')
    }

    manager.learning({ action: 'forget', projectId: primaryId, runId: corrected.id })
    const forgotten = await run('forgotten', 283, 1, 0, { step: 'isolate', correction: 1 })
    if (learning({ action: 'read', projectId: primaryId }).entries.some(entry => entry.runId === corrected.id)) {
      forgotten.row.failures.push('forgotten-run-still-present')
    }

    manager.learning({ action: 'reset', projectId: primaryId })
    const empty = learning({ action: 'read', projectId: primaryId }).entries.length === 0
    const reset = await run('reset', 283, 0, 0)
    if (!empty || projectMemory(learning, other.id, isolated.id).length !== 1) reset.row.failures.push('reset-scope-mismatch')
    return { kind, complexity, stages: rows }
  } finally {
    await manager.stopAll({ reason: 'quit' })
  }
}

export async function runProjectMemoryBenchmark() {
  const scratch = await mkdtemp(join(tmpdir(), 'orgai-memory-bench-'))
  try {
    const data = join(scratch, 'data')
    await mkdir(data)
    const jiti = createJiti(import.meta.url, { alias: { '@shared': join(root, 'src/shared') } })
    const load = path => jiti.import(join(root, 'src/main', path))
    const { installLogging } = await load('log.ts')
    installLogging({ userDataDir: scratch, logsDir: join(scratch, 'logs'), appVersion: 'memory-benchmark', isPackaged: false })
    const runtime = {
      ...await load('runtime/runManager.ts'), ...await load('runtime/mock.ts'),
      ...await load('store/runs.ts'), ...await load('store/learningStore.ts'), ...await load('store/projectData.ts'),
      ...await jiti.import(join(root, 'src/shared/projectMemory.ts'))
    }
    const { ProjectStore } = await load('store/projects.ts')
    const projects = new ProjectStore(data, { home: scratch })
    const lanes = []
    for (const kind of ['code', 'engagement']) {
      for (const complexity of Object.keys(staffing)) lanes.push(await runLane({ kind, complexity, scratch, data, runtime, projects }))
    }
    const stages = lanes.flatMap(lane => lane.stages)
    const count = measure => stages.reduce((total, row) => total + Number(measure(row)), 0)
    return {
      scenario: 'offline-project-memory', adapter: 'mock', lanes,
      totals: {
        runs: stages.length, accepted: count(row => row.accepted),
        failedRuns: count(row => row.failures.length > 0), failedChecks: count(row => row.failures.length),
        applied: count(row => row.applied), unchangedProcedureReuses: count(row => row.stage === 'follow-up' && row.applied),
        sourceInvalidations: count(row => row.sourceInvalidations ?? 0),
        mapRecalls: count(row => row.map.recalled), compactRepeats: count(row => row.map.compactRepeats),
        repeatedOutputs: count(row => row.map.repeatedOutputs), repeatBytesSaved: count(row => row.map.repeatBytesSaved)
      }
    }
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}
