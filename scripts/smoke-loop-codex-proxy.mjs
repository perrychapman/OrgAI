// Offline SessionLoop adaptive staffing check. Run with node scripts/smoke-loop-codex-proxy.mjs.
// Add --capped to verify that an everyday/medium worker ceiling constrains reassessed critical work.
// The bundled app-server sends real Responses requests through OrgAI's proxy relay to a finite local fixture.
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createJiti } from 'jiti'
import { holdFirstReport } from './lib/loop-bench/delayed-report.mjs'

const proxyId = 'offline-staffing-proxy'
const fakeToken = 'offline-codex-fixture-token'
const gatewayPath = '/ai-gateway/mlflow/v1'
const prematureEvidence = 'PREMATURE FIXTURE CHECK'
const models = {
  fast: 'fixture.services.lookup_v7', everyday: 'fixture.services.coordinator_v4', deep: 'fixture.services.analysis_v9'
}
const capped = process.argv.length === 3 && process.argv[2] === '--capped'
const workerLimit = capped ? { tier: 'everyday', effort: 'medium' } : { tier: 'deep', effort: 'high' }
const assignments = [
  { step: 'p1', name: 'First check', complexity: 'simple', tier: 'fast', effort: 'low', marker: 'OFFLINE-FIRST-CHECK', result: 'CHECK 17' },
  { step: 'p2', name: 'Second check', complexity: 'critical', ...workerLimit, marker: 'OFFLINE-SECOND-CHECK', result: 'CHECK 26' }
]
const tools = new Set(['set_plan', 'project_map', 'specialist', 'orgai_update_plan', 'complete_plan'])
const mapRoleTools = ['Read', 'Glob', 'Grep']
const sourceFile = 'loop-total.ts'
const sourceLine = 'export const LOOPBACK_TOTAL = 17'
const procedure = ['trace', 'verify']
const procedureText = 'Trace dependencies → Verify the result.'
const observations = { stage: 'setup', workerLimit, requests: 0, rootRequests: 0, workers: [],
  mapLookup: false, invalidRefRejected: false, transcriptRedacted: false }
const jiti = createJiti(import.meta.url, { fsCache: false, alias: { '@shared': fileURLToPath(new URL('../src/shared', import.meta.url)) } })
const load = (path) => jiti.import(fileURLToPath(new URL('../src/main/' + path, import.meta.url)))

class Failure extends Error {}

function check(condition, code) {
  if (!condition) throw new Failure(code)
}

async function bundledBinary() {
  const { CODEX_PINNED_VERSION, codexPlatformPackage, codexVersion } = await load('runtime/codexBinary.ts')
  const require = createRequire(import.meta.url)
  const { platform, arch } = process
  const target = codexPlatformPackage(platform, arch)
  check(target, 'unsupported-bundled-binary-platform')
  const wrapper = require.resolve('@openai/codex/package.json')
  check(require(wrapper).version === CODEX_PINNED_VERSION, 'bundled-wrapper-pin-mismatch')
  const requireNative = createRequire(wrapper)
  const manifest = requireNative.resolve(`${target.pkg}/package.json`)
  check(requireNative(manifest).version === `${CODEX_PINNED_VERSION}-${platform}-${arch}`, 'bundled-platform-pin-mismatch')
  const binary = { path: join(dirname(manifest), 'vendor', target.triple, 'bin', platform === 'win32' ? 'codex.exe' : 'codex') }
  check(await codexVersion(binary) === CODEX_PINNED_VERSION, 'bundled-binary-version-mismatch')
  observations.codexVersion = CODEX_PINNED_VERSION
  return binary
}

async function readResponsesBody(request) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    check(size <= 512 * 1024, 'responses-request-too-large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function respond(response, serial, item) {
  const completed = {
    id: 'offline-response-' + serial, object: 'response', status: 'completed', output: [item],
    usage: { input_tokens: 7, output_tokens: 3, total_tokens: 10 }
  }
  const events = [
    { type: 'response.created', response: { ...completed, status: 'in_progress', output: [] } },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: completed }
  ]
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  response.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
}

function message(serial, text) {
  return { id: 'msg-' + serial, type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }
}

function toolCall(serial, body, name, args) {
  check(body.tools?.some(item => item.type === 'function' && item.name === name), 'expected-root-tool-missing-on-wire')
  return {
    id: 'fc-' + serial, call_id: 'call-' + serial, type: 'function_call',
    name, arguments: JSON.stringify(args)
  }
}

function toolResult(body, id) {
  const item = body.input?.find(item => item.type === 'function_call_output' && item.call_id === id)
  check(item, 'missing-responses-tool-result')
  return typeof item.output === 'string' ? item.output : item.output?.map(part => part.text ?? '').join('') ?? ''
}

function includesUserText(body, text) {
  return body.input?.some(item => item.role === 'user' &&
    item.content?.some(part => typeof part.text === 'string' && part.text.includes(text)))
}

function prepare(call, item, ref) {
  return call('specialist', {
    action: 'prepare', name: item.name, role: 'checker', step: item.step,
    objective: `Check the total marked ${item.marker}.`, complexity: 'simple',
    method: 'Compute the supplied arithmetic total.', check: `Return ${item.result}.`, sources: [ref], procedure
  })
}

function verifyTranscript(record) {
  const transcript = record?.transcript ?? []
  const mapTool = 'mcp__orgai__project_map'
  const specialistTool = 'mcp__orgai__specialist'
  const uses = transcript.filter(({ block }) => block.kind === 'tool_use' && [mapTool, specialistTool].includes(block.name))
  observations.transcriptChecks = uses.map(({block}) => {
    const receipt=transcript.find(e=>e.block.kind==='tool_result' && e.block.toolUseId===block.id)
    const action=block.name===mapTool?'lookup':block.input?.action==='accept'?'accept':'prepare'
    return [action,receipt ? receipt.block.isError?'declined':'ok' : 'missing']
  })
  const actions = uses.filter(({ block }) => block.name === specialistTool).map(({ block }) => block.input?.action)
  check(uses.filter(({ block }) => block.name === mapTool).length === 1 &&
    actions.filter(action => action === 'prepare').length === assignments.length + 1 &&
    actions.filter(action => action === 'accept').length === assignments.length + 1, 'missing-persisted-tool-calls')
  const early = uses.find(({block}) => block.input?.action === 'accept')?.block
  let refusals = 0
  for (const { agentId, block } of uses) {
    const lookup = block.name === mapTool
    const input = block.input
    check(agentId === 'root' && (lookup ? JSON.stringify(input) === '{"mode":"find"}' :
      JSON.stringify(input) === '{"action":"prepare"}' ||
      (input?.action === 'accept' && /^s\d+\.\d+$/.test(input.id) && Object.keys(input).length === 2)), 'private-tool-input-persisted')
    const result = transcript.find(({ agentId, block: entry }) =>
      agentId === 'root' && entry.kind === 'tool_result' && entry.toolUseId === block.id)?.block
    if (result?.isError) refusals++
    if (block === early) {
      check(!result?.isError && result?.content === 'Waiting for the specialist.' && !result.parts, 'incorrect-waiting-receipt')
    } else {
      check(result?.content === (lookup ? 'Project map consulted.' : result?.isError ? 'Specialist request declined.' :
        'Specialist request recorded. See Plan for details.') && !result.parts, 'private-tool-result-persisted')
    }
  }
  const saved = JSON.stringify(record)
  check(refusals === 1 && !saved.includes(fakeToken) && !saved.includes(sourceLine) && !saved.includes(sourceFile) &&
    !saved.includes(prematureEvidence), 'private-source-persisted')
}

async function fixtureOutput(body, wire, serial, getRecord, state) {
  const record = getRecord()
  const candidates = assignments.filter(item => includesUserText(body, item.marker))
  check(candidates.length < 2, 'responses-worker-identity-ambiguous')
  if (candidates.length === 1) {
    const item = candidates[0]
    if (item.step === 'p2') {
      check(observations.reassessment && record?.plan?.steps.find(step => step.id === 'p1')?.status === 'done' &&
        record.sessionLoop?.specialists.find(row => row.stepId === 'p1')?.phase === 'accepted',
        'dependent-specialist-launched-before-release')
    }
    const model = Object.values(models).includes(body.model) ? body.model : 'unexpected'
    const effort = ['low', 'medium', 'high', 'xhigh'].includes(body.reasoning?.effort) ? body.reasoning.effort : 'unexpected'
    observations.workers.push({ complexity: item.complexity, model, effort })
    check(observations.workers.filter(row => row.complexity === item.complexity).length === 1, 'duplicate-worker-request')
    check(body.model === models[item.tier], 'wrong-worker-model-on-wire')
    check(body.reasoning?.effort === item.effort, 'wrong-worker-effort-on-wire')
    check(body.tools?.length === 0, 'worker-tools-on-wire')
    const brief = JSON.stringify(body.input)
    check(observations.invalidRefRejected && brief.includes(procedureText) && !wire.includes(sourceLine) && !wire.includes(sourceFile),
      'wrong-specialist-brief')
    if (item.step === assignments[0].step) await state.firstReport.hold()
    return message(serial, item.result)
  }

  const call = (name, args) => toolCall(serial, body, name, args)
  observations.rootRequests++
  check(body.model === models.everyday, 'wrong-root-model-on-wire')
  check(body.tools?.length > 0 && body.tools.every(item => item.type === 'function' && tools.has(item.name)), 'unexpected-root-tools-on-wire')
  if (observations.rootRequests === 1) {
    check(body.tools.find(tool => tool.name === 'project_map')?.parameters?.properties?.file?.type === 'string',
      'missing-responses-map-schema')
    const lookup = call('project_map', { file: sourceFile, line: 2 })
    state.lookupId = lookup.call_id
    return lookup
  }
  if (!observations.mapLookup) {
    const text = toolResult(body, state.lookupId)
    check(text.trim().startsWith('{'), 'responses-map-lookup-refused')
    const { results } = JSON.parse(text)
    check(results?.length === 1 && results[0].ref === 'm1' && results[0].file === sourceFile &&
      results[0].lines?.some(line => line.includes(sourceLine)), 'wrong-responses-map-result')
    observations.mapLookup = true
    return call('set_plan', { goal: 'Check two fixture totals', steps: [
      { title: assignments[0].name }, { title: assignments[1].name, after: ['p1'] }
    ] })
  }
  if (!state.invalidRefId) {
    const properties = body.tools.find(tool => tool.name === 'specialist')?.parameters?.properties
    check(properties?.sources?.items?.type === 'string' &&
      procedure.every(step => properties?.procedure?.items?.enum?.includes(step)), 'missing-responses-specialist-schema')
    const invalid = prepare(call, assignments[0], 'm99')
    state.invalidRefId = invalid.call_id
    return invalid
  }
  if (!observations.invalidRefRejected) {
    const refusal = toolResult(body, state.invalidRefId)
    check(/^REFUSED:/.test(refusal) && refusal.includes('m99') && refusal.includes('project_map'), 'unissued-source-accepted')
    check((record?.sessionLoop?.specialists.length ?? 0) === 0, 'unissued-source-prepared-specialist')
    observations.invalidRefRejected = true
  }
  const item = assignments.find(item => !record?.sessionLoop?.specialists.some(row => row.stepId === item.step))
  if (item) return prepare(call, item, 'm1')
  if (!observations.reassessment) {
    const pending = record.sessionLoop.specialists.find(row => row.stepId === 'p2')
    check(pending?.phase === 'preparing' && pending.attempts === 0 && pending.waitingOn?.join() === 'p1',
      'dependent-specialist-was-not-waiting')
    if (!state.baseline) {
      await state.firstReport.waitForRequest()
      check(getRecord()?.sessionLoop?.specialists.find(row => row.stepId === assignments[0].step)?.phase === 'running',
        'worker-did-not-overlap-reassessment')
      check(pending.complexity === 'simple' && pending.model === models.fast && pending.tier === 'fast' && pending.effort === 'low',
        'wrong-staffing-before-reassessment')
      state.baseline = { id: pending.id, revision: pending.revision }
      return call('orgai_update_plan', { steps: [{ id: 'p2', work: { complexity: 'critical' } }] })
    }
    const expected = assignments[1]
    check(record.plan.steps.find(step => step.id === 'p2')?.work?.complexity === 'critical' &&
      pending.id === state.baseline.id && pending.revision === state.baseline.revision && pending.adjustment === 'revised' &&
      pending.complexity === expected.complexity && pending.model === models[expected.tier] && pending.tier === expected.tier &&
      pending.effort === expected.effort, 'waiting-draft-was-not-reassessed')
    observations.reassessment = { from: 'simple', to: pending.complexity, adjustment: pending.adjustment }
  }
  const firstStep = assignments[0].step
  if (!state.activeCheck) {
    const current = getRecord()
    const worker = current?.sessionLoop?.specialists.find(row => row.stepId === firstStep)
    check(worker?.phase === 'running' && worker.attempts === 1 && worker.agentId && !current.agents[worker.agentId]?.result,
      'early-acceptance-was-not-in-flight')
    const version = `${worker.id}.${worker.revision}`
    const probe = call('specialist', { action: 'accept', id: version, evidence: prematureEvidence })
    state.activeCheck = { toolId: probe.call_id, version, agentId: worker.agentId }
    return probe
  }
  const first = record.sessionLoop.specialists.find(row => row.stepId === firstStep)
  if (!observations.inFlightRecheck) {
    const { toolId, version, agentId } = state.activeCheck
    const receipt = toolResult(body, toolId)
    check(/^WAITING\b/.test(receipt) && receipt.includes(version) && /\bnothing was accepted\b/i.test(receipt),
      'early-acceptance-did-not-wait')
    check(first?.phase === 'running' && `${first.id}.${first.revision}` === version &&
      first.agentId === agentId && first.attempts === 1, 'early-acceptance-changed-active-worker')
    observations.inFlightRecheck = true
    state.releaseAfterTurn = true
    return message(serial, 'Waiting for the local check results.')
  }
  if (state.acceptance) {
    const { toolId, version } = state.acceptance
    check(toolResult(body, toolId).startsWith(`Lead accepted ${version}.`), 'worker-result-was-not-accepted')
    delete state.acceptance
  }
  const plan = record.plan
  if (plan.steps[0].status !== 'done' && first?.phase === 'accepted') {
    return call('orgai_update_plan', { steps: [{ id: firstStep, status: 'done' }] })
  }
  const next = assignments.find(item => record.sessionLoop.specialists.some(row => row.stepId === item.step && row.phase !== 'accepted'))
  if (next) {
    const checking = record.sessionLoop.specialists.find(row => row.stepId === next.step)
    if (checking?.phase !== 'checking' || !includesUserText(body, next.result)) {
      return message(serial, 'Waiting for the local check results.')
    }
    const version = `${checking.id}.${checking.revision}`
    check(record.agents[checking.agentId]?.result === next.result && (next.step !== firstStep ||
      (version === state.activeCheck.version && checking.agentId === state.activeCheck.agentId)), 'unexpected-worker-result')
    const accepted = call('specialist', { action: 'accept', id: version, evidence: next.result })
    state.acceptance = { toolId: accepted.call_id, version }
    return accepted
  }
  if (plan.steps.some(step => step.status !== 'done')) {
    return call('orgai_update_plan', { steps: plan.steps.map(step => ({ id: step.id, status: 'done' })) })
  }
  if (plan.status === 'active') return call('complete_plan', { summary: 'The two fixture checks passed.' })
  return message(serial, 'The two fixture checks passed.')
}

function projectFor(cwd) {
  const role = (id, name, reportsTo, tier, effort) => ({
    id, slug: id, name, reportsTo, prompt: 'Use the supplied synthetic text only.', description: name,
    responsibilities: [], tools: id === 'lead' ? mapRoleTools : [], model: models[tier], tier, effort,
    canSpawn: id === 'lead', spawnable: id === 'lead' ? ['checker'] : [], position: { x: 0, y: 0 }, color: '#555555'
  })
  const now = new Date().toISOString()
  return {
    id: 'offline-codex-staffing', name: 'Offline Codex staffing', path: cwd, kind: 'code', brief: '',
    provider: { id: 'codex', connection: proxyId, label: 'Offline fixture', auth: { kind: 'apiKey' } },
    roles: [role('lead', 'Lead', null, 'everyday', 'medium'), role('checker', 'Checker', 'lead', workerLimit.tier, workerLimit.effort)],
    permissionMode: 'dontAsk',
    staffing: 'auto', staffingGoal: 'balanced', isolateWriters: false, maxAgentsPerRun: 3,
    maxSubagentDepth: 1, maxConcurrentSubagents: 1, maxAutoContinues: 5, autoContinue: true, createdAt: now, updatedAt: now
  }
}

function isolateEnvironment(scratch) {
  const system = /^(PATH|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|PATHEXT)$/i
  for (const key of Object.keys(process.env)) {
    if (!system.test(key)) delete process.env[key]
  }
  const env = {
    HOME: scratch, USERPROFILE: scratch, APPDATA: scratch, LOCALAPPDATA: scratch,
    XDG_CONFIG_HOME: scratch, XDG_DATA_HOME: scratch, XDG_CACHE_HOME: scratch,
    TEMP: scratch, TMP: scratch, TMPDIR: scratch, CODEX_HOME: join(scratch, 'codex'), CODEX_SQLITE_HOME: scratch,
    NO_PROXY: '127.0.0.1', GIT_CONFIG_NOSYSTEM: '1', RUST_LOG: 'off'
  }
  Object.assign(process.env, env)
  return env
}

async function run() {
  check(process.argv.length === 2 || capped, 'unexpected-arguments')
  const scratch = mkdtempSync(join(tmpdir(), 'orgai-codex-loopback-'))
  const env = isolateEnvironment(scratch)
  let manager
  let store
  let runId
  let verifiedRunId
  let fixture
  let rejected
  let reject
  const clients = new Set()
  const failure = new Promise((_, rejectFailure) => { reject = rejectFailure })
  void failure.catch(() => {})
  const fail = (code) => {
    rejected ??= new Failure(code)
    reject(rejected)
  }
  const stopOnSignal = () => fail('interrupted')
  const timer = setTimeout(() => fail('fixture-timeout'), 45_000)
  process.once('SIGINT', stopOnSignal)
  process.once('SIGTERM', stopOnSignal)
  try {
    const { log } = await load('log.ts')
    for (const level of Object.keys(log)) log[level] = () => {}
    console.log = console.info = console.warn = console.error = console.debug = () => {}
    const [{ RunManager }, { RunStore }, { ProjectStore }, { CodexAdapter }, { CodexAppServer }, binary] = await Promise.all([
      load('runtime/runManager.ts'), load('store/runs.ts'), load('store/projects.ts'), load('runtime/codex.ts'),
      load('runtime/codexAppServer.ts'), bundledBinary()
    ])

    const state = { firstReport: holdFirstReport(failure) }
    fixture = createServer(async (request, response) => {
      try {
        check(request.socket.remoteAddress === '127.0.0.1' && request.method === 'POST' &&
          request.url === gatewayPath + '/responses', 'unexpected-fixture-route')
        check(request.headers.authorization === 'Bearer ' + fakeToken, 'fixture-token-mismatch')
        const serial = ++observations.requests
        check(serial <= 25, 'too-many-fixture-requests')
        const body = await readResponsesBody(request)
        check(body.stream === true, 'responses-stream-required')
        const wire = JSON.stringify(body)
        check(!wire.includes(fakeToken), 'fixture-token-in-responses-body')
        const output = await fixtureOutput(body, wire, serial, () => runId && manager.get(runId), state)
        respond(response, serial, output)
      } catch (error) {
        fail(error instanceof Failure ? error.message : 'fixture-response-failed')
        response.writeHead(400).end()
      }
    })
    fixture.listen(0, '127.0.0.1')
    await Promise.race([once(fixture, 'listening'), failure])
    const origin = 'http://127.0.0.1:' + fixture.address().port

    class FixtureCodex extends CodexAppServer {
      async start(...args) {
        observations.stage = 'initialize'
        const result = await super.start(...args)
        const { config } = await super.request('config/read', { includeLayers: false })
        check(config.model_provider === 'orgai' && config.chatgpt_base_url === origin &&
          !config.openai_base_url && config.features?.plugins === false && config.features?.apps === false &&
          Object.keys(config.mcp_servers ?? {}).length === 0, 'unsafe-effective-config')
        return result
      }

      async request(method, params, timeoutMs) {
        if (method === 'skills/list') return { data: [] }
        check(method !== 'thread/resume' && !method.startsWith('skills/') && !method.startsWith('config/write'), 'unsafe-app-server-request')
        if (method === 'thread/start') {
          observations.stage = 'thread-start'
          const dynamicTools = params.dynamicTools.filter(tool => tools.has(tool.name))
          const result = await super.request(method, {
            ...params, dynamicTools, ephemeral: true, isolatedDynamicTools: true, environments: [],
            approvalPolicy: 'never', sandbox: 'read-only',
            baseInstructions: 'Use only the supplied fixture text and listed fixture tools.'
          }, timeoutMs)
          check(result.isolatedDynamicTools === true && result.thread?.ephemeral === true && result.thread.path === null &&
            result.approvalPolicy === 'never' && result.sandbox?.type === 'readOnly' && result.sandbox.networkAccess === false &&
            Array.isArray(result.instructionSources) && result.instructionSources.length === 0, 'thread-isolation-unconfirmed')
          return result
        }
        if (method === 'turn/start') {
          observations.stage = 'turn-start'
          check(!params.sandboxPolicy || (params.sandboxPolicy.type === 'readOnly' && params.sandboxPolicy.networkAccess === false), 'unsafe-turn-policy')
        }
        return super.request(method, params, timeoutMs)
      }

      onServerRequest(handler) {
        super.onServerRequest((method, params) => {
          if (method === 'item/tool/call' && !params?.namespace && tools.has(params?.tool)) return handler(method, params)
          fail('unexpected-app-server-approval-or-tool')
          throw rejected
        })
      }
    }

    const adapter = new CodexAdapter({
      nativeCatalog: async () => ({ status: 'skipped', config: [], reason: 'offline isolated threads', ms: 0 }),
      createServer(options) {
        const providerUrl = options.config.find(line => line.startsWith('model_providers.orgai.base_url='))
        check(/^model_providers\.orgai\.base_url="http:\/\/127\.0\.0\.1:\d+\/[a-f\d]{64}\/?"$/.test(providerUrl ?? ''), 'non-loopback-or-missing-orgai-relay')
        check(options.env?.CODEX_HOME === env.CODEX_HOME && options.env.ORGAI_CODEX_API_KEY === fakeToken,
          'unsafe-app-server-environment')
        const client = new FixtureCodex({
          ...options, binary, requestTimeoutMs: 12_000, onStderr: () => {},
          config: [...options.config, `chatgpt_base_url=${JSON.stringify(origin)}`, 'analytics.enabled=false',
            'check_for_update_on_startup=false', 'features.apps=false', 'features.plugins=false', 'features.multi_agent=false',
            'project_doc_max_bytes=0', 'web_search="disabled"',
            'model_providers.orgai.stream_max_retries=0', 'model_providers.orgai.request_max_retries=0']
        })
        clients.add(client)
        return client
      }
    })
    const catalog = Object.entries(models).map(([tier, id]) => ({ id, tier, label: id, connection: proxyId, family: 'openai', adapter: 'codex',
      source: 'discovered', price: { inputPerToken: 0.000001, outputPerToken: 0.000002 } }))
    const connection = {
      connection: proxyId, adapter: 'codex', name: 'Offline fixture', codexAuth: 'apiKey', apiKey: fakeToken,
      openaiBaseUrl: origin + gatewayPath, tierModels: models, models: Object.values(models), env,
      pricing: Object.fromEntries(catalog.map(item => [item.id, item.price]))
    }
    const cwd = join(realpathSync.native(scratch), 'project')
    const dataDir = join(scratch, 'data')
    mkdirSync(cwd)
    writeFileSync(join(cwd, sourceFile), `// ${fakeToken}\n${sourceLine}\n`)
    store = new RunStore(dataDir)
    const projects = new ProjectStore(dataDir, { home: scratch })
    const project = projects.save(projectFor(cwd))
    const observe = (event) => {
      if (event.type.endsWith('.request')) fail('unexpected-orgai-interaction')
      // Let the lead yield before delivery steers its thread with the worker report.
      if (state.releaseAfterTurn && event.type === 'run.status' && event.runId === runId && event.status === 'idle') {
        delete state.releaseAfterTurn
        state.firstReport.release()
      }
      if (event.type === 'run.status' && ['error', 'paused'].includes(event.status)) {
        const text = String(event.error ?? '')
        observations.diagnostic = ['initialize', 'isolat', 'provider', 'thread/start', 'turn/start', 'sandbox', 'localhost',
          'timeout', 'api key', 'model', 'unexpected', 'not found', 'unavailable', '401', '404', '-32602']
          .filter(tag => text.toLowerCase().includes(tag))
        fail('orgai-run-unavailable')
      }
    }
    manager = new RunManager({ codex: {
      id: 'codex', complete: async () => { throw new Failure('unexpected-helper-completion') },
      start(ctx) {
        check(ctx.sessionLoop && ctx.projectMap && ctx.project.path === cwd && ctx.connection === connection &&
          ctx.roles.length === 2 && ctx.roles.every(role => role.id === 'lead' ? role.tools.length === mapRoleTools.length &&
            mapRoleTools.every(tool => role.tools.includes(tool)) : role.tools.length === 0) && ctx.mcpServers().length === 0,
          'unsafe-or-invalid-runtime-context')
        runId = ctx.run.id
        return adapter.start(ctx)
      }
    } }, observe, store, {}, () => 5, {
      dataDir, noWaitPolicy: true, catalog: () => catalog, resolveConnection: () => connection, resolveProject: id => projects.get(id)
    })
    observations.stage = 'orgai-start'
    const run = await Promise.race([manager.start({ project, prompt: 'Run the two local arithmetic checks.' }), failure])
    let saved
    for (;;) {
      saved = manager.get(run.id)
      const specialists = saved?.sessionLoop?.specialists ?? []
      observations.phases = specialists.map(item => item.phase)
      check(!specialists.some(item => item.phase === 'blocked'), 'specialist-launch-blocked')
      if (saved?.plan?.status === 'done' && ['idle', 'finished'].includes(saved.summary.status)) break
      check(saved?.plan?.status !== 'blocked' && saved?.summary.status !== 'finished', 'fixture-ended-before-completion')
      await Promise.race([sleep(40), failure])
    }
    for (const assignment of assignments) {
      const item = saved.sessionLoop.specialists.find(item => item.stepId === assignment.step)
      const agent = saved.agents[item?.agentId]
      const staffing = saved.staffing?.assignments.find(row => row.agentId === item?.agentId)
      check(item?.phase === 'accepted' && item.complexity === assignment.complexity && item.attempts === 1 &&
        agent?.result === assignment.result && agent.model === models[assignment.tier], 'accepted-specialist-mismatch')
      check(staffing?.model === agent.model && staffing?.tier === assignment.tier && staffing?.effort === assignment.effort,
        'staffing-record-mismatch')
      check(item.practice?.sources === 1 && JSON.stringify(item.practice.steps) === JSON.stringify(procedure), 'unbound-specialist-practice')
    }
    check(observations.workers.length === assignments.length && saved.plan.steps.every(step => step.status === 'done'), 'incomplete-fixture')
    check(observations.reassessment, 'missing-adaptive-reassessment')
    check(observations.inFlightRecheck, 'missing-in-flight-recheck')
    check(observations.mapLookup && observations.invalidRefRejected, 'incomplete-project-map-fixture')
    verifiedRunId = run.id
  } finally {
    clearTimeout(timer)
    process.removeListener('SIGINT', stopOnSignal)
    process.removeListener('SIGTERM', stopOnSignal)
    const stop = new AbortController()
    try {
      if (manager) await Promise.race([manager.stopAll({ reason: 'quit' }),
        sleep(5_000, undefined, { signal: stop.signal }).then(() => { throw new Failure('runtime-cleanup-timeout') })])
      if (verifiedRunId) {
        observations.stage = 'transcript'
        verifyTranscript(store.getRecord(verifiedRunId))
        observations.transcriptRedacted = true
        observations.stage = 'verified'
      }
    } finally {
      stop.abort()
      for (const client of clients) client.close()
      if (fixture?.listening) {
        const closed = once(fixture, 'close')
        fixture.close()
        fixture.closeAllConnections()
        await closed
      }
      await rm(scratch, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 })
    }
  }
}

try {
  await run()
  process.stdout.write(JSON.stringify({ result: 'passed', ...observations }) + '\n')
} catch (error) {
  const code = error instanceof Failure ? error.message : 'offline-runtime-failed'
  process.stdout.write(JSON.stringify({ result: 'failed', ...observations, code,
    ...(code === 'offline-runtime-failed' ? { location: Number(error?.stack?.match(/smoke-loop-codex-proxy\.mjs:(\d+)/)?.[1] ?? 0) } : {}) }) + '\n')
  process.exitCode = 1
}
