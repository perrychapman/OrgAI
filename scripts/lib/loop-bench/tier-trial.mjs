// Each invocation measures one explicitly requested, bounded team run.
// The lead sees the problems and owns the plan and delegation. A fixture
// fixes the worker inputs after selection to compare like with like.
import { liveCases } from './live-cases.mjs'

const routes = {
  claude: { fast: 'claude-haiku-5-5', everyday: 'claude-sonnet-5-5', deep: 'claude-opus-5-5' },
  codex: { fast: 'gpt-6-luna', everyday: 'gpt-6.2-sol', deep: 'gpt-6.2-astra' }
}
const arms = {
  fast: { tier: 'fast', effort: 'low' },
  'fast-medium': { tier: 'fast', effort: 'medium' },
  'fast-high': { tier: 'fast', effort: 'high' },
  everyday: { tier: 'everyday', effort: 'medium' },
  'everyday-high': { tier: 'everyday', effort: 'high' },
  deep: { tier: 'deep', effort: 'high' },
  auto: undefined, cost: undefined, speed: undefined, goal: undefined
}

export function tierTrial({ kind, provider, model, trial, leadEffort = 'low', goalRetry=false }, telemetry, check) {
  const models = routes[provider]
  check(models && model === models.fast && Object.hasOwn(arms, trial), 'invalid-tier-trial')
  const cases = liveCases(kind)
  const steps = ['p1', 'p2', 'p3']
  const allowed = new Set(Object.values(models))
  const picks = new Map()
  const evaluated = new Set()
  let assessWorker
  const wires = []
  const threads = new Map()
  Object.assign(telemetry, { trial, kind, leadEffort, wires, grades: [] })
  const goalOnly = trial === 'goal'
  // Three matched inputs. Only the explicitly selected recovery probe can
  // use the fixture project's fourth worker slot (the root is excluded).
  check(!goalRetry || goalOnly, 'retry-probe-requires-goal')
  const projectSlots=4
  const workerTurns=goalRetry ? projectSlots : steps.length
  telemetry.workerTurnLimit=workerTurns
  const prompt = goalOnly ? [
    kind === 'engagement' ? 'Prepare the client operations handoff from these three records.' :
      'Prepare the regression expectations for these three pieces of service behavior.',
    'Check the calculations and resolve conflicting evidence. Use only the supplied data. Do not use files, commands or external services.',
    ...cases.map((c, i) => String.fromCharCode(65 + i) + '. ' + c.name + '. ' + c.objective + '\n' + c.handoff),
    'Combine all three answers in one JSON object with keys A, B and C. Each value must be the object requested for that item. No commentary.'
  ].join('\n') : [
    'Run three independent checks. Use only set_plan, specialist, update_plan and complete_plan. No files, native agents or other tools.',
    'Set an active plan with exactly these three independent steps, no after dependencies or paths. Delegate each once to a distinct checker with specialist action prepare and step p1, p2 or p3. Queue the three now. The harness starts each in turn.',
    'Include the step id and role checker. ' + (arms[trial] ? 'Choose tier and effort appropriate to the work. ' :
      'Choose complexity from the work involved and let the harness resolve staffing. ') +
      'The benchmark attaches the exact objective, context, method and check by step id, so do not copy the records into your calls.',
    ...cases.map((c, i) => `${steps[i]} ${c.name}. ${c.objective}\n${c.handoff}`),
    'End the turn to wait. The benchmark evaluates each result independently. Do not poll, retry or answer the cases yourself.'
  ].join('\n')

  // Only identifiers from the hard-coded fixture can reach the output.
  const note = (model, effort, reported) => {
    check(allowed.has(model) && ['low', 'medium', 'high'].includes(effort), 'unexpected-worker-envelope')
    check(!reported || reported === model, 'worker-model-redirected')
    check(wires.length < workerTurns, 'too-many-worker-turns')
    wires.push({ model, effort, ...(reported ? { confirmedModel: reported } : {}) })
  }
  return {
    models, allowed, prompt,
    connection: { connection: provider === 'claude' ? 'anthropic' : 'openai', adapter: provider,
      tierModels: models, models: [...allowed] },
    setup(project) {
      project.roles[0].effort = leadEffort
      const checker = project.roles[1]
      Object.assign(checker, { model: models.deep, tier: 'deep', effort: 'high', staffing: { mode: 'auto' },
        prompt: 'Apply the supplied method to the records in your assignment. No tools. Return exactly the requested one-line JSON object without Markdown, explanation or extra keys.' })
      Object.assign(project, { maxAgentsPerRun: projectSlots, staffing: 'auto', maxAutoContinues: 5,
        staffingGoal: ['speed', 'cost'].includes(trial) ? trial : 'balanced' })
      return project
    },
    bind(ctx) {
      // No injection, call rewriting or scripted acceptance in a goal run.
      if (goalOnly) return
      const loop = ctx.sessionLoop
      const command = loop.command.bind(loop)
      loop.guide = async () => 'REFUSED: this controlled comparison accepts one fixed input per worker.'
      // A lead can choose to sequence even independent cases. Record the
      // evaluator's check before releasing a waiting comparison. A failed
      // output is retired and remains a failure in the measurements.
      assessWorker = (item, passed) => {
        const id = item.id + '.' + item.revision
        const result = command({ action: passed ? 'accept' : 'retire', id, evidence: passed
          ? 'The independently calculated JSON and the worker output match.'
          : 'The independent JSON check failed. Record the miss and end this benchmark case.' })
        if (result.startsWith('REFUSED')) return false
        return true
      }
      loop.command = input => {
        if (['status', 'models'].includes(input.action)) return command(input)
        if (input.action !== 'prepare') return 'REFUSED: the independent evaluator owns the checks. Prepare all three, then end this turn.'
        const index = steps.indexOf(input.step)
        if (index < 0 || picks.has(input.step)) return 'REFUSED: choose a fresh step p1, p2 or p3.'
        const { objective, name, handoff, method, check: success } = cases[index]
        const requested = { tier: input.tier, effort: input.effort, model: input.model, complexity: input.complexity }
        const fixed = arms[trial]
        const reply = command({ action: 'prepare', role: 'checker', step: input.step,
          name, objective, method, handoff, check: success, ...(fixed ?? requested) })
        if (!reply.startsWith('REFUSED')) picks.set(input.step, {
          complexity: ['simple','standard','complex','critical'].includes(input.complexity) ? input.complexity : null,
          tier: ['fast','everyday','deep','top'].includes(input.tier) ? input.tier : null,
          effort: ['low','medium','high','xhigh','max'].includes(input.effort) ? input.effort : null
        })
        return reply
      }
    },
    claude(ctx, opts) {
      if (ctx.bridgedChild) note(opts.model, opts.effort)
      else {
        check(opts.model === model, 'unexpected-lead-model')
        check(opts.effort === leadEffort, 'unexpected-lead-effort')
      }
    },
    codexThread(params, result) {
      const id = result?.thread?.id
      check(id && allowed.has(params.model), 'unexpected-thread-model')
      const root = threads.size === 0
      const reported = result.model ?? result.thread.model
      check(!reported || reported === params.model, 'thread-model-redirected')
      if (root) check(params.model === model, 'unexpected-lead-model')
      threads.set(id, { requested: params.model, reported, root })
    },
    codexTurn(params) {
      const thread = threads.get(params.threadId)
      check(thread, 'unknown-thread')
      if (thread.root) {
        check((params.model ?? thread.requested) === model, 'unexpected-lead-model')
        // Codex retains a turn/start effort for subsequent turns. A new
        // thread must set it explicitly. A late change still fails closed.
        const effort = params.effort === undefined ? thread.effort : params.effort
        check(effort === leadEffort, 'unexpected-lead-effort')
        thread.effort = effort
      }
      if (!thread.root) {
        check(!thread.sent, 'repeated-worker-turn')
        note(params.model ?? thread.requested, params.effort, thread.reported)
        thread.sent = true
      }
    },
    assess(record) {
      const specialists = record?.sessionLoop?.specialists ?? []
      if (goalOnly) {
        telemetry.planSteps = record?.plan?.steps?.length ?? 0
        telemetry.checkPrompted = record?.transcript?.some(e =>
          (e.block.kind === 'tool_result' && e.block.content.includes('This plan has no recorded check')) ||
          (e.block.kind === 'system' && e.block.text.includes('Checking an unverified answer'))) ?? false
        if (specialists.some(s => s.waitingOn.length && specialists.some(a => a.phase === 'running'))) telemetry.waitingDraft = true
        if (!record || !['idle', 'finished'].includes(record.summary.status) ||
            specialists.some(s => !['accepted', 'retired'].includes(s.phase))) return false
        const answers = record.transcript.filter(e => e.agentId === 'root' && e.block.kind === 'text').map(e => e.block.text)
        const reply = answers.at(-1)?.trim() ?? ''
        let fields
        try { fields = JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1)) } catch { /* no structured reply */ }
        if (!fields && record.plan?.status !== 'done') return false
        telemetry.answerChecks = cases.map((c, i) => c.verify(JSON.stringify(fields?.[String.fromCharCode(65 + i)])))
        // Distinguish a missing case from a wrong answer without saving any
        // free-text provider content, records or user account identifiers.
        telemetry.present = cases.map((_, i) => Object.hasOwn(fields ?? {}, String.fromCharCode(65 + i)))
        telemetry.planCompleted = record.plan?.status === 'done'
        telemetry.accepted = specialists.filter(s => s.phase === 'accepted').length
        telemetry.attempts = specialists.reduce((n, s) => n + s.attempts, 0)
        telemetry.retired = specialists.filter(s => s.phase === 'retired').length
        telemetry.grades = specialists.filter(s => s.agentId).map(item => {
          const agent = record.agents[item.agentId]
          const row = record.staffing?.assignments.find(a => a.agentId === item.agentId)
          const observed = agent?.usage?.models?.find(m => m.tokens?.output > 0)?.model ?? agent?.model
          const values = agent?.result?.match(/\{[^{}]*\}/g) ?? []
          return { complexity: item.complexity, tier: row?.tier, effort: row?.effort, model: allowed.has(observed) ? observed : 'unknown',
            checkMatches: cases.filter(c => values.some(c.verify)).map(c => c.level),
            matched: !!row && row.model === observed && wires.some(w => w.model === observed && w.effort === row.effort) }
        })
        return !!fields
      }
      const grades = []
      for (const item of specialists) {
        if (!item.agentId || !['checking','accepted','retired'].includes(item.phase)) continue
        const agent = record.agents[item.agentId]
        const row = record.staffing?.assignments.find(a => a.agentId === item.agentId)
        const c = cases[steps.indexOf(item.stepId)]
        if (!agent || !row || !c || !agent.endedAt) continue
        const passed = c.verify(agent.result)
        const correctFields = passed || c.verify(agent.result?.match(/\{[^{}]*\}/)?.[0])
        if (!evaluated.has(item.id) && item.phase === 'checking' && assessWorker?.(item, passed)) evaluated.add(item.id)
        const observed = agent.usage?.models?.find(m => m.tokens?.output > 0)?.model ?? agent.model
        const wire = wires[specialists.filter(v => v.agentId).findIndex(v => v.id === item.id)]
        grades.push({
          level: c.level, leadPick: picks.get(item.stepId), tier: row.tier, effort: row.effort,
          model: allowed.has(observed) ? observed : 'unknown', passed, correctFields,
          matched: !!wire && wire.model === observed && wire.model === row.model && wire.effort === row.effort &&
            (!arms[trial] || (row.tier === arms[trial].tier && row.effort === arms[trial].effort)),
          input: agent.inputTokens, output: agent.outputTokens, cacheRead: agent.usage?.tokens?.cacheRead ?? 0,
          wallMs: agent.endedAt - agent.startedAt, costUsd: agent.usage?.costUsd ?? null, retries: agent.usage?.retries ?? 0
        })
      }
      telemetry.grades = grades
      return grades.length === 3
    }
  }
}
