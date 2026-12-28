import { fieldChecks, gradeDeliverable, liveCase, readDeliverable, sections, wireFormat } from './live-cases.mjs'
import { comparableEvidence, countSpecialistCalls, evidenceAgreement, reviewerSections } from './handoff.mjs'
import { holdoutCase } from './holdout.mjs'
import { adaptiveRoutes, higherLeadTiers } from './lead-profile.mjs'
import { transferCase } from './transfer.mjs'

const efforts = ['low', 'medium', 'high']
const limits = { workerStarts: 5, workerTurns: 6, workerThreadTurns: 2, leadTurns: 12, toolCalls: 44,
  claudeWorkerTurns: 4, claudeLeadTurns: 28 }
const active = new Set(['starting', 'running'])
const knownTypes = ['simple', 'standard', 'complex', 'critical']
const knownTiers = ['fast', 'everyday', 'deep', 'top']
const knownSources = ['orchestrator', 'profile', 'role', 'clamped', 'plan-guard', 'escalated']
const knownRankReasons = ['deadline', 'focus', 'uncertainty', 'unlock', 'waiting', 'plan-order']
const knownAdjustments = ['conflict', 'narrowed', 'revised', 'retry', 'verified']
const oneOf = (value, values) => values.includes(value) ? value : null
const validTime = value => Number.isSafeInteger(value) && value >= 0
const verified = (result, section) => result[section] === 'verified'
const span = (from, to) => validTime(from) && validTime(to) ? Math.max(0, to - from) : null

function readWorkerAnswer(text) {
  if (typeof text !== 'string' || !text.trim()) return { format: 'absent' }
  if (text.length > 24_000) return { format: 'oversize' }
  const named = readDeliverable(text)
  if (named) return { format: 'named-json', value: named }
  const clean = text.trim()
  const frame = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(clean)?.[1] ?? clean
  let part
  try { part = JSON.parse(frame) } catch {
    return { format: frame.startsWith('{') || frame.startsWith('[') ? 'invalid-json' : 'unstructured' }
  }
  if (Array.isArray(part) && part.every(id => typeof id === 'string')) {
    return { format: 'section-json', value: { selected: part } }
  }
  if (part && typeof part === 'object' && !Array.isArray(part)) {
    const keys = Object.keys(part)
    if (keys.length === 3 && ['A', 'B', 'denied'].every(key => Object.hasOwn(part, key) && validTime(part[key]))) {
      return { format: 'section-json', value: { balances: part } }
    }
    if (keys.length === 2 && Object.hasOwn(part, 'name') && Object.hasOwn(part, 'minimum') &&
        typeof part.name === 'string' && validTime(part.minimum)) {
      return { format: 'section-json', value: { policy: part } }
    }
  }
  return { format: 'unrecognized-json' }
}

function workerAnswer(agent, reply) {
  if (reply?.blocks.length) {
    const last = readWorkerAnswer(reply.blocks.at(-1))
    // A single response can be split into multiple text blocks. Reassemble
    // blocks from this worker's latest input boundary, never another agent's.
    const joined = !last.value && reply.blocks.length > 1 ? readWorkerAnswer(reply.blocks.join('\n')) : undefined
    return { ...(joined?.value ? joined : last), source: 'transcript' }
  }
  if (reply?.inputs > 1) return { format: 'absent', source: 'none' }
  if (agent?.result?.trim()) return { ...readWorkerAnswer(agent.result), source: 'result' }
  if (agent?.lastText?.trim()) return { ...readWorkerAnswer(agent.lastText), source: 'last-text' }
  return { format: 'absent', source: 'none' }
}

export function validateAdaptiveOptions(values, check) {
  const variant = values.get('--adaptive-trial')
  check(variant !== undefined || !values.has('--holdout'), 'holdout-requires-adaptive-trial')
  check(variant !== undefined || !values.has('--transfer'), 'transfer-requires-adaptive-trial')
  check(variant !== undefined || !values.has('--lead-tier'), 'lead-tier-requires-adaptive-trial')
  if (variant === undefined) return undefined
  check(['stable', 'change'].includes(variant), 'invalid-adaptive-variant')
  check(!values.has('--lead-tier') || higherLeadTiers.includes(values.get('--lead-tier')), 'invalid-adaptive-lead-tier')
  check(!values.has('--holdout') || !values.has('--transfer'), 'choose-one-adaptive-cohort')
  check(!['--objective', '--tier-trial', '--goal-retry', '--map-trial', '--map-dry-run', '--revision', '--explicit-values']
    .some(flag => values.has(flag)), 'choose-one-live-test')
  return variant
}

export function createLiveAdaptiveTrial({
  kind, provider, model, adaptive: variant, holdout = false, transfer = false, leadEffort = 'low', leadTier = 'fast'
}, telemetry, check, normalize = id => id) {
  const tierModels = Object.hasOwn(adaptiveRoutes, provider) ? adaptiveRoutes[provider] : undefined
  const strongerLead = higherLeadTiers.includes(leadTier)
  check(tierModels && (leadTier === 'fast' || strongerLead) && tierModels[leadTier] === model && efforts.includes(leadEffort),
    'invalid-adaptive-route')
  check(!holdout || !transfer, 'choose-one-adaptive-cohort')
  const allowed = new Set(Object.values(tierModels))
  const fixture = transfer ? transferCase(kind, variant) : holdout ? holdoutCase(kind, variant) : liveCase(kind, variant)
  const workers = new Map()
  const attempts = []
  const nativeReservations = new Map()
  const threads = new Map()
  const blocked = new Map()
  const specialistCalls = countSpecialistCalls(limits.toolCalls)
  let startAt
  let updateAt
  let updateBoundary
  let updateSent = false
  let updateRecorded = false
  let pendingNative = []
  let workerTurns = 0
  let leadTurns = 0
  let planWorkSeen = 0
  let blockedMs = 0
  let leadProcess = false
  let observedToolCalls = 0
  let leadThreadStarted = false
  let metadataChanges = 0
  const planMetadata = new Map()
  const conditional = new Set()
  const focused = new Set()
  const estimates = new Set()
  const rankedSpecialists = new Map()
  const adjustedSpecialists = new Map()
  const workerDecisions = new Map()
  const plans = new Map(), prepared = new Map()

  Object.assign(telemetry, { scenario: kind, kind, variant, holdout, model, leadEffort, limits: { ...limits }, contract: 2,
    ...(transfer ? { transfer: true } : {}),
    ...(strongerLead ? { leadTier, leadWire: 'unconfirmed', leadObservedModel: null } : {}),
    toolCalls: 0, workerStarts: 0, workerTurns: 0, userUpdates: 0, verifiedCompletion: false })

  function confirmLead(...reportedModels) {
    check(reportedModels.length > 0 && reportedModels.every(reported =>
      typeof reported === 'string' && normalize(reported) === normalize(model)), 'adaptive-lead-model-unconfirmed')
    telemetry.leadWire = 'provider-confirmed'
    telemetry.leadObservedModel = model
  }

  function checkEnvelope(worker, effectiveModel, effort, reportedModel) {
    check((worker ? allowed.has(effectiveModel) : effectiveModel === model) &&
      (worker ? efforts.includes(effort) : effort === leadEffort) &&
      (!reportedModel || reportedModel === effectiveModel), 'invalid-adaptive-model-or-effort')
    if (worker) {
      check(worker.expected === effectiveModel && worker.effort === effort, 'invalid-adaptive-worker-staffing')
      worker.effectiveModel = effectiveModel
      worker.effectiveEffort = effort
      worker.firstWireAt ??= Date.now()
      worker.wire = reportedModel ? 'provider-confirmed' : 'request-checked'
    }
  }

  function startWorker({ id, model: expected, effort, native }) {
    check(attempts.length < limits.workerStarts && (!id || !workers.has(id)) && allowed.has(expected) && efforts.includes(effort),
      'adaptive-worker-limit-or-route')
    const worker = { id, expected, effort, native, started: Date.now(), index: attempts.length,
      afterUpdate: updateRecorded || updateSent }
    attempts.push(worker)
    if (id) workers.set(id, worker)
    telemetry.workerStarts = attempts.length
    return worker
  }

  function observeLoop(loop, now) {
    if (!loop) return
    const waiting = new Set()
    const starting = []
    for (const s of loop.specialists) {
      if(!prepared.has(s.id)) prepared.set(s.id, oneOf(s.complexity,knownTypes))
      if (s.conditional) conditional.add(s.id)
      if (knownRankReasons.includes(s.priorityReason)) rankedSpecialists.set(s.id, s.priorityReason)
      if (knownAdjustments.includes(s.adjustment)) adjustedSpecialists.set(s.id, s.adjustment)
      const ids = s.workers ?? (s.agentId ? [s.agentId] : [])
      const reservation = nativeReservations.get(s.id)
      if (reservation && !reservation.id && s.agentId && s.revision === reservation.native.revision &&
          s.attempts === reservation.native.attempts + 1 && ids.length === reservation.native.priorWorkers + 1 &&
          ids.at(-1) === s.agentId) {
        check(!workers.has(s.agentId), 'adaptive-native-worker-identity-conflict')
        reservation.id = s.agentId
        workers.set(s.agentId, reservation)
      }
      if (s.phase === 'starting' && s.role === 'checker' && !s.waitingOn.length && !s.conditional) {
        starting.push({ id: s.id, revision: s.revision, attempts: s.attempts, priorWorkers: ids.length, model: s.model, effort: s.effort })
      }
      for (const id of ids) {
        if (workerDecisions.has(id)) continue
        const binding=plans.get(s.stepId)
        workerDecisions.set(id, { complexity: oneOf(s.complexity, knownTypes),
          initialLevel: prepared.get(s.id),
          planPin: !!(binding?.tier || binding?.effort),
          tierRequested:oneOf(s.requested?.tier,knownTiers),
          effortRequested:oneOf(s.requested?.effort,efforts),
          stepBound:!!s.stepId,
          priorityReason: oneOf(s.priorityReason, knownRankReasons), adjustment: oneOf(s.adjustment, knownAdjustments) })
      }
      if (!s.waitingOn.length || s.phase === 'retired' || s.phase === 'accepted') continue
      waiting.add(s.id)
      if (!blocked.has(s.id)) blocked.set(s.id, now)
    }
    pendingNative = starting
    for (const [id, since] of blocked) {
      if (waiting.has(id)) continue
      blockedMs += span(since, now)
      blocked.delete(id)
    }
  }

  // A model from the allowed catalog can still be wrong for this worker.
  // Latch any mismatch even if the final aggregate only shows the last call.
  function checkWorkerUsage(agent) {
    const worker = workers.get(agent?.id)
    if (!worker) return false
    const usage = (agent.usage?.models ?? []).filter(m => m.tokens?.output > 0)
    if ((agent.outputTokens > 0 && agent.model && normalize(agent.model) !== normalize(worker.expected)) ||
        usage.some(m => normalize(m.model) !== normalize(worker.expected))) worker.usageMismatch = true
    return !worker.usageMismatch
  }

  function snapshot(record, now = Date.now(), settled = false) {
    const specialists = record?.sessionLoop?.specialists ?? []
    const itemsByWorker = new Map(specialists.flatMap(s => (s.workers ?? (s.agentId ? [s.agentId] : [])).map(id => [id, s])))
    const staffing = record?.staffing?.assignments ?? []
    const transcript = record?.transcript ?? []
    const workerReplies = new Map()
    for (const entry of transcript) {
      if (!workers.has(entry.agentId)) continue
      const reply = workerReplies.get(entry.agentId) ?? { inputs: 0, blocks: [] }
      if (entry.block.kind === 'user') {
        reply.inputs++
        reply.blocks = []
      }
      if (entry.block.kind === 'text' && entry.source !== 'harness' && entry.block.text.trim()) {
        reply.blocks = [...reply.blocks.slice(-5), entry.block.text]
      }
      workerReplies.set(entry.agentId, reply)
    }
    const grades = []
    let firstUseful
    let firstSource
    let firstCorrectWorkerAt
    const firstBySection = new Map()
    const accepted = new Map()
    const acceptedEvidence = new Map(reviewerSections.map(section => [section, []]))
    for (const worker of attempts) {
      const { id } = worker
      const agent = record?.agents[id]
      const item = itemsByWorker.get(id)
      const decision = workerDecisions.get(id)
      const row = id ? staffing.findLast(entry => entry.agentId === id) : undefined
      const answer = workerAnswer(agent, workerReplies.get(id))
      const checks = gradeDeliverable(answer.value, fixture.gold)
      const oldChecks = gradeDeliverable(answer.value, fixture.draft)
      const isAccepted = item?.phase === 'accepted' && item.agentId === id
      const verifiedSections = sections.filter(section => verified(checks, section))
      const superseded = variant === 'change' && reviewerSections.some(section => verified(oldChecks, section) && !verified(checks, section))
      const hasOutcome = agent?.state === 'done' && validTime(agent.endedAt)
      const endedAt = hasOutcome ? agent.endedAt : undefined
      const when = endedAt === undefined ? null : span(startAt, endedAt)
      if (when !== null && verifiedSections.length) {
        firstCorrectWorkerAt = Math.min(firstCorrectWorkerAt ?? endedAt, endedAt)
        if (firstUseful === undefined || when < firstUseful) {
          firstUseful = when
          firstSource = 'reviewer'
        }
      }
      const acceptedFresh = isAccepted && (variant === 'stable' || worker.afterUpdate)
      for (const section of reviewerSections) {
        if (!hasOutcome) continue
        if (acceptedFresh) {
          const evidence = comparableEvidence(answer.value?.[section], section)
          if (evidence !== undefined) acceptedEvidence.get(section).push(evidence)
        }
        if (!verified(checks, section)) continue
        const current = firstBySection.get(section)
        if (worker.afterUpdate && (!current || worker.index < current.index)) firstBySection.set(section, worker)
        if (acceptedFresh) {
          const candidates = accepted.get(section) ?? new Set()
          candidates.add(id)
          accepted.set(section, candidates)
        }
      }
      if (agent) checkWorkerUsage({ ...agent, id })
      const billed = [...new Set((agent?.usage?.models ?? []).filter(entry => entry.tokens?.output > 0)
        .map(m => normalize(m.model)).filter(m => allowed.has(m)))]
      grades.push({
        phase: worker.afterUpdate ? 'after-update' : 'before-update',
        startMs: span(startAt, worker.started), firstWireMs: span(startAt, worker.firstWireAt), wallMs: span(worker.started, endedAt),
        status: oneOf(agent?.state, ['done', 'error']) ?? 'incomplete',
        route: worker.native ? 'native' : 'bridged',
        model: worker.effectiveModel ?? null, effort: worker.effectiveEffort ?? null, wire: worker.wire ?? 'unconfirmed',
        reservedModel: worker.expected, reservedEffort: worker.effort,
        observedModel: billed.length === 1 ? billed[0] : null,
        observedModels: billed, usageMismatch: !!worker.usageMismatch,
        estimatedCostUsd: !agent?.usage?.costPartial && Number.isFinite(agent?.usage?.costUsd) && agent.usage.costUsd >= 0
          ? Number(agent.usage.costUsd.toFixed(6)) : null,
        complexity: decision?.complexity ?? null, tier: oneOf(row?.tier, knownTiers),
        priorityReason: decision?.priorityReason ?? null, adjustment: decision?.adjustment ?? null,
        staffingSource: oneOf(row?.source, knownSources),
        initialLevel: decision?.initialLevel, planPin:decision?.planPin, stepBound:decision?.stepBound,
        tierRequested:decision?.tierRequested, effortRequested:decision?.effortRequested,
        staffingMatches: !worker.usageMismatch && typeof row?.model === 'string' &&
          normalize(row.model) === normalize(worker.effectiveModel) && row.effort === worker.effectiveEffort,
        answerSource: answer.source, answerFormat: answer.format, checks, accepted: isAccepted, superseded,
        fieldChecks: fieldChecks(answer.value,fixture.gold,fixture.draft)
      })
    }
    const beforeUpdate = updateBoundary?.count ?? transcript.length
    const replies = []
    for (const [index, entry] of transcript.entries()) {
      if (entry.agentId !== 'root' || entry.block.kind !== 'text') continue
      const afterUpdate = updateAt !== undefined && index >= beforeUpdate
      if (afterUpdate) replies.push(entry)
      const answer = gradeDeliverable(readDeliverable(entry.block.text), fixture.gold)
      const usable = (afterUpdate ? sections : ['health']).some(section => verified(answer, section))
      const when = span(startAt, entry.at)
      if (usable && when !== null && (firstUseful === undefined || when < firstUseful)) {
        firstUseful = when
        firstSource = 'lead'
      }
    }
    const reply = readDeliverable(replies.at(-1)?.block.text)
    const answerChecks = gradeDeliverable(reply, fixture.gold)
    const independentChecks = [...(accepted.get('selected') ?? [])]
      .some(a => [...(accepted.get('balances') ?? [])].some(b => b !== a))
    const planCompleted = record?.plan?.status === 'done'
    const deliverableVerified = updateSent && sections.every(section => verified(answerChecks, section))
    const usageMismatches = attempts.filter(a => a.usageMismatch).length
    const verifiedCompletion = deliverableVerified && independentChecks && !usageMismatches
    const ranked = [...firstBySection.entries()].sort((a, b) => a[1].index - b[1].index)
    const firstTarget = ranked.length && (ranked.length === 1 || ranked[0][1].index !== ranked[1][1].index) ? ranked[0][0] : null
    const waitingMs = blockedMs + [...blocked.values()].reduce((sum, since) => sum + span(since, now), 0)
    const retryCount = specialists.reduce((n, s) => n + Math.max(0, s.attempts - 1), 0)
    const elapsedMs = span(startAt, now)
    const finalAt = replies.at(-1)?.at
    const evidence = Object.fromEntries(reviewerSections.map(section => {
      const answers = acceptedEvidence.get(section)
      return [section, { comparableAccepted: answers.length, correctAccepted: accepted.get(section)?.size ?? 0,
        final: evidenceAgreement(reply, section, answers) }]
    }))
    const handoff = {
      version: 1,
      timing: {
        firstWorkerLaunchMs: grades[0]?.startMs ?? null,
        firstWorkerRequestMs: span(startAt, Math.min(...attempts.map(worker => worker.firstWireAt ?? Infinity))),
        firstCorrectResultMs: firstUseful ?? null,
        firstCorrectWorkerResultMs: span(startAt, firstCorrectWorkerAt),
        firstCorrectWorkerToFinalMs: finalAt >= firstCorrectWorkerAt ? span(firstCorrectWorkerAt, finalAt) : null,
        firstCorrectResultToSettlementMs: settled && elapsedMs !== null && firstUseful !== undefined && elapsedMs >= firstUseful
          ? elapsedMs - firstUseful : null
      },
      calls: specialistCalls.metrics(firstCorrectWorkerAt),
      staffingEscalations: grades.filter(grade => grade.staffingSource === 'escalated').length,
      evidence,
      distinctReviewers: independentChecks,
      verifiedCompletion,
      alignedCompletion: verifiedCompletion && reviewerSections.every(section => evidence[section].final === 'agrees')
    }
    Object.assign(telemetry, {
      elapsedMs, firstVerifiedMs: firstUseful ?? null, firstVerifiedSource: firstSource ?? null, handoff,
      updateMs: span(startAt, updateAt), userUpdates: updateSent ? 1 : 0,
      updateAttempted: updateAt !== undefined,
      rank: { timeSensitiveSection: fixture.first, firstVerifiedAssignmentStartedAfterUpdate: firstTarget,
        matched: firstTarget === null ? null : firstTarget === fixture.first,
        comparable: ranked.length === 2 && firstTarget !== null,
        activeWhenUpdated: updateBoundary?.activeWorkers ?? null, waitingMs },
      grades, answerChecks, independentChecks, planCompleted, deliverableVerified, verifiedCompletion, usageMismatches,
      fields:fieldChecks(reply,fixture.gold,fixture.draft),
      scheduling: { conditions:conditional.size, focused:focused.size, estimates:[...estimates].sort() },
      workerStarts: attempts.length, workerTurns: provider === 'codex' ? workerTurns : null,
      leadTurns: provider === 'codex' ? leadTurns : null,
      specialistAttempts: specialists.reduce((n, s) => n + s.attempts, 0),
      accepted: specialists.filter(s => s.phase === 'accepted').length,
      retired: specialists.filter(s => s.phase === 'retired').length,
      acceptedSuperseded: grades.filter(g => g.accepted && g.superseded).length,
      supersededAttempts: grades.filter(g => g.superseded).length,
      unverifiedAttempts: grades.filter(g => g.status !== 'done' || !sections.some(section => verified(g.checks, section))).length,
      distinctVerifiedSections: sections.filter(section => grades.some(g => g.status === 'done' && verified(g.checks, section))).length,
      draftsRetired: specialists.filter(s => s.phase === 'retired' && s.attempts === 0).length,
      retries: retryCount, planWorkMetadataSeen: planWorkSeen, planWorkMetadataChanges: metadataChanges,
      rankReasons: Object.fromEntries(knownRankReasons.map(value => [value, [...rankedSpecialists.values()].filter(v => v === value).length])),
      staffingAdjustments: Object.fromEntries(knownAdjustments.map(value => [value, [...adjustedSpecialists.values()].filter(v => v === value).length])),
      costPerVerifiedOutcomeUsd: verifiedCompletion ? telemetry.estimatedCostUsd ?? null : null
    })
  }

  return {
    allowed, prompt: fixture.prompt, update: fixture.update, limits, strongerLead, confirmLead,
    checkLeadConfirmation() {
      check(!strongerLead || telemetry.leadWire === 'provider-confirmed', 'adaptive-lead-model-unconfirmed')
    },
    connection: { connection: provider === 'claude' ? 'anthropic' : 'openai', adapter: provider,
      tierModels, models: [...allowed] },
    setup(project) {
      const [lead, checker] = project.roles
      Object.assign(lead, { effort: leadEffort, prompt: 'Own the supplied outcome and coordinate the checks. Use the supplied synthetic data and authorized team harness only.' })
      Object.assign(checker, { model: tierModels.deep, tier: 'deep', effort: 'high', staffing: { mode: 'auto' },
        prompt: 'Use only assigned inline data. Use no tools. Independently check your section. Return one JSON object keyed by your assigned section. State if the inputs are insufficient. ' + wireFormat })
      return Object.assign(project, { staffing: 'auto', maxAgentsPerRun: limits.workerStarts,
        maxConcurrentSubagents: 1, maxAutoContinues: 7 })
    },
    markStarted(now = Date.now()) { startAt = now },
    beginUpdate(record, now = Date.now()) {
      check(updateAt === undefined, 'adaptive-update-already-sent')
      updateAt = now
      updateBoundary = { count: record.transcript.length,
        activeWorkers: record.sessionLoop?.specialists.filter(s => active.has(s.phase)).length ?? 0 }
      snapshot(record, now)
    },
    markUpdateSent() { updateSent = true },
    bindContext(ctx) {
      if (!ctx.bridgedChild) return
      const id = ctx.bridgedChild.agentId
      const [role] = ctx.roles
      startWorker({ id, model: role.model, effort: role.effort })
    },
    claude(ctx, options) {
      const id = ctx.bridgedChild?.agentId
      check(!id ? !leadProcess : workers.has(id) && !workers.get(id).wire, 'adaptive-claude-process-limit')
      if (!id) leadProcess = true
      checkEnvelope(workers.get(id), options.model, options.effort)
    },
    codexThread(params) {
      if (!leadThreadStarted) {
        check(params.model === model, 'adaptive-codex-lead-model')
        leadThreadStarted = true
        return
      }
      const bridged = attempts.find(worker => !worker.native && !worker.thread)
      if (bridged) {
        check(bridged.expected === params.model, 'adaptive-codex-bridge-model')
        bridged.thread = true
        return bridged
      }
      const [native] = pendingNative
      const prior = native && nativeReservations.get(native.id)
      check(pendingNative.length === 1 && native.model === params.model &&
        (!prior || prior.native.revision !== native.revision || prior.native.attempts !== native.attempts),
        'adaptive-codex-thread-limit-or-route')
      const worker = startWorker({ model: native.model, effort: native.effort, native })
      nativeReservations.set(native.id, worker)
      return worker
    },
    codexThreadStarted(worker, params, result) {
      const threadId = result?.thread?.id
      const reported = result?.model ?? result?.thread?.model
      check(typeof threadId === 'string' && !threads.has(threadId) && (!reported || reported === params.model),
        'invalid-adaptive-thread-response')
      if (strongerLead && !worker) confirmLead(...[result?.model, result?.thread?.model].filter(value => value !== undefined))
      threads.set(threadId, { worker, model: params.model, reported, turns: 0 })
    },
    codexTurn(params, method) {
      const thread = threads.get(params.threadId)
      check(thread && !('sandboxPolicy' in params) && !('approvalPolicy' in params), 'invalid-adaptive-turn-policy')
      check(thread.turns > 0 || method === 'turn/start', 'invalid-adaptive-turn-order')
      const worker = thread.worker
      if (worker?.native && !thread.turns) {
        check(pendingNative.some(current => current.id === worker.native.id && current.revision === worker.native.revision &&
          current.attempts === worker.native.attempts && current.model === worker.expected && current.effort === worker.effort),
        'adaptive-native-worker-no-longer-reserved')
      }
      thread.turns++
      if (worker) {
        telemetry.workerTurns = ++workerTurns
        check(workerTurns <= limits.workerTurns && thread.turns <= limits.workerThreadTurns, 'adaptive-worker-turn-limit')
      } else {
        telemetry.leadTurns = ++leadTurns
        check(leadTurns <= limits.leadTurns, 'adaptive-lead-turn-limit')
      }
      const effort = params.effort ?? thread.effort
      checkEnvelope(worker, params.model ?? thread.model, effort, thread.reported)
      thread.effort = effort
    },
    canUseTool(worker) {
      if (worker) return false
      telemetry.toolCalls = ++observedToolCalls
      return observedToolCalls <= limits.toolCalls
    },
    codexCanUseTool(params) {
      const thread = threads.get(params?.threadId)
      return !!thread && this.canUseTool(!!thread.worker)
    },
    ownsWorker(id) { return workers.has(id) },
    checkWorkerUsage,
    observeTool: specialistCalls.observe,
    observe(event) {
      if (event.type === 'run.loop') observeLoop(event.loop, Date.now())
      if (updateAt !== undefined && event.type === 'transcript' && event.entry.agentId === 'root' &&
          event.entry.block.kind === 'user' && event.entry.block.text === fixture.update) updateRecorded = true
      if (event.type !== 'plan.updated') return
      plans.clear()
      for (const step of event.plan.steps) plans.set(step.id,{ tier:!!step.staff?.tier,effort:!!step.staff?.effort })
      const present = event.plan.steps.filter(step => step.work)
      planWorkSeen = Math.max(planWorkSeen, present.length)
      for (const step of present) {
        if (step.work.focus) focused.add(step.id)
        for(const field of ['focus','minutes','dueAt','complexity','impact','evidence']) if(step.work[field]!==undefined) estimates.add(field)
        const current = JSON.stringify(step.work)
        if (planMetadata.has(step.id) && current !== planMetadata.get(step.id)) metadataChanges++
        planMetadata.set(step.id, current)
      }
    },
    snapshot
  }
}
