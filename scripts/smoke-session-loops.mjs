// Opt-in, interactive-provider smoke for the session specialist loop (#116).
// Each live invocation requires explicit account-owner consent. Add --objective
// to test a plain task request instead of the guided protocol check.
//   node scripts/smoke-session-loops.mjs --mock
//   node scripts/smoke-session-loops.mjs --yes --provider claude --model claude-haiku-4-5 --budget 0.25
//   node scripts/smoke-session-loops.mjs --yes --provider codex --model gpt-6-luna --budget 0.25
//   node scripts/smoke-session-loops.mjs --map-dry-run mapped [--engagement] [--revision 2]
//   node scripts/smoke-session-loops.mjs --yes --provider codex --model gpt-6-luna --budget 0.65 --map-trial lexical
// A separate --tier-trial goal --goal-retry probe permits four worker turns.
// --explicit-values clarifies one ambiguous answer type per map fixture.
//   node scripts/smoke-session-loops.mjs --yes --provider codex --model gpt-6-luna --budget 0.65 --adaptive-trial change --lead-effort medium
// For a matched baseline, run this script and lib/adaptive-bench/*.mjs
// with the same flags in an isolated db74a34f source checkout.
// --adaptive-trial stable|change sends one synthetic follow-up. Add --holdout for alternate unseen fixtures.
// Use --transfer to select the separate transfer cohort instead.
// Use --lead-tier everyday|deep only with its exact approved lead model, explicit consent and budget.
// Codex's dollar estimate is based on reported usage. It can lag the current turn and is not a provider-side cap.

import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { tierTrial } from './lib/loop-bench/tier-trial.mjs'
import { createLiveAdaptiveTrial, validateAdaptiveOptions } from './lib/adaptive-bench/live-trial.mjs'
import { adaptiveRoutes } from './lib/adaptive-bench/lead-profile.mjs'
import { followupSettlement } from './lib/adaptive-bench/settlement.mjs'
import {
  createLiveMapTrial, mapClaudeMaxTurns, mapLiveModels, mapMaxBudget, mapMaxCalls, mapProjectId, mapRoleTools,
  mapTools, readClaudeResultUsage, validateMapOptions
} from './lib/map-bench/live-trial.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const maxBudget = 1.25
const planTools = new Set(['set_plan', 'update_plan', 'orgai_update_plan', 'complete_plan', 'specialist'])
const mapMaxToolCalls = mapMaxCalls + 4

class Refusal extends Error {}

function check(condition, code) {
  if (!condition) throw new Refusal(code)
}

function parse(args) {
  if (args[0] === '--mock' && (args.length === 1 || (args.length === 2 && args[1] === '--engagement')))
    return { provider: 'mock', model: 'mock', kind: args[1] ? 'engagement' : 'code' }
  const values = new Map()
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    check(!values.has(flag), 'invalid-arguments')
    if (flag === '--yes' || flag === '--objective' || flag === '--engagement' || flag === '--goal-retry' || flag === '--holdout' || flag === '--transfer' || flag === '--explicit-values') values.set(flag, true)
    else {
      check(['--provider', '--model', '--budget', '--tier-trial', '--lead-effort', '--lead-tier', '--map-trial', '--map-dry-run', '--revision', '--adaptive-trial'].includes(flag) && args[i + 1] && !args[i + 1].startsWith('--'), 'invalid-arguments')
      values.set(flag, args[++i])
    }
  }
  const kind = values.has('--engagement') ? 'engagement' : 'code'
  const adaptive = validateAdaptiveOptions(values, check)
  const goalRetry = values.has('--goal-retry')
  check(!goalRetry || values.get('--tier-trial') === 'goal','retry-probe-requires-goal')
  const map = values.has('--map-trial') || values.has('--map-dry-run') ? validateMapOptions(values, check) : undefined
  check(map || !values.has('--revision'), 'revision-requires-map-trial')
  check(map || !values.has('--explicit-values'), 'explicit-values-requires-map-trial')
  if (map?.dry) return { provider: 'mock', model: 'mock', kind, map }
  const provider = values.get('--provider')
  const model = values.get('--model')
  const rawBudget = values.get('--budget') ?? ''
  const budget = Number(rawBudget)
  check(values.get('--yes') === true && ['claude', 'codex'].includes(provider) &&
    typeof model === 'string' && /^[a-z0-9][a-z0-9.-]{1,80}$/.test(model) &&
    /^[0-9]+(?:\.[0-9]{1,3})?$/.test(rawBudget) && budget > 0 && budget <= maxBudget, 'consent-and-explicit-priced-budget-required')
  const leadTier = values.get('--lead-tier')
  check(leadTier === undefined || adaptiveRoutes[provider][leadTier] === model, 'invalid-adaptive-lead-model')
  check(process.env.CI !== 'true' && process.env.GITHUB_ACTIONS !== 'true', 'live-smoke-refused-in-ci')
  if (map) check(model === mapLiveModels[provider] && budget <= mapMaxBudget, 'map-model-or-budget-refused')
  const trial = values.get('--tier-trial')
  check(!trial || !values.has('--objective'), 'choose-one-live-test')
  const leadEffort = values.get('--lead-effort')
  check(!leadEffort || ((trial === 'goal' || adaptive) && ['low','medium','high'].includes(leadEffort)), 'invalid-lead-effort')
  return { provider, model, budget, trial, leadEffort, leadTier, goalRetry, objective: values.has('--objective'), kind, map, adaptive,
    holdout: values.has('--holdout'), transfer: values.has('--transfer') }
}

const task = {
  goal: 'Check two arithmetic totals',
  first: { name: 'First total', objective: 'Check 8 + 9 against 17.', result: 'CHECK 17' },
  second: { name: 'Second total', objective: 'Check 12 + 14 against 26.', result: 'CHECK 26' },
  method: 'Add the two numbers independently and compare with the supplied total.',
  check: 'Return CHECK followed by the computed total only if it matches.'
}

function mockWork() {
  const call = (name, args) => ({ type: 'harness', name, args })
  const specialist = (args) => call('specialist', args)
  const steps = [
    { title: task.first.name },
    { title: task.second.name, after: ['p1'] }
  ]
  const assignment = (index, item) => {
    const version = 's' + index + '.1'
    const step = 'p' + index
    return [
      specialist({
        action: 'prepare', name: item.name, role: 'checker', objective: item.objective, check: task.check,
        step, ...(index === 1 ? { method: task.method } : { reuse: 's1' })
      }),
      { type: 'finish', id: 'mock-' + version, result: item.result },
      specialist({ action: 'accept', id: version, evidence: item.result }),
      { type: 'planUpdate', steps: [{ id: step, status: 'done' }] }
    ]
  }
  return [
    call('set_plan', { goal: task.goal, steps }),
    ...assignment(1, task.first),
    ...assignment(2, task.second),
    { type: 'planComplete', summary: 'Both totals match.' },
    { type: 'text', text: 'Both totals match.' }
  ]
}

function livePrompt({ objective, kind }) {
  if (objective && kind === 'code') return [
    'Review two regression cases for this JavaScript function, using two independent reviewers, one per case.',
    'function adjusted(n, changes) { return changes.reduce((sum, x) => sum + x, n) }',
    'First case: adjusted(10,[9,-2]). Second case: adjusted(23,[7,-4]).',
    'Have the first reviewer finish first and reuse the checked method for the second review. Return a short test note in chat with the two expected outputs and their sum. No files or external services.'
  ].join(' ')
  if (objective) return [
    'Reconcile the northern and southern summaries for me. I need two independent reviewers, one per region, using the same proven method.',
    'North has 8 original entries and 9 additions. The summary says 17. South has 12 originals and 14 additions. Its summary says 26.',
    'Have the northern reviewer finish first. Have the southern reviewer reuse the checked method. Report both verified totals and their combined total in chat only. No files or external services.'
  ].join(' ')
  return [
    'Run this two-step harness check using only planning and specialist tools. Do not use commands, files, search, external tools, or native Codex agents.',
    'Set an active plan with two steps: First total (p1) and Second total (p2, after p1).',
    'For p1, use specialist prepare with name First total, role checker, step p1, objective "' + task.first.objective +
      '", method "' + task.method + '", and check "' + task.check + '".',
    'The harness launches each prepared worker automatically. End your turn while it runs. Do not spawn or poll.',
    'Read the returned report, verify it says CHECK 17 and accept that current specialist version with observed evidence. Mark p1 done.',
    'For p2, prepare a different specialist named Second total with role checker, step p2, objective "' +
      task.second.objective + '", the same check, and reuse set to the first specialist ID. Omit the method to use the accepted method.',
    'End your turn while it runs. Verify CHECK 26, accept with evidence, mark p2 done, and call complete_plan.',
    'Leave model, tier and effort unset in every call. Keep tool calls and text short.'
  ].join('\n')
}

function projectFor(cwd, { provider, model, budget, kind, map }) {
  const role = (id, slug, name, prompt, reportsTo) => ({
    id, slug, name, prompt, description: name, responsibilities: [],
    tools: [], model, effort: 'low', reportsTo, canSpawn: false, spawnable: [],
    position: { x: 0, y: 0 }, color: '#555555'
  })
  if (map) {
    const lead = role('lead', 'lead', 'Lead', 'Answer succinctly from the synthetic fixture using only project_map. Return the requested JSON object.', null)
    lead.tools = [...mapRoleTools]
    const now = new Date().toISOString()
    return {
      id: mapProjectId, name: 'Project map smoke', path: cwd, brief: '', kind,
      provider: { id: provider, label: provider, auth: { kind: 'subscription' } },
      permissionMode: 'dontAsk', roles: [lead], maxBudgetUsd: budget, maxAgentsPerRun: 1,
      staffing: 'fixed', isolateWriters: false, maxSubagentDepth: 0, maxConcurrentSubagents: 0, maxAutoContinues: 0,
      autoContinue: false, createdAt: now, updatedAt: now
    }
  }
  const lead = role('lead', 'lead', 'Lead', 'Own the result and use only the supplied data. No files or external actions.', null)
  lead.canSpawn = true
  lead.spawnable.push('checker')
  const checker = role('checker', 'checker', 'Checker',
    'Use only the inline information and method in your brief. Do not call any tools. Return the requested check result in one line.', lead.id)
  const createdAt = new Date().toISOString()
  return {
    id: 'session-loop-smoke', name: 'Session loop smoke', path: cwd, brief: '', kind: kind ?? 'code',
    provider: { id: provider, label: provider, auth: { kind: 'subscription' } },
    permissionMode: 'dontAsk', roles: [lead, checker], maxBudgetUsd: budget, maxAgentsPerRun: 3,
    staffing: 'fixed',
    isolateWriters: false, maxSubagentDepth: 1, maxConcurrentSubagents: 1, maxAutoContinues: 5,
    autoContinue: true, createdAt, updatedAt: createdAt
  }
}

function validTool(name, allowed) {
  if (typeof name !== 'string') return false
  const tool = name.replace(/^mcp__orgai__/, '')
  return allowed.has(tool)
}

function guardClaude({ ClaudeAdapter, ClaudeSession }, fail, trackChildProcess, trial, map, telemetry, captureUsage, adaptive) {
  // The production adapter builds these options. Wrap its narrow SDK boundary for this standalone process.
  const build = ClaudeSession.prototype.buildOptions
  const allowed = map ? mapTools : planTools
  let launches = 0
  let requests = 0
  check(typeof build === 'function', 'claude-sdk-guard-unavailable')
  if (map || adaptive?.strongerLead) {
    const handle = ClaudeSession.prototype.handle
    check(typeof handle === 'function', 'claude-result-telemetry-unavailable')
    ClaudeSession.prototype.handle = function (message) {
      if (adaptive?.strongerLead && !this.ctx.bridgedChild && message?.type === 'system' && message.subtype === 'init') {
        try { adaptive.confirmLead(message.model) } catch (error) { fail('adaptive-lead-model-unconfirmed'); throw error }
      }
      if (map && message?.type === 'result') {
        captureUsage(message)
        telemetry.sdkOutcome = ['success','error_max_turns','error_max_budget_usd','error_during_execution'].includes(message.subtype)
          ? message.subtype : 'other'
        const turn = message.usage
        if (turn) {
          const counts = [turn.input_tokens, turn.output_tokens, turn.cache_read_input_tokens ?? 0, turn.cache_creation_input_tokens ?? 0]
          if (counts.every(n => Number.isSafeInteger(n) && n >= 0)) telemetry.resultUsage = {
            input: counts[0], output: counts[1], cacheRead: counts[2], cacheWrite: counts[3]
          }
        }
      }
      return handle.call(this, message)
    }
  }
  ClaudeSession.prototype.buildOptions = async function (...args) {
    const options = await build.apply(this, args)
    const worker = adaptive && !!this.ctx.bridgedChild
    const tools = worker ? new Set() : allowed
    check(options.mcpServers && Object.keys(options.mcpServers).join() === 'orgai' &&
      !options.plugins?.length && !options.additionalDirectories?.length &&
      Array.isArray(options.hooks?.PreToolUse) && options.hooks.PreToolUse.length === 1, 'claude-sdk-guard-unavailable')
    options.settingSources = []
    trial?.claude(this.ctx, options)
    if (adaptive) {
      try { adaptive.claude(this.ctx, options) } catch (error) { fail('adaptive-claude-envelope-refused'); throw error }
    }
    options.persistSession = false
    options.maxTurns = map ? mapClaudeMaxTurns : adaptive ? (worker ? adaptive.limits.claudeWorkerTurns : adaptive.limits.claudeLeadTurns) : 20
    options.allowedTools = [...tools].map(name => 'mcp__orgai__' + name)
    options.tools = []
    // The test allows only the in-process plan and specialist tools. Reduce
    // discovery as well as enforcing the restriction in PreToolUse.
    const server = options.mcpServers.orgai.instance
    if (map || adaptive) {
      check(!options.resume && !options.allowDangerouslySkipPermissions && options.strictMcpConfig === true &&
        (!map || (server._registeredTools?.project_map && options.model === mapLiveModels.claude &&
          Object.keys(options.agents).length === 1)), map ? 'claude-map-guard-unavailable' : 'claude-isolation-guard-unavailable')
      const permission = options.canUseTool
      options.canUseTool = async (name, ...rest) => {
        if (validTool(name, tools)) return permission(name, ...rest)
        fail('unexpected-tool-refused')
        return { behavior: 'deny', message: 'Tool outside smoke scope.' }
      }
      // Native Windows has no Claude command sandbox. No native tools are registered
      // for this trial, and both tool permission boundaries fail closed.
      if (process.platform !== 'win32') options.sandbox = {
        enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: false,
        network: { allowedDomains: [], strictAllowlist: true, allowLocalBinding: false, allowAllUnixSockets: false }
      }
    }
    for (const [name, entry] of Object.entries(server._registeredTools ?? {})) {
      if (!tools.has(name)) entry.disable()
    }
    for (const a of Object.values(options.agents)) {
      a.tools = a.tools.filter(name => options.allowedTools.includes(name))
    }
    options.spawnClaudeCodeProcess = ({ command, args, cwd, env, signal }) => {
      if (map && ++launches !== 1) {
        fail('claude-process-limit')
        throw new Refusal('claude-process-limit')
      }
      const child = spawn(command, args, { cwd, env, signal, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
      trackChildProcess(child, 'claude smoke')
      return child
    }
    options.hooks.PreToolUse = options.hooks.PreToolUse.map((row) => ({
      ...row,
      hooks: row.hooks.map((hook) => async (input, ...rest) => {
        const eligible = validTool(input.tool_name, tools)
        const overLimit = (map && ++requests > mapMaxToolCalls) || (adaptive && eligible && !adaptive.canUseTool(worker))
        if (!overLimit && eligible) {
          if (map) {
            telemetry.toolCalls++
            if (input.tool_name.replace(/^mcp__orgai__/, '') === 'project_map') telemetry.mapGuardCalls++
          }
          return hook(input, ...rest)
        }
        fail(overLimit ? (map ? 'map-tool-call-limit' : 'adaptive-tool-call-limit') : 'unexpected-tool-refused')
        return { hookSpecificOutput: {
          hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Tool outside smoke scope.'
        } }
      })
    }))
    return options
  }
  return new ClaudeAdapter()
}

function guardCodex(CodexAdapter, CodexAppServer, scratch, fail, telemetry, trial, map, adaptive) {
  const config = [
    'model_provider="openai"',
    'forced_login_method="chatgpt"',
    'features.plugins=false',
    'features.multi_agent=false',
    'project_doc_max_bytes=0',
    'features.apps=false',
    'web_search="disabled"'
  ]
  const allowed = map ? mapTools : planTools
  let turns = 0
  let threads = 0
  let requests = 0
  class SmokeServer extends CodexAppServer {
    async start(...args) {
      telemetry.stage = 'start'
      const result = await super.start(...args)
      telemetry.stage = 'check-tools'
      // An empty TOML table merges with saved entries. Scope every named
      // server out of each thread and require the server's isolation echo.
      const { config: effective } = await super.request('config/read', { includeLayers: false })
      if (!effective || effective.model_provider !== 'openai' || effective.features?.plugins !== false ||
          effective.openai_base_url || (effective.chatgpt_base_url &&
            !/^https:\/\/chatgpt\.com\/backend-api\/?$/.test(effective.chatgpt_base_url))) {
        fail('codex-config-guard-refused')
        throw new Refusal('codex-config-guard-refused')
      }
      this.scope = Object.create(null)
      for (const [name, spec] of Object.entries(effective.mcp_servers ?? {})) {
        const base = 'mcp_servers.' + JSON.stringify(name)
        if (spec.url) this.scope[base + '.url'] = spec.url
        else if (spec.command) this.scope[base + '.command'] = spec.command
        else throw new Refusal('codex-config-guard-refused')
        this.scope[base + '.enabled'] = false
      }
      return result
    }

    async request(method, params, timeoutMs) {
      if (['config/read','thread/start','turn/start','account/read','model/list'].includes(method)) telemetry.stage = method
      // Isolated threads have no native skills. The adapter must never write skill settings to the signed-in home.
      if (method === 'skills/list') return { data: [] }
      check(!method.startsWith('skills/') && !method.startsWith('config/write') &&
        method !== 'thread/resume', 'codex-request-refused')
      if (method === 'thread/start') {
        if (map) check(++threads === 1 && params.model === mapLiveModels.codex &&
          params.dynamicTools?.some(({ name }) => name === 'project_map'), 'codex-map-thread-refused')
        let adaptiveWorker
        if (adaptive) {
          try {
            check(params.cwd === join(scratch, 'repo'), 'unexpected-adaptive-thread-cwd')
            adaptiveWorker = adaptive.codexThread(params)
          } catch (error) { fail('adaptive-codex-thread-refused'); throw error }
        }
        const isolated = {
          ...params, ephemeral: true, isolatedDynamicTools: true, environments: [],
          config: this.scope, baseInstructions: 'Follow the task using the supplied text and OrgAI tools only.',
          approvalPolicy: 'never', sandbox: 'read-only', approvalsReviewer: 'user',
          dynamicTools: adaptiveWorker ? [] : params.dynamicTools.filter(({ name }) => allowed.has(name))
        }
        const result = await super.request(method, isolated, timeoutMs)
        const confirmed = result?.isolatedDynamicTools === true && result.thread?.ephemeral === true &&
          result.thread.path === null && result.approvalPolicy === 'never' &&
          result.sandbox?.type === 'readOnly' && result.sandbox.networkAccess === false &&
          Array.isArray(result.instructionSources) && result.instructionSources.length === 0
        if (!confirmed) {
          fail('codex-isolation-unconfirmed')
          throw new Refusal('codex-isolation-unconfirmed')
        }
        try { trial?.codexThread(params, result) } catch (e) { fail('invalid-thread-envelope'); throw e }
        try { adaptive?.codexThreadStarted(adaptiveWorker, params, result) } catch (e) { fail('adaptive-codex-thread-unconfirmed'); throw e }
        return result
      }
      if (adaptive && ['turn/start', 'turn/steer'].includes(method)) {
        try { adaptive.codexTurn(params, method) } catch (error) { fail(error instanceof Refusal ? error.message : 'adaptive-codex-turn-refused'); throw error }
      } else if (method === 'turn/start') {
        check(++turns <= (map ? 1 : 10), 'turn-limit')
        if (map) check(!('sandboxPolicy' in params) && !('approvalPolicy' in params) && !('model' in params), 'codex-map-turn-refused')
        try { trial?.codexTurn(params) } catch (e) {
          const known = ['too-many-worker-turns','repeated-worker-turn','unexpected-worker-envelope',
            'unexpected-lead-effort','unexpected-lead-model','worker-model-redirected']
          if (e instanceof Refusal && known.includes(e.message)) telemetry.limit = e.message
          fail('invalid-turn-envelope')
          throw e
        }
      }
      if (map) check(method !== 'turn/steer' && method !== 'thread/fork', 'codex-map-request-refused')
      if (adaptive) check(method !== 'thread/fork', 'adaptive-codex-request-refused')
      return super.request(method, params, timeoutMs)
    }

    onServerRequest(handler) {
      super.onServerRequest(async (method, params) => {
        if (method === 'item/tool/call' && !params?.namespace && validTool(params?.tool, allowed)) {
          if (adaptive && !adaptive.codexCanUseTool(params)) {
            fail('adaptive-tool-call-refused')
            throw new Refusal('adaptive-tool-call-refused')
          }
          if (map && ++requests > mapMaxToolCalls) {
            fail('map-tool-call-limit')
            throw new Refusal('map-tool-call-limit')
          }
          if (map) {
            telemetry.toolCalls++
            if (params.tool.replace(/^mcp__orgai__/, '') === 'project_map') telemetry.mapGuardCalls++
          }
          return handler(method, params)
        }
        fail('unexpected-tool-or-approval-refused')
        throw new Refusal('unexpected-tool-or-approval-refused')
      })
    }
  }
  return new CodexAdapter({
    nativeCatalog: async () => ({ status: 'skipped', config: [], reason: 'isolated smoke threads', ms: 0 }),
    createServer: (options) => new SmokeServer({
      ...options, requestTimeoutMs: 65_000, config: [...options.config, ...config],
      env: { ...options.env, CODEX_SQLITE_HOME: scratch }
    })
  })
}

function emitResult(value) {
  process.stdout.write(JSON.stringify(value) + '\n')
}

async function runSmoke(options, telemetry) {
  // Keep the CLIs' standard sign-in directories and strip alternate auth and routing.
  for (const key of Object.keys(process.env)) {
    if (/^(?:ORGAI_(?:CLAUDE|CODEX)_PATH|(?:ANTHROPIC|OPENAI)_(?:API_KEY|AUTH_TOKEN|ACCESS_TOKEN|BASE_URL)|CODEX_(?:API_KEY|AUTHAPI_BASE_URL|APP_SERVER_LOGIN_ISSUER)|CLAUDE_CODE_(?:USE_.*|OAUTH_(?:REFRESH_)?TOKEN))$/i.test(key)) {
      delete process.env[key]
    }
  }
  process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
  process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1'
  // The host logger and provider diagnostics can carry arbitrary, untrusted text.
  console.log = console.warn = console.error = console.info = console.debug = () => {}

  const { createJiti } = await import('jiti')
  const jiti = createJiti(import.meta.url, { alias: { '@shared': join(root, 'src/shared') } })
  const load = (path) => jiti.import(join(root, 'src/main', path))
  const { builtinPrice, costFor, normalizeModelId } = await load('runtime/pricing.ts')
  const trial = options.trial ? tierTrial(options, telemetry, check) : null
  const adaptive = options.adaptive ? createLiveAdaptiveTrial(options, telemetry, check, normalizeModelId) : null
  const settled = adaptive ? followupSettlement((await load('runtime/execSettle.ts')).isWorkingReport) : null
  const staffingTrial = trial ?? adaptive
  if (staffingTrial) check([...staffingTrial.allowed].every(id => builtinPrice(id)), 'unknown-trial-price')
  if (options.provider !== 'mock') {
    const lowCostModel = options.provider === 'claude' ? /^claude-haiku-/ : /^gpt-(?:[\d.]+-(?:mini|nano)|5\.3-codex|6-luna)$/
    check((adaptive?.strongerLead || lowCostModel.test(options.model)) && builtinPrice(options.model) !== null,
      'model-must-be-low-cost-with-known-price')
  }

  const scratch = mkdtempSync(join(tmpdir(), 'orgai-loop-smoke-'))
  let manager
  let measuredRunId
  let leadSession
  let stopTask
  let killTrackedChildren = () => {}
  let activePlan = false
  let charged = 0
  let sawPositiveUsage = false
  let claudeUsage
  let failure
  let rejectFailure
  const aborted = new Promise((_, reject) => { rejectFailure = reject })
  void aborted.catch(() => {})
  const fail = (code) => {
    if (failure) return
    failure = new Refusal(code)
    rejectFailure(failure)
  }
  const map = options.map ? createLiveMapTrial(options, telemetry, check, fail) : null
  const signal = () => fail('interrupted')
  const stop = () => {
    if (!manager) return Promise.resolve()
    stopTask ??= (async () => {
      const timer = new AbortController()
      try {
        await Promise.race([
          manager.stopAll({ reason: 'quit' }),
          sleep(4000, undefined, { signal: timer.signal }).then(() => { throw new Refusal('cleanup-required-forced-stop') })
        ])
      } catch {
        killTrackedChildren()
        throw new Refusal('cleanup-required-forced-stop')
      } finally {
        timer.abort()
      }
    })()
    return stopTask
  }
  const clock = setTimeout(() => fail('timeout'), options.provider === 'mock' ? 15_000 : staffingTrial ? 240_000 : 150_000)
  process.once('SIGINT', signal)
  process.once('SIGTERM', signal)
  try {
    if (map) Object.assign(telemetry, { toolCalls: 0, mapGuardCalls: 0, transcriptToolCalls: 0 })
    const cwd = join(scratch, 'repo')
    const data = join(scratch, 'data')
    const gitConfig = join(scratch, 'empty.gitconfig')
    mkdirSync(cwd)
    writeFileSync(gitConfig, '')
    const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
      /^(?:PATH|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|USERPROFILE|HOME|SYSTEMDRIVE|COMSPEC|PATHEXT)$/i.test(name)
    ))
    const git = spawnSync('git', ['init', '--quiet', '--template='], {
      cwd, stdio: 'ignore', windowsHide: true, timeout: 5000,
      env: { ...gitEnv, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: gitConfig }
    })
    check(git.status === 0, 'scratch-git-init-failed')
    const { installLogging } = await load('log.ts')
    installLogging({ userDataDir: scratch, logsDir: join(scratch, 'logs'), appVersion: 'smoke', isPackaged: false })
    const { RunManager } = await load('runtime/runManager.ts')
    const { RunStore } = await load('store/runs.ts')
    const shutdown = await load('host/shutdown.ts')
    killTrackedChildren = shutdown.killTrackedChildren
    const store = new RunStore(data)
    let project = projectFor(cwd, options)
    let mapProjects
    if (map) {
      const { ProjectStore } = await load('store/projects.ts')
      const { engagementDocumentFile } = await load('store/projectData.ts')
      map.writeFixture(cwd, engagementDocumentFile(data, project.id))
      mapProjects = new ProjectStore(data, { home: scratch })
      project = mapProjects.save(project)
    } else if (options.kind === 'engagement') {
      const { engagementDocumentFile } = await load('store/projectData.ts')
      const { dirname } = await import('node:path')
      const agreement = engagementDocumentFile(data, 'session-loop-smoke')
      mkdirSync(dirname(agreement), { recursive: true })
      writeFileSync(agreement, staffingTrial ? 'Audit the supplied synthetic client records. Use no external systems.' :
        'Check the regional summaries independently. Report the two regional totals and combined total in a short note. Use only supplied data.')
    }

    let adapter
    if (options.provider === 'mock') {
      const { MockAdapter } = await load('runtime/mock.ts')
      adapter = new MockAdapter({ script: { delayMs: 0, work: map ? map.dryWork() : mockWork() } })
    } else if (options.provider === 'claude') {
      adapter = guardClaude(await load('runtime/claude.ts'), fail, shutdown.trackChildProcess, trial, map, telemetry, message => {
        const usage = readClaudeResultUsage(message, model => normalizeModelId(model) === normalizeModelId(options.model))
        if (usage?.unexpectedModel) fail('unexpected-model-usage')
        else if (usage) claudeUsage = usage
      }, adaptive)
    } else {
      const { CodexAdapter } = await load('runtime/codex.ts')
      const { CodexAppServer } = await load('runtime/codexAppServer.ts')
      adapter = guardCodex(CodexAdapter, CodexAppServer, scratch, fail, telemetry, trial, map, adaptive)
    }

    const account = (usage) => {
      if (!usage || !Object.values(usage.tokens).some((value) => value > 0)) return
      if (!Number.isFinite(usage.costUsd) || usage.costPartial || usage.costUsd <= 0) fail('usage-price-unknown')
      else {
        sawPositiveUsage = true
        charged = Math.max(charged, usage.costUsd)
        telemetry.estimatedCostUsd = Number(charged.toFixed(6))
      }
      if (charged >= options.budget) fail('budget-reached')
    }
    const observe = (event) => {
      if (adaptive) {
        measuredRunId ??= event.runId
        try { adaptive.observe(event) } catch { fail('adaptive-event-binding-refused') }
      }
      if (event.type.endsWith('.request')) {
        if (adaptive) telemetry.refusedApprovals = (telemetry.refusedApprovals ?? 0) + 1
        fail('unexpected-approval-refused')
      }
      if (event.type === 'plan.updated' && event.plan.status === 'active') activePlan = true
      if (event.type === 'run.loop') {
        if (!adaptive) telemetry.phases = event.loop.specialists.map(s => s.phase)
        telemetry.transfers = event.loop.reuses
      }
      if ((event.type === 'run.status' && event.error) || (event.type === 'log' && event.level === 'error')) {
        const why = String(event.type === 'log' ? event.message : event.error)
        const tags = ['failed to start', 'turn/start', 'thread/start', 'not a function', 'cannot read', 'sandbox', 'approval',
          'unable to', 'must', 'invalid', 'unknown', 'not found', 'spawn', 'access', 'ENOENT', 'EPERM', 'denied', 'unavailable',
          'timeout', 'home', 'cli', 'model', 'request', 'exit', 'closed', 'refused', 'connection', 'error', 'required', 'binary',
          'unsupported', 'experimental', 'instructions', 'isolated', 'expected', 'invalid params', 'account', 'auth', 'tool', 'missing',
          '400', '401','403','404','409','422','429','500','502','504','-32602']
        telemetry.diagnostic = tags.filter(k => why.toLowerCase().includes(k.toLowerCase()))
        telemetry.category = /auth|log ?in|sign.in|unauthori[sz]ed/i.test(why) ? 'login'
          : /unknown model|model.*(support|access|available)/i.test(why) ? 'model'
          : /usage|limit|quota|budget/i.test(why) ? 'limit'
          : /isolat|config|plugin|native|skill/i.test(why) ? 'isolation'
          : /connection|timeout|offline|network/i.test(why) ? 'connectivity' : 'unclassified'
        if (/401|403|unauthorized|not supported|unknown model/i.test(why)) fail('provider-refused')
      }
      if (event.type === 'run.status' && ['error', 'paused'].includes(event.status)) fail('provider-session-unavailable')
      if (options.provider === 'mock' && !map) return
      if (event.type === 'transcript' && event.entry.block.kind === 'tool_use') {
        const name = event.entry.block.name.replace(/^mcp__orgai__/, '')
        if (!(map ? mapTools : planTools).has(name)) {
          telemetry.blockedTool = ['Agent','spawn_report','Bash','Read','Task','list_team','ListAgents','ToolSearch','TodoWrite','SendMessage','ask_user','mark_blocked','produce_output','register_output','list_runs','knowledge_recall','engagement_context','complete_setup','SubagentHandback','Write','Edit','propose_org_change','list_mcp_servers'].includes(name) ? name : 'other'
          fail('unexpected-tool-refused')
        }
        else {
          if (map) {
            telemetry.transcriptToolCalls++
            if (options.provider === 'mock') {
              telemetry.toolCalls++
              if (name === 'project_map') telemetry.mapGuardCalls++
            }
            if (event.entry.agentId !== 'root') fail('map-report-refused')
          } else if (!adaptive) telemetry.toolCalls = (telemetry.toolCalls ?? 0) + 1
          const action = event.entry.block.input?.action
          if (name === 'specialist' && ['prepare','release','revise','guide','retry','accept','retire','status','models'].includes(action)) {
            const counts = telemetry.actions ??= {}
            counts[action] = (counts[action] ?? 0) + 1
          }
        }
      }
      if (map && event.type === 'agent.upsert' && event.agent.id !== 'root') fail('map-report-refused')
      if (options.provider === 'mock') return
      if (event.type === 'agent.upsert' && (event.agent.outputTokens > 0 ||
          (adaptive && event.agent.usage?.models.some(m => m.tokens.output > 0)))) {
        if (adaptive && event.agent.id !== 'root' && !adaptive.ownsWorker(event.agent.id)) fail('unexpected-adaptive-worker')
        if (adaptive && event.agent.id !== 'root' && !adaptive.checkWorkerUsage(event.agent)) fail('adaptive-worker-usage-mismatch')
        const accept = id => staffingTrial && event.agent.id !== 'root'
          ? staffingTrial.allowed.has(normalizeModelId(id))
          : normalizeModelId(id) === normalizeModelId(options.model)
        if (event.agent.model && !accept(event.agent.model)) fail('unexpected-model-usage')
        if (event.agent.usage?.models.some(m => m.tokens.output > 0 && !accept(m.model))) fail('unexpected-model-usage')
      }
      if (event.type === 'run.usage') account(event.usage)
      else if (event.type === 'run.cost') {
        if (!Number.isFinite(event.totalCostUsd) || event.totalCostUsd < 0) fail('usage-price-unknown')
        else charged = Math.max(charged, event.totalCostUsd)
        if (charged > 0) telemetry.estimatedCostUsd = Number(charged.toFixed(6))
        if (charged >= options.budget) fail('budget-reached')
      }
    }

    manager = new RunManager({
      [options.provider]: {
        id: adapter.id,
        complete: async () => { throw new Refusal('helper-completion-refused') },
        start: async (ctx) => {
          if (failure) throw failure
          const worker = ctx.bridgedChild && ctx.beginAssignment && ctx.roles.length === 1 && ctx.roles[0].id === 'checker' && !ctx.roles[0].canSpawn
          if (map) {
            const [lead] = ctx.roles
            check(!ctx.bridgedChild && !ctx.run.quick && !ctx.run.team && ctx.run.kind === 'work' &&
              ctx.project.id === mapProjectId && ctx.project.path === cwd && ctx.project.kind === options.kind &&
              !ctx.resumeSessionId && ctx.project.permissionMode === 'dontAsk' &&
              !ctx.sessionLoop && ctx.roles.length === 1 && ctx.project.roles.length === 1 &&
              lead.id === 'lead' && lead.reportsTo === null && !lead.canSpawn && lead.spawnable.length === 0 &&
              lead.model === options.model && lead.tools.length === mapRoleTools.length && mapRoleTools.every(tool => lead.tools.includes(tool)) &&
              ctx.mcpServers().length === 0, 'invalid-map-context')
            map.bind(ctx)
          } else {
            check((worker || (ctx.sessionLoop && ctx.project.roles.length === 2)) &&
              ctx.project.staffing === (staffingTrial ? 'auto' : 'fixed') && ctx.roles.every(r =>
                (staffingTrial ? staffingTrial.allowed.has(r.model) : r.model === options.model) && r.tools.length === 0) &&
              ctx.mcpServers().length === 0, 'invalid-smoke-context')
          }
          if (trial && !worker) trial.bind(ctx)
          if (adaptive) {
            check(ctx.project.path === cwd && ctx.project.permissionMode === 'dontAsk' && !ctx.resumeSessionId &&
              !ctx.project.isolateWriters && (worker || (!ctx.bridgedChild && ctx.run.kind === 'work' && !ctx.run.quick && !ctx.run.team)),
              'invalid-adaptive-context')
            try { adaptive.bindContext(ctx) } catch (error) { fail('adaptive-context-bound-refused'); throw error }
            if (!worker) {
              // The live redaction path still receives every event unchanged.
              // The synthetic observer retains only action and outcome counts.
              const emit = ctx.emit
              ctx.emit = event => {
                adaptive.observeTool(event)
                emit(event)
              }
            }
          }
          const cap = worker ? ctx.project.maxBudgetUsd : ctx.budgetUsd
          check(options.provider === 'mock' || (cap > 0 && cap <= options.budget), 'budget-guard-unavailable')
          ctx.requestPermission = async () => {
            fail('unexpected-approval-refused')
            return { behavior: 'deny', message: 'Smoke run denies permissions.' }
          }
          const session = await adapter.start(ctx)
          if (!worker) leadSession = session
          return session
        }
      }
    }, observe, store, {}, () => 5, { dataDir: data, noWaitPolicy: true,
      ...(staffingTrial ? { resolveConnection: () => staffingTrial.connection } : {}),
      ...(mapProjects ? { resolveProject: id => mapProjects.get(id), engagementNotes: map.engagementNotes } : {}) })
    const prompt = map?.prompt ?? (options.provider === 'mock' ? 'Smoke check two arithmetic totals.' : staffingTrial?.prompt ?? livePrompt(options))
    const startedAt = performance.now()
    adaptive?.markStarted()
    const run = await Promise.race([manager.start({
      project: staffingTrial ? staffingTrial.setup(project) : project, prompt, title: map ? 'Project map smoke' : 'Session loop smoke',
      ...(options.budget !== undefined ? { conversationBudgetUsd: options.budget } : {})
    }), aborted])

    let live
    let sentUpdate = false
    let followupSettled = false
    while (!failure) {
      live = manager.get(run.id)
      if (adaptive) {
        adaptive.snapshot(live)
        const state = leadSession?.settlement?.()
        if (live?.summary.status === 'finished') break
        if (!sentUpdate && live?.summary.status === 'idle' && state?.rootIdle && state.rootTurnGen > 0) {
          settled.markUpdate(state)
          adaptive.beginUpdate(live)
          await Promise.race([manager.send(run.id, adaptive.update), aborted])
          adaptive.markUpdateSent()
          sentUpdate = true
        } else if (sentUpdate && settled.ready(live,state,Date.now())) {
          followupSettled = true
          break
        }
        await Promise.race([sleep(75), aborted])
        continue
      }
      if ((map || options.trial === 'goal') && live?.summary.status === 'idle') {
        const state = leadSession?.settlement?.()
        if (state && (!state.rootIdle || !state.continuationSettled || !state.quiescent)) {
          await Promise.race([sleep(100), aborted])
          continue
        }
      }
      if (map && ['idle', 'finished'].includes(live?.summary.status)) break
      if (trial?.assess(live)) break
      if (trial && live?.summary.status === 'idle' && live?.plan?.autoContinues >= 5 &&
          !live.sessionLoop?.specialists.some(s => ['starting', 'running'].includes(s.phase))) throw new Refusal('trial-stalled')
      if (live?.plan?.status === 'done' && ['idle', 'finished'].includes(live.summary.status)) break
      if (live?.summary.status === 'finished' || live?.plan?.status === 'blocked') throw new Refusal('loop-ended-before-completion')
      await Promise.race([sleep(100), aborted])
    }
    if (failure) throw failure
    if (adaptive) {
      const measuredAt = Date.now()
      // Stopping cleans up native threads and can retire outstanding drafts.
      // Only the pre-cleanup record can establish a successful handoff.
      const finalRecord = structuredClone(live)
      Object.assign(telemetry,settled.metrics())
      await stop()
      const saved = store.getRecord(run.id)
      account(saved?.summary.usage)
      if (failure) throw failure
      check(sawPositiveUsage, 'missing-adaptive-usage')
      telemetry.tokens = saved?.summary.usage?.tokens
      telemetry.wallMs = saved?.summary.usage?.wallMs
      adaptive.snapshot(finalRecord, measuredAt, followupSettled)
      check(!telemetry.usageMismatches, 'adaptive-worker-usage-mismatch')
      adaptive.checkLeadConfirmation()
      return { provider: options.provider, result: 'adaptive-measured', ...telemetry }
    }
    if (map) {
      telemetry.elapsedMs = Math.round(performance.now() - startedAt)
      await stop()
      if (failure) throw failure
      if (map.dry) {
        map.validateDry()
        return { provider: 'mock', result: 'validated-offline', ...telemetry }
      }
      const saved = store.getRecord(run.id)
      const usage = saved?.summary.usage
      account(usage)
      if (failure) throw failure
      const tokens = claudeUsage?.tokens ?? usage?.tokens
      check(options.provider !== 'claude' || !!claudeUsage, 'missing-claude-result-usage')
      check((sawPositiveUsage || (claudeUsage && charged > 0)) && tokens?.output > 0 && usage?.agents === 1, 'missing-map-usage')
      const estimate = costFor(tokens, builtinPrice(options.model))
      return {
        provider: options.provider, model: options.model, result: 'map-measured', ...telemetry,
        ...map.grade(saved.transcript, saved.agents.root?.result), tokens, wallMs: usage.wallMs,
        turns: usage.turns, retries: usage.retries, estimatedCostUsd: Number(estimate.toFixed(6)),
        observedCostUsd: usage.costUsd, costSource: usage.costSource,
        tokensSource: claudeUsage ? 'claude-sdk-result-model-usage' : 'codex-thread-token-usage',
        ...(claudeUsage ? { sdkTurns: claudeUsage.sdkTurns, runtimeTokens: usage.tokens } : {})
      }
    }
    if (trial) {
      check(trial.assess(live), 'missing-worker-results')
      telemetry.orderedReminder = live.transcript.some(e=>e.agentId==='root' && e.block.kind==='tool_result' &&
        e.block.content.includes('Recheck ordered records on user lines'))
      telemetry.replayChecks = live.sessionLoop?.specialists.filter(s=>s.practice?.steps.includes('replay')).length ?? 0
      await stop()
      const saved = store.getRecord(run.id)
      account(saved?.summary.usage)
      check(sawPositiveUsage && !failure, 'missing-trial-usage')
      telemetry.tokens = saved?.summary.usage?.tokens
      telemetry.wallMs = saved?.summary.usage?.wallMs
      check(telemetry.grades.every(v => v.matched), 'trial-staffing-mismatch')
      return { provider: options.provider, result: options.trial === 'goal' ? 'goal-measured' : 'measured', ...telemetry }
    }
    check(activePlan && (options.objective ? live.plan.steps.length > 0 : live.plan.steps.length === 2) &&
      live.plan.steps.every((step) => step.status === 'done'), 'plan-check-failed')
    const loop = live.sessionLoop
    // A draft can become unnecessary while its inputs arrive. It is not an
    // accepted result, and it must not displace one of the two real checks.
    const accepted = loop?.specialists.filter(s => s.phase === 'accepted') ?? []
    telemetry.retired = loop?.specialists.filter(s => s.phase === 'retired').length ?? 0
    telemetry.launches = loop?.specialists.reduce((n, s) => n + s.attempts, 0) ?? 0
    check(loop?.methods >= 1 && loop.reuses >= 1 && accepted.length === 2 &&
      accepted.length + telemetry.retired === loop.specialists.length, 'specialist-reuse-not-observed')
    const first = accepted.find(s => !s.reusedFrom)
    const second = accepted.find(s => s.reusedFrom === first?.id)
    check(first && second, 'reuse-link-not-observed')
    check(second.reusedFrom === first.id && first.agentId !== second.agentId, 'reuse-link-not-observed')
    for (const [specialist, result] of [[first, task.first.result], [second, task.second.result]]) {
      const agent = live.agents[specialist.agentId]
      const expected = options.objective ? result.split(' ')[1] : result
      check(specialist.phase === 'accepted' && agent?.state === 'done' &&
        new RegExp('\\b' + expected + '\\b').test(agent.result ?? ''), 'accepted-report-check-failed')
    }
    if (options.objective) {
      const report = live.transcript.filter(x => x.agentId === 'root' && x.block.kind === 'text').map(x => x.block.text).join(' ')
      check([17, 26, 43].every(x => new RegExp('\\b' + x + '\\b').test(report)), 'integrated-answer-check-failed')
    }
    await stop()
    const saved = store.getRecord(run.id)
    check(saved?.sessionLoop?.reuses === loop.reuses, 'stored-loop-check-failed')
    if (options.provider !== 'mock') {
      account(saved.summary.usage)
      check(sawPositiveUsage, 'usage-price-unknown')
      telemetry.tokens = saved.summary.usage.tokens
      telemetry.wallMs = saved.summary.usage.wallMs
    }
    if (failure) throw failure
    return {
      provider: options.provider, kind: options.kind, result: 'passed', steps: live.plan.steps.length, accepted: 2, reuses: loop.reuses,
      ...telemetry
    }
  } catch (error) {
    if (adaptive) {
      Object.assign(telemetry,settled.metrics())
      adaptive.snapshot(measuredRunId && manager ? manager.get(measuredRunId) : null)
    }
    throw error
  } finally {
    clearTimeout(clock)
    process.removeListener('SIGINT', signal)
    process.removeListener('SIGTERM', signal)
    try {
      await stop()
    } finally {
      // Leave the event loop clear while native processes release Windows
      // directory handles and the final debounced run-record write settles.
      await sleep(300)
      try {
        await rm(scratch, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 })
      } catch {
        throw new Refusal('temporary-folder-cleanup-failed')
      }
    }
  }
}

let options
const telemetry = {}
try {
  options = parse(process.argv.slice(2))
  if (options.objective) telemetry.objective = true
  if (options.budget !== undefined) Object.assign(telemetry, { budgetUsd: options.budget, estimatedCostUsd: null })
  emitResult(await runSmoke(options, telemetry))
} catch (error) {
  const result = {
    ...(options ? { provider: options.provider } : {}), ...telemetry,
    result: 'refused-or-failed', code: error instanceof Refusal ? error.message : 'runtime-failed'
  }
  if (result.code === 'runtime-failed') {
    result.location = Number(error?.stack?.match(/smoke-session-loops\.mjs:(\d+)/)?.[1] ?? 0)
    if (['TypeError', 'RangeError', 'ReferenceError'].includes(error?.name)) result.category = error.name
  }
  process.exitCode = options ? 1 : 2
  if (result.code === 'cleanup-required-forced-stop') {
    process.stdout.write(JSON.stringify(result) + '\n', () => process.exit(1))
  } else emitResult(result)
}
