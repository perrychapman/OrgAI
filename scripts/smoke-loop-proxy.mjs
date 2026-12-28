// Zero-inference HTTP smoke for Claude session specialists and adaptive staffing.
// Run with: node scripts/smoke-loop-proxy.mjs
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { holdFirstReport, waitForChecking } from './lib/loop-bench/delayed-report.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const token = 'orgai-loopback-placeholder'
const connectionId = 'proxy-00000016'
const leadModel = 'local.services.lead'
const cases = [
  { step: 'p1', complexity: 'simple', tier: 'fast', model: 'local.services.readout.v1', effort: 'low', result: 'FIXTURE ONE' },
  { step: 'p2', complexity: 'complex', tier: 'everyday', model: 'local.services.reconcile.v3', effort: 'high', result: 'FIXTURE TWO' }
]
const models = [leadModel, ...cases.map(item => item.model)]
const fixture = 'orgai-local-specialist-probe-'
const leadMarker = 'OrgAI local proxy fixture lead.'
const workerMarker = 'OrgAI local proxy fixture specialist.'
const [planTool, updateTool, mapTool, specialistTool, completeTool] =
  ['set_plan', 'update_plan', 'project_map', 'specialist', 'complete_plan'].map(name => 'mcp__orgai__' + name)
const allowTools = [planTool, updateTool, mapTool, specialistTool, completeTool]
const gatewayPath = '/ai-gateway/anthropic'
const prematureEvidence = 'PREMATURE FIXTURE CHECK'
const mapRoleTools = ['Read', 'Glob', 'Grep']
const sourceFile = 'loop-total.ts'
const sourceLine = 'export const LOOPBACK_TOTAL = 17'
const procedure = ['trace', 'verify']
const procedureText = 'Trace dependencies → Verify the result.'
const output = process.stdout.write.bind(process.stdout)
const observed = { requests: 0, leadMessages: 0, messages: [], mapLookup: false, invalidRefRejected: false, transcriptRedacted: false }
const children = new Set()
let stage = 'setup'

class Refusal extends Error {}

function check(condition, code) {
  if (!condition) throw new Refusal(code)
}

function isolate(scratch, config, socket) {
  const keep = /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|LANG|LC_ALL)$/i
  for (const key of Object.keys(process.env)) if (!keep.test(key)) delete process.env[key]
  Object.assign(process.env, {
    HOME: scratch, USERPROFILE: scratch, APPDATA: scratch, LOCALAPPDATA: scratch,
    XDG_CONFIG_HOME: scratch, XDG_DATA_HOME: scratch, XDG_CACHE_HOME: scratch, XDG_STATE_HOME: scratch,
    TEMP: scratch, TMP: scratch, TMPDIR: scratch, CLAUDE_CONFIG_DIR: config,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(scratch, 'gitconfig'),
    HTTP_PROXY: socket, HTTPS_PROXY: socket, ALL_PROXY: socket, NO_PROXY: '127.0.0.1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: '1'
  })
  writeFileSync(process.env.GIT_CONFIG_GLOBAL, '')
  mkdirSync(config)
  console.log = console.warn = console.error = console.info = console.debug = () => {}
}

function fixtureProject(path) {
  const role = (id, prompt, model, effort, reportsTo) => ({
    id, slug: id, name: id, description: id, prompt, responsibilities: [], tools: [],
    model, effort, reportsTo, canSpawn: false, spawnable: [],
    position: { x: 0, y: 0 }, color: '#555555'
  })
  const lead = { ...role('lead', leadMarker, leadModel, 'low', null), tools: mapRoleTools, canSpawn: true, spawnable: ['checker'] }
  const checker = { ...role('checker', workerMarker, cases[1].model, 'high', 'lead'), tier: 'everyday', staffing: { mode: 'auto' } }
  const now = new Date().toISOString()
  return {
    id: 'session-loop-proxy-smoke', name: 'Session loop proxy smoke', path, kind: 'code', brief: '',
    provider: { id: 'claude', connection: connectionId, label: 'Loopback fixture', auth: { kind: 'subscription' } },
    roles: [lead, checker], permissionMode: 'dontAsk', isolateWriters: false,
    staffing: 'auto', staffingGoal: 'balanced', autoContinue: true, maxAutoContinues: 1,
    maxAgentsPerRun: 3, maxSubagentDepth: 1, maxConcurrentSubagents: 1, createdAt: now, updatedAt: now
  }
}

function sendMessage(res, body, block, serial) {
  const message = { id: `msg_fixture_${serial}`, type: 'message', role: 'assistant', model: body.model,
    stop_reason: null, stop_sequence: null, content: [], usage: { input_tokens: 10, output_tokens: 1 } }
  const tool = block.type === 'tool_use'
  const stop = tool ? 'tool_use' : 'end_turn'
  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ...message, stop_reason: stop, content: [block] }))
    return
  }
  const events = [
    { type: 'message_start', message },
    { type: 'content_block_start', index: 0, content_block: tool ? { ...block, input: {} } : { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: tool
      ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) }
      : { type: 'text_delta', text: block.text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } },
    { type: 'message_stop' }
  ]
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
}

function toolResult(body, id, successful = false) {
  const block = body.messages.flatMap(message => Array.isArray(message.content) ? message.content : [])
    .find(block => block.type === 'tool_result' && block.tool_use_id === id)
  check(block, 'missing-messages-tool-result')
  if (successful) check(!block.is_error, 'messages-tool-result-is-error')
  return typeof block.content === 'string' ? block.content : block.content?.map(part => part.text ?? '').join('') ?? ''
}

function verifyTranscript(record) {
  const transcript = record?.transcript ?? []
  const uses = transcript.filter(({ block }) => block.kind === 'tool_use' && [mapTool, specialistTool].includes(block.name))
  const actions = uses.filter(({ block }) => block.name === specialistTool).map(({ block }) => block.input?.action)
  check(uses.filter(({ block }) => block.name === mapTool).length === 1 &&
    actions.filter(action => action === 'prepare').length === cases.length + 1 &&
    actions.filter(action => action === 'accept').length === cases.length + 1, 'missing-persisted-tool-calls')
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
  check(refusals === 1 && !saved.includes(token) && !saved.includes(sourceLine) && !saved.includes(sourceFile) &&
    !saved.includes(prematureEvidence), 'private-source-persisted')
}

function fixtureServer(fail, record, aborted) {
  const firstReport = holdFirstReport(aborted)
  const specialist = (item, ref) => ({ name: specialistTool, input: {
    action: 'prepare', role: 'checker', name: `Check ${item.step}`, step: item.step, complexity: 'simple',
    objective: `${fixture}${item.step}: Review the supplied synthetic fixture.`,
    method: 'Use only the fixture result.', check: 'Return the fixture result verbatim.', sources: [ref], procedure
  } })
  const lookup = { name: mapTool, input: { file: sourceFile, line: 2 } }
  const invalidRef = specialist(cases[0], 'm99')
  const revise = { name: updateTool, input: { steps: [{ id: 'p2', work: { evidence: 'conflicting' } }] } }
  const release = { name: updateTool, input: { steps: [{ id: 'p3', status: 'done' }] } }
  const accept = evidence => ({ name: specialistTool, input: { action: 'accept', evidence } })
  const earlyAccept = accept(prematureEvidence)
  const [acceptFirst, acceptSecond] = cases.map(item => accept(item.result))
  const calls = [
    lookup,
    { name: planTool, input: { goal: 'Check two fixture tasks', steps: [
      { title: 'Check the first fixture' }, { title: 'Check the second fixture', after: ['p3'] }, { title: 'Review the fixture evidence' }
    ] } },
    invalidRef,
    ...cases.map(item => specialist(item, 'm1')),
    revise,
    earlyAccept,
    acceptFirst,
    release,
    acceptSecond,
    { name: updateTool, input: { steps: cases.map(item => ({ id: item.step, status: 'done' })) } },
    { name: completeTool, input: { summary: 'The two fixture checks passed.' } }
  ]
  let lookupId, invalidRefId, baseline, activeCheck, acceptance
  const server = createServer(async (req, res) => {
    try {
      const route = /^\/ai-gateway\/anthropic\/v1\/messages(\/count_tokens)?(?:\?beta=true)?$/.exec(req.url)
      check(route && req.method === 'POST' && req.headers.authorization === `Bearer ${token}` &&
        !req.headers['x-api-key'] && req.socket.remoteAddress === '127.0.0.1', 'unexpected-proxy-request')
      const serial = ++observed.requests
      check(serial <= 30, 'too-many-proxy-requests')
      const chunks = []
      let bytes = 0
      for await (const chunk of req) {
        bytes += chunk.length
        check(bytes <= 2_000_000, 'proxy-request-too-large')
        chunks.push(chunk)
      }
      if (route[1]) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"input_tokens":100}')
        return
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const wire = JSON.stringify(body)
      check(!wire.includes(token), 'fixture-token-in-messages-body')
      const system = JSON.stringify(body.system ?? '')
      if (system.includes(workerMarker)) {
        const user = JSON.stringify(body.messages.filter(message => message.role === 'user'))
        const item = cases.find(candidate => user.includes(fixture + candidate.step))
        check(item, 'unidentified-specialist-request')
        check(!observed.messages.some(row => row.complexity === item.complexity), 'duplicate-worker-request')
        if (item.step === 'p2') {
          const current = record()
          check(observed.reassessment && current?.plan?.steps.find(step => step.id === 'p3')?.status === 'done' &&
            current.sessionLoop?.specialists.find(row => row.stepId === cases[0].step)?.phase === 'accepted',
            'dependent-specialist-launched-before-release')
        }
        check(observed.invalidRefRejected && user.includes(procedureText) && !wire.includes(sourceLine) && !wire.includes(sourceFile),
          'wrong-specialist-brief')
        check(!body.tools?.some(tool => allowTools.includes(tool.name)), 'lead-tools-on-worker-wire')
        const model = models.includes(body.model) ? body.model : 'unexpected'
        const rawEffort = body.output_config?.effort
        const effort = ['low', 'medium', 'high', 'xhigh', 'max'].includes(rawEffort) ? rawEffort : rawEffort == null ? null : 'unexpected'
        const mode = body.thinking?.type
        const thinking = ['enabled', 'adaptive', 'disabled'].includes(mode) ? mode : mode == null ? null : 'unexpected'
        observed.messages.push({ complexity: item.complexity, model, effort, thinking })
        if (item.step === cases[0].step) await firstReport.hold()
        sendMessage(res, body, { type: 'text', text: item.result }, serial)
      } else if (system.includes(leadMarker)) {
        check(body.model === leadModel, 'unexpected-lead-model')
        if (lookupId && !observed.mapLookup) {
          const text = toolResult(body, lookupId)
          check(text.trim().startsWith('{'), 'messages-map-lookup-refused')
          const { results } = JSON.parse(text)
          check(results?.length === 1 && results[0].ref === 'm1' && results[0].file === sourceFile &&
            results[0].lines?.some(line => line.includes(sourceLine)), 'wrong-messages-map-result')
          observed.mapLookup = true
        }
        if (invalidRefId && !observed.invalidRefRejected) {
          const refusal = toolResult(body, invalidRefId)
          check(/^REFUSED:/.test(refusal) && refusal.includes('m99') && refusal.includes('project_map'), 'unissued-source-accepted')
          observed.invalidRefRejected = true
        }
        if (activeCheck && !observed.inFlightRecheck) {
          const receipt = toolResult(body, activeCheck.toolId, true)
          check(/^WAITING\b/.test(receipt) && receipt.includes(activeCheck.version) && /\bnothing was accepted\b/i.test(receipt),
            'early-acceptance-did-not-wait')
          const item = record()?.sessionLoop?.specialists.find(row => row.stepId === cases[0].step)
          check(item?.phase === 'running' && `${item.id}.${item.revision}` === activeCheck.version &&
            item.agentId === activeCheck.agentId && item.attempts === 1, 'early-acceptance-changed-active-worker')
          observed.inFlightRecheck = true
          firstReport.release()
        }
        if (acceptance) {
          const receipt = toolResult(body, acceptance.toolId, true)
          check(receipt.startsWith(`Lead accepted ${acceptance.version}.`), 'worker-result-was-not-accepted')
          acceptance = undefined
        }
        const call = calls[observed.leadMessages++]
        const toolId = `toolu_fixture_${serial}`
        let input = call?.input
        if (call) {
          const tool = body.tools?.find(tool => tool.name === call.name)
          check(tool, 'missing-fixture-tool')
          if (call === lookup) {
            check(tool.input_schema?.properties?.file?.type === 'string', 'missing-messages-map-schema')
            lookupId = toolId
          }
          if (call === invalidRef) {
            const properties = tool.input_schema?.properties
            check(properties?.sources?.items?.type === 'string' &&
              procedure.every(step => properties?.procedure?.items?.enum?.includes(step)), 'missing-messages-specialist-schema')
            invalidRefId = toolId
          }
          if (call === revise || call === earlyAccept) {
            if (call === revise) await firstReport.waitForRequest()
            const current = record()
            const item = current?.sessionLoop?.specialists.find(row => row.stepId === 'p2')
            check(item?.phase === 'preparing' && item.attempts === 0 && item.waitingOn?.join() === 'p3',
              'dependent-specialist-was-not-waiting')
            if (call === revise) {
              check(current.sessionLoop.specialists.find(row => row.stepId === cases[0].step)?.phase === 'running',
                'worker-did-not-overlap-reassessment')
              check(item.complexity === 'simple' && item.model === cases[0].model && item.tier === 'fast' && item.effort === 'low',
                'wrong-staffing-before-reassessment')
              baseline = { id: item.id, revision: item.revision }
            } else {
              const expected = cases[1]
              check(current.plan.steps.find(step => step.id === 'p2')?.work?.evidence === 'conflicting' &&
                item.id === baseline?.id && item.revision === baseline.revision && item.adjustment === 'conflict' &&
                item.complexity === expected.complexity && item.model === expected.model && item.tier === expected.tier &&
                item.effort === expected.effort, 'waiting-draft-was-not-reassessed')
              observed.reassessment = { from: 'simple', to: item.complexity, adjustment: item.adjustment }
            }
          }
          if (call === earlyAccept) {
            const current = record()
            const item = current?.sessionLoop?.specialists.find(row => row.stepId === cases[0].step)
            check(item?.phase === 'running' && item.attempts === 1 && item.agentId && !current.agents[item.agentId]?.result,
              'early-acceptance-was-not-in-flight')
            const version = `${item.id}.${item.revision}`
            activeCheck = { toolId, version, agentId: item.agentId }
            input = { ...input, id: version }
          }
          if (call === acceptFirst || call === acceptSecond) {
            const expected = cases[call === acceptFirst ? 0 : 1]
            const item = await waitForChecking(record, expected.step, aborted)
            const version = `${item.id}.${item.revision}`
            check(record().agents[item.agentId]?.result === expected.result && (call !== acceptFirst ||
              (version === activeCheck.version && item.agentId === activeCheck.agentId)), 'unexpected-worker-result')
            acceptance = { toolId, version }
            input = { ...input, id: version }
          }
        }
        sendMessage(res, body, call ? { type: 'tool_use', id: toolId, name: call.name, input }
          : { type: 'text', text: 'The two fixture checks passed.' }, serial)
      } else {
        throw new Refusal('unexpected-auxiliary-message')
      }
    } catch (e) {
      fail(e instanceof Refusal ? e.message : 'fixture-request-failed')
      if (res.headersSent) res.destroy()
      else { res.writeHead(400); res.end() }
    }
  })
  server.on('connect', (_req, socket) => {
    socket.destroy()
    fail('unexpected-outbound-connect')
  })
  return server
}

function guardClaude(ClaudeSession, config, socket, fail) {
  const build = ClaudeSession.prototype.buildOptions
  check(typeof build === 'function', 'claude-guard-unavailable')
  ClaudeSession.prototype.buildOptions = async function (...args) {
    const options = await build.apply(this, args)
    const route = URL.parse(options.env?.ANTHROPIC_BASE_URL ?? '')
    const env = options.env
    check(route?.hostname === '127.0.0.1' && route.protocol === 'http:' && route.port && route.origin !== socket &&
      !route.username && !route.password && !route.search && !route.hash && env.ANTHROPIC_AUTH_TOKEN === token &&
      !env.ANTHROPIC_API_KEY && !env.CLAUDE_CODE_OAUTH_TOKEN && !env.CLAUDE_CODE_OAUTH_REFRESH_TOKEN && !env.CLAUDE_CONFIG_DIR &&
      ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'].every(key => env[key] === socket) && env.NO_PROXY === '127.0.0.1' &&
      options.strictMcpConfig && Object.keys(options.mcpServers ?? {}).join() === 'orgai' &&
      !options.plugins?.length && !options.additionalDirectories?.length, 'claude-isolation-failed')
    // The real proxy adapter drops inherited Claude config. Restore only the empty scratch config.
    env.CLAUDE_CONFIG_DIR = config
    env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1'
    options.settingSources = []
    options.persistSession = false
    options.maxTurns = 15
    options.stderr = () => {}
    options.tools = []
    options.allowedTools = this.ctx.bridgedChild ? [] : allowTools
    const server = options.mcpServers.orgai.instance
    check(server?._registeredTools, 'claude-guard-unavailable')
    for (const [name, entry] of Object.entries(server._registeredTools)) {
      if (!options.allowedTools.includes('mcp__orgai__' + name)) entry.disable()
    }
    for (const agent of Object.values(options.agents)) agent.tools = agent.tools.filter(name => options.allowedTools.includes(name))
    const hooks = options.hooks?.PreToolUse
    check(hooks?.length, 'claude-guard-unavailable')
    options.hooks.PreToolUse = [{ hooks: [async input => {
      if (options.allowedTools.includes(input.tool_name)) return {}
      fail('unexpected-tool')
      return { decision: 'block', reason: 'The loopback fixture permits only project map, plan and specialist tools.' }
    }] }, ...hooks]
    options.spawnClaudeCodeProcess = ({ command, args, cwd, env, signal }) => {
      const child = spawn(command, args, { cwd, env, signal, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      children.add(child)
      child.once('exit', () => children.delete(child))
      return child
    }
    return options
  }
}

async function main() {
  check(process.argv.length === 2, 'unexpected-arguments')
  const scratch = mkdtempSync(join(tmpdir(), 'orgai-loop-proxy-'))
  let manager
  let store
  let runId
  let verifiedRunId
  let failure
  let rejectFailure
  const aborted = new Promise((_, reject) => { rejectFailure = reject })
  void aborted.catch(() => {})
  const fail = (code) => {
    if (failure) return
    failure = new Refusal(code)
    rejectFailure(failure)
  }
  const signal = () => fail('interrupted')
  process.once('SIGINT', signal)
  process.once('SIGTERM', signal)
  const timeout = setTimeout(() => fail('timeout'), 40_000)
  const server = fixtureServer(fail, () => runId && manager.get(runId), aborted)
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const socket = `http://127.0.0.1:${server.address().port}`
    const config = join(scratch, 'claude')
    isolate(scratch, config, socket)
    const cwd = join(realpathSync.native(scratch), 'repo')
    mkdirSync(cwd)
    check(spawnSync('git', ['init', '--quiet', '--template='], { cwd, stdio: 'ignore', windowsHide: true, timeout: 5000 }).status === 0,
      'scratch-git-init-failed')
    writeFileSync(join(cwd, sourceFile), `// ${token}\n${sourceLine}\n`)
    const { createJiti } = await import('jiti')
    const jiti = createJiti(import.meta.url, { alias: { '@shared': join(root, 'src/shared') } })
    const load = path => jiti.import(join(root, 'src/main', path))
    const { installLogging } = await load('log.ts')
    installLogging({ userDataDir: scratch, logsDir: join(scratch, 'logs'), appVersion: 'smoke', isPackaged: false })
    const { RunManager } = await load('runtime/runManager.ts')
    const { RunStore } = await load('store/runs.ts')
    const { ProjectStore } = await load('store/projects.ts')
    const { ClaudeSession, ClaudeAdapter } = await load('runtime/claude.ts')
    guardClaude(ClaudeSession, config, socket, fail)
    const adapter = new ClaudeAdapter()
    const dataDir = join(scratch, 'data')
    const projects = new ProjectStore(dataDir, { home: scratch })
    const project = projects.save(fixtureProject(cwd))
    const tierModels = Object.fromEntries(cases.map(item => [item.tier, item.model]))
    const proxy = { id: connectionId, name: 'Loopback fixture', kind: 'openai-compatible', anthropicBaseUrl: socket + gatewayPath, hasApiKey: true, tierModels }
    const connection = {
      connection: connectionId, adapter: 'claude', tierModels, models,
      env: { ANTHROPIC_BASE_URL: proxy.anthropicBaseUrl, ANTHROPIC_AUTH_TOKEN: token,
        ANTHROPIC_DEFAULT_HAIKU_MODEL: tierModels.fast, ANTHROPIC_DEFAULT_SONNET_MODEL: tierModels.everyday }
    }
    const start = (ctx) => {
      check(ctx.connection === connection && !ctx.mcpServers().length && ctx.project.path === cwd &&
        ctx.roles.every(role => role.id === 'lead' ? role.tools.length === mapRoleTools.length &&
          mapRoleTools.every(tool => role.tools.includes(tool)) : role.tools.length === 0) &&
        (ctx.bridgedChild ? ctx.beginAssignment && ctx.roles.length === 1 && ctx.roles[0].id === 'checker' :
          ctx.sessionLoop && ctx.projectMap),
      'unexpected-run-context')
      if (!ctx.bridgedChild) runId = ctx.run.id
      return adapter.start(ctx)
    }
    stage = 'manager-construction'
    store = new RunStore(dataDir)
    manager = new RunManager({ claude: { id: 'claude', start, complete: async () => { throw new Refusal('unexpected-helper') } } }, event => {
      if (!observed.invalidRefRejected && event.type === 'run.loop' && event.loop.specialists.length) fail('unissued-source-prepared-specialist')
      if (event.type.endsWith('.request')) fail('unexpected-approval')
      if (event.type === 'run.status' && ['error', 'paused'].includes(event.status)) fail('run-unavailable')
    }, store, {}, () => 5, {
      dataDir, noWaitPolicy: true, resolveConnection: () => connection, appSettings: () => ({ proxies: [proxy] }),
      resolveProject: id => projects.get(id),
      catalog: () => models.map(id => ({ id, label: id, connection: connectionId, family: 'claude', adapter: 'claude', source: 'discovered' }))
    })
    stage = 'manager-start'
    const run = await Promise.race([manager.start({ project, prompt: 'Drive the local fixture tools.', title: 'Loopback proxy smoke' }), aborted])
    stage = 'specialists'
    while (!failure) {
      const record = manager.get(run.id)
      const specialists = record?.sessionLoop?.specialists ?? []
      check(!specialists.some(item => item.phase === 'blocked' || item.phase === 'failed'), 'specialist-did-not-finish')
      if (record?.plan?.status === 'done' && ['idle', 'finished'].includes(record.summary.status)) {
        for (const expected of cases) {
          const item = specialists.find(specialist => specialist.stepId === expected.step)
          const row = record.staffing?.assignments.find(assignment => assignment.agentId === item?.agentId)
          check(item?.phase === 'accepted' && item.complexity === expected.complexity && item.attempts === 1 && row?.model === expected.model &&
            row.effort === expected.effort && row.tier === expected.tier &&
            record.agents[item.agentId]?.result === expected.result, 'unexpected-specialist-assignment')
          check(item.practice?.sources === 1 && JSON.stringify(item.practice.steps) === JSON.stringify(procedure), 'unbound-specialist-practice')
        }
        break
      }
      await Promise.race([sleep(100), aborted])
    }
    if (failure) throw failure
    for (const item of cases) {
      const requests = observed.messages.filter(row => row.complexity === item.complexity)
      check(requests.length && requests.every(row => row.model === item.model), 'proxy-model-mismatch')
      check(requests.every(row => row.effort === item.effort), 'proxy-effort-mismatch')
    }
    check(observed.reassessment, 'missing-adaptive-reassessment')
    check(observed.inFlightRecheck, 'missing-in-flight-recheck')
    check(observed.mapLookup && observed.invalidRefRejected, 'incomplete-project-map-fixture')
    check(manager.get(run.id)?.plan?.steps.every(step => step.status === 'done'), 'incomplete-fixture-plan')
    verifiedRunId = run.id
  } finally {
    clearTimeout(timeout)
    process.removeListener('SIGINT', signal)
    process.removeListener('SIGTERM', signal)
    const cleanup = new AbortController()
    try {
      if (manager) {
        try {
          await Promise.race([
            manager.stopAll({ reason: 'quit' }),
            sleep(4000, null, { signal: cleanup.signal }).then(() => { throw new Refusal('forced-cleanup') })
          ])
        } catch (error) {
          if (!failure) throw error
          observed.cleanupFailed = true
        }
      }
      if (verifiedRunId) {
        stage = 'transcript'
        verifyTranscript(store.getRecord(verifiedRunId))
        observed.transcriptRedacted = true
      }
    } finally {
      cleanup.abort()
      for (const child of children) child.kill()
      server.close()
      server.closeAllConnections()
      await rm(scratch, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 })
    }
  }
}

try {
  await main()
  output(JSON.stringify({ result: 'passed', ...observed }) + '\n')
} catch (e) {
  const knownErrors = ['No runtime adapter', 'connection no longer exists', 'requires a Git', 'Cannot read properties',
    'Cannot confirm', 'Cannot find module', 'No Claude Code', 'ENOENT', 'EACCES', 'not a function']
  const diagnostics = knownErrors.filter(part => String(e?.message).includes(part))
  output(JSON.stringify({ result: 'failed', stage, reason: e instanceof Refusal ? e.message : 'smoke-failed', diagnostics, ...observed }) + '\n')
  process.exitCode = 1
}
