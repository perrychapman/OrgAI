import { lstatSync, mkdirSync, opendirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { isSafeId } from '../../shared/defaults'
import {
  DEFAULT_LEARNING, failures, tasks,
  type LearningPolicy, type LearningRequest, type LearningSnapshot, type Observation, type TaskShape
} from '../../shared/learning'
import { PROCEDURE_STEPS, type ProjectMemory } from '../../shared/projectMemory'
import { EFFORTS, SPECIALIST_COMPLEXITIES, isModelTier, isProjectKind, isVirtualProjectId } from '../../shared/types'
import { writeFileDurable } from './durableFs'
import { readProductMarker } from './productMarker'
import { storeSyncFor } from './shared/storeSync'
import { assertProfileLocation, readStaffingProfile, writeStaffingProfile } from './staffingProfile'

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000
const MAX_RUNS = 200
const MAX_ENTRIES = 1_000
const MAX_BATCH = 128
const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_SHARED_PROJECTS = 64
const MAX_SHARED_ENTRIES = 256
const MIN_LESSON_RUNS = 3

type Review = 'correct' | 'accept' | 'forget'
interface RunBatch {
  runId: string
  at: number
  entries: Observation[]
  review?: Review
}
interface State {
  version: 2
  projectId: string
  policy: LearningPolicy
  runs: RunBatch[]
  resetAt: number
  shareAfter: number
  /** Older runs may not record after an Off transition or after a forgotten run's tombstone ages out. */
  recordAfter?: number
}

const reviews = ['correct', 'accept', 'forget'] as const
const counts = ['tokens', 'cached', 'tools', 'depth', 'dependencies'] as const
const measurements = ['cost', 'duration', 'wait'] as const

function oneOf<T>(value: unknown, choices: readonly T[]): value is T {
  return choices.includes(value as T)
}

/** Accept own data properties only. Unknown fields and inherited values cannot affect a decision. */
function fields(
  value: unknown, required: readonly string[], optional: readonly string[] = []
): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return
  const result: Record<string, unknown> = Object.create(null)
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || (!required.includes(key) && !optional.includes(key))) return
    const prop = Object.getOwnPropertyDescriptor(value, key)
    if (!prop || !('value' in prop)) return
    result[key] = prop.value
  }
  if (required.every((key) => Object.hasOwn(result, key))) return result
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function count(value: unknown): value is number {
  return finite(value) && Number.isSafeInteger(value)
}

function modelId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && /^[!-~]+$/.test(value) && !value.startsWith('-')
}

function projectKey(value: unknown): value is string {
  return isSafeId(value) && !isVirtualProjectId(value) &&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(value)
}

function parsePolicy(value: unknown): LearningPolicy | undefined {
  const policy = fields(value, ['mode', 'autonomy', 'shareStats'], ['approved'])
  if (!policy || !oneOf(policy.mode, ['off', 'shadow', 'adaptive'] as const) ||
      !oneOf(policy.autonomy, ['ask', 'guided', 'automatic'] as const) ||
      typeof policy.shareStats !== 'boolean') return
  const result: LearningPolicy = { mode: policy.mode, autonomy: policy.autonomy, shareStats: policy.shareStats }
  if (policy.approved === undefined) return result
  const approved = fields(policy.approved, ['connection', 'model', 'maxUsd'])
  if (policy.mode !== 'adaptive' || policy.autonomy !== 'automatic' || !approved ||
      !isSafeId(approved.connection) || !modelId(approved.model) ||
      !finite(approved.maxUsd) || approved.maxUsd === 0) return
  result.approved = { connection: approved.connection, model: approved.model, maxUsd: approved.maxUsd }
  return result
}

function parseRequest(value: unknown): LearningRequest | undefined {
  const req = fields(value, ['projectId', 'action'], ['policy', 'runId'])
  if (!req || !projectKey(req.projectId)) return
  const { projectId, action } = req
  if (action === 'save') {
    const policy = parsePolicy(req.policy)
    if (policy && !Object.hasOwn(req, 'runId')) return { projectId, action, policy }
  } else if (oneOf(action, reviews)) {
    if (isSafeId(req.runId) && !Object.hasOwn(req, 'policy')) return { projectId, action, runId: req.runId }
  } else if (oneOf(action, ['read', 'reset', 'forgetShared'] as const) &&
      !Object.hasOwn(req, 'runId') && !Object.hasOwn(req, 'policy')) {
    return { projectId, action }
  }
}

function parseTask(value: unknown): TaskShape | undefined {
  const task = fields(value, ['kind', 'complexity', 'risky', 'ambiguous', 'parallel'])
  if (!task || !oneOf(task.kind, tasks) || !oneOf(task.complexity, ['small', 'standard', 'complex'] as const) ||
      typeof task.risky !== 'boolean' || typeof task.ambiguous !== 'boolean' || typeof task.parallel !== 'boolean') return
  return { kind: task.kind, complexity: task.complexity, risky: task.risky, ambiguous: task.ambiguous, parallel: task.parallel }
}

/** Read bounded, dense arrays of own data properties and copy only validated values. */
function uniqueList<T>(value: unknown, min: number, max: number, valid: (item: unknown) => item is T): T[] | undefined {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      value.length < min || value.length > max || Reflect.ownKeys(value).length !== value.length + 1) return
  const items = new Set<T>()
  for (let i = 0; i < value.length; i++) {
    const prop = Object.getOwnPropertyDescriptor(value, String(i))
    if (!prop || !('value' in prop) || !valid(prop.value) || items.has(prop.value)) return
    items.add(prop.value)
  }
  return [...items]
}

function digest(value: unknown): value is string {
  return typeof value === 'string' && value.length === 32 && /^[a-f0-9]{32}$/.test(value)
}

function anchor(value: unknown): value is string {
  return typeof value === 'string' && value.length === 65 && /^[a-f0-9]{32}:[a-f0-9]{32}$/.test(value)
}

function parseMemory(value: unknown): ProjectMemory | undefined {
  const memory = fields(value, ['kind', 'complexity', 'scope', 'topics', 'anchors', 'steps', 'result', 'applied'])
  if (!memory || !isProjectKind(memory.kind) || !oneOf(memory.complexity, SPECIALIST_COMPLEXITIES) ||
      !digest(memory.scope) || !oneOf(memory.result, ['accepted', 'revised', 'rejected'] as const) ||
      typeof memory.applied !== 'boolean') return
  const topics = uniqueList(memory.topics, 1, 16, digest)
  const anchors = uniqueList(memory.anchors, 0, 6, anchor)
  const steps = uniqueList(memory.steps, 1, 5, (step) => oneOf(step, PROCEDURE_STEPS))
  if (!topics || !anchors || !steps) return
  return { kind: memory.kind, complexity: memory.complexity, scope: memory.scope, topics, anchors, steps,
    result: memory.result, applied: memory.applied }
}

function parseEntry(value: unknown, now: number): Observation | undefined {
  const entry = fields(value, ['runId', 'at', 'task', 'roleId', 'model', 'connection', 'goal', 'outcome', 'agents', 'retries', 'interventions'],
    ['tier', 'effort', ...measurements, ...counts, 'failure', 'recovered', 'shadow', 'memory'])
  if (!entry || !isSafeId(entry.runId) || !count(entry.at) || entry.at > now || !isSafeId(entry.roleId) ||
      (entry.model !== '' && !modelId(entry.model)) || (entry.connection !== '' && !isSafeId(entry.connection)) ||
      !oneOf(entry.goal, ['balanced', 'speed', 'cost'] as const) ||
      !oneOf(entry.outcome, ['passed', 'failed', 'unknown', 'corrected'] as const) ||
      !count(entry.agents) || !count(entry.retries) || !count(entry.interventions)) return
  const task = parseTask(entry.task)
  if (!task) return
  const result: Observation = {
    runId: entry.runId, at: entry.at, task, roleId: entry.roleId, model: entry.model, connection: entry.connection,
    goal: entry.goal, outcome: entry.outcome, agents: entry.agents, retries: entry.retries, interventions: entry.interventions
  }
  if (entry.memory !== undefined) {
    const memory = parseMemory(entry.memory)
    if (!memory) return
    result.memory = memory
  }
  if (entry.tier !== undefined) {
    if (!isModelTier(entry.tier)) return
    result.tier = entry.tier
  }
  if (entry.effort !== undefined) {
    if (!oneOf(entry.effort, EFFORTS)) return
    result.effort = entry.effort
  }
  for (const key of counts) {
    if (entry[key] === undefined) continue
    if (!count(entry[key])) return
    result[key] = entry[key]
  }
  for (const key of measurements) {
    if (entry[key] === undefined) continue
    if (!finite(entry[key])) return
    result[key] = entry[key]
  }
  if (entry.failure !== undefined) {
    if (!oneOf(entry.failure, failures)) return
    result.failure = entry.failure
  }
  if (entry.recovered !== undefined) {
    if (typeof entry.recovered !== 'boolean') return
    result.recovered = entry.recovered
  }
  // Retain a fixed tier and effort pair only. Never persist a generated explanation.
  if (typeof entry.shadow === 'string' && /^(fast|everyday|deep|top) \/ (low|medium|high|xhigh|max)$/.test(entry.shadow)) result.shadow = entry.shadow
  return result
}

function parseBatch(values: unknown, now: number): RunBatch | undefined {
  if (!Array.isArray(values) || values.length === 0 || values.length > MAX_BATCH) return
  const entries: Observation[] = []
  let roots = 0
  let at = 0
  for (const value of values) {
    const entry = parseEntry(value, now)
    if (!entry || (entries.length > 0 && entry.runId !== entries[0].runId)) return
    if (entry.roleId === 'root' && ++roots > 1) return
    entries.push(entry)
    at = Math.max(at, entry.at)
  }
  return { runId: entries[0].runId, at, entries }
}

function fresh(projectId: string, corrupt = false): State {
  return {
    version: 2, projectId, policy: corrupt ? { mode: 'off', autonomy: 'ask', shareStats: false } : { ...DEFAULT_LEARNING },
    runs: [], resetAt: 0, shareAfter: 0
  }
}

/** Desktop IPC controls access. Also refuse standalone CLI data folders (including their data subdirectory). */
function desktopData(dataDir: string): boolean {
  const dir = resolve(dataDir)
  return [dir, dirname(dir)].every((path) => {
    const marker = readProductMarker(path)
    return marker.state === 'absent' || (marker.state === 'marked' && marker.product === 'orgai-desktop')
  })
}

function learningDir(dataDir: string, create = false): string {
  const dir = join(dataDir, 'learning')
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 })
  const info = lstatSync(dir, { throwIfNoEntry: false })
  if (info && (!info.isDirectory() || realpathSync.native(dir)!==join(realpathSync.native(dataDir),'learning'))) throw new Error('Invalid learning directory')
  return dir
}

/** Missing is the default policy. A damaged file supplies neither evidence nor authority. */
function readState(dir: string, projectId: string, now: number): State | undefined {
  try {
    const file = join(dir, projectId + '.json')
    const info = lstatSync(file, { throwIfNoEntry: false })
    if (!info) return fresh(projectId)
    if (!info.isFile() || info.nlink !== 1 || info.size > MAX_FILE_BYTES) return
    const content = readFileSync(file)
    if (content.length > MAX_FILE_BYTES) return
    const body = fields(JSON.parse(content.toString('utf8')), ['version', 'projectId', 'policy', 'runs', 'resetAt', 'shareAfter'], ['recordAfter'])
    if (!body || (body.version !== 1 && body.version !== 2) || body.projectId !== projectId || !count(body.resetAt) || !count(body.shareAfter) ||
        (body.recordAfter !== undefined && !count(body.recordAfter)) ||
        !Array.isArray(body.runs) || body.runs.length > MAX_RUNS) return
    const policy = parsePolicy(body.policy)
    if (!policy) return
    const state: State = { version: 2, projectId, policy, runs: [], resetAt: body.resetAt,
      shareAfter: body.shareAfter, recordAfter: body.recordAfter }
    const seen = new Set<string>()
    let total = 0
    for (const value of body.runs) {
      const run = fields(value, ['runId', 'at', 'entries'], ['review'])
      if (!run || !isSafeId(run.runId) || !count(run.at) || run.at > now || seen.has(run.runId) ||
          (run.review !== undefined && !oneOf(run.review, reviews))) return
      let batch: RunBatch
      if (run.review === 'forget') {
        if (!Array.isArray(run.entries) || run.entries.length !== 0) return
        batch = { runId: run.runId, at: run.at, entries: [], review: 'forget' }
      } else {
        const parsed = parseBatch(run.entries, now)
        if (!parsed || parsed.runId !== run.runId || parsed.at !== run.at) return
        batch = { ...parsed, review: run.review }
        if (body.version===1) for(const row of batch.entries) {
          if (row.roleId==='root' && row.outcome==='passed') row.outcome='unknown'
        }
      }
      total += batch.entries.length
      if (total > MAX_ENTRIES) return
      seen.add(run.runId)
      if (run.at > body.resetAt && run.at >= now - RETENTION_MS) state.runs.push(batch)
      else if (run.review === 'forget') advanceRecordingCutoff(state, run.at)
    }
    return state
  } catch {
    return
  }
}

function saveState(dataDir: string, state: State): void {
  const dir = learningDir(dataDir, true)
  const file = join(dir, state.projectId + '.json')
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (info && (!info.isFile() || info.nlink !== 1 || basename(realpathSync.native(file)) !== basename(file))) {
    throw new Error('Invalid learning file')
  }
  const data = JSON.stringify(state)
  if (Buffer.byteLength(data) > MAX_FILE_BYTES) throw new Error('Learning store limit exceeded')
  writeFileDurable(file, data)
}

function resolvedEntries(run: RunBatch): Observation[] {
  if (run.review === 'correct') {
    return run.entries.map(({ failure: _failure, recovered: _recovered, ...entry }) => ({ ...entry, outcome: 'corrected' }))
  }
  if (run.review === 'accept') {
    return run.entries.map((entry) => entry.roleId === 'root' && entry.outcome === 'unknown' && entry.failure === undefined
      ? { ...entry, outcome: 'passed' } : entry)
  }
  return run.entries
}

function lessonsFrom(entries: Observation[]): string[] {
  const groups = new Map<string, { runs: Set<string>; failed: boolean }>()
  for (const entry of entries) {
    if (entry.outcome === 'unknown' || entry.task.ambiguous || !entry.tier || !entry.effort) continue
    const scope = entry.roleId === 'root' ? 'run totals' : 'assignments'
    const label = entry.task.complexity + ' ' + entry.task.kind + ' ' + scope +
      ' at ' + entry.tier + ' tier and ' + entry.effort + ' effort'
    const group = groups.get(label) ?? { runs: new Set<string>(), failed: false }
    if (entry.outcome === 'passed' && entry.failure === undefined) group.runs.add(entry.runId)
    else group.failed = true
    groups.set(label, group)
  }
  return Array.from(groups)
    .filter(([, group]) => !group.failed && group.runs.size >= MIN_LESSON_RUNS)
    .sort((a, b) => b[1].runs.size - a[1].runs.size)
    .slice(0, 8)
    .map(([label, group]) => String(group.runs.size) + ' runs had verified passes for ' + label + '.')
}

function shares(state: State | undefined): state is State {
  return !!state && state.policy.mode !== 'off' && state.policy.shareStats
}

function advanceRecordingCutoff(state: State, at: number): void {
  state.recordAfter = Math.max(state.recordAfter ?? 0, at)
}

function allowsRecording(state: State, startedAt: number, now: number): boolean {
  return state.policy.mode !== 'off' && count(startedAt) && startedAt <= now &&
    startedAt > Math.max(state.resetAt, state.recordAfter ?? 0)
}

/** Observation's required metadata gets fixed placeholders. Shared rows are exclusively overhead samples. */
function overhead(entry: Observation): Observation {
  const result: Observation = {
    runId: '', at: 0, task: entry.task, roleId: '', model: '', connection: '', goal: 'balanced', outcome: 'unknown',
    agents: entry.agents, retries: entry.retries, interventions: entry.interventions
  }
  if (entry.tier !== undefined) result.tier = entry.tier
  if (entry.effort !== undefined) result.effort = entry.effort
  for (const key of counts) if (entry[key] !== undefined) result[key] = entry[key]
  for (const key of measurements) if (entry[key] !== undefined) result[key] = entry[key]
  return result
}

function collectShared(dir: string, state: State, now: number): Observation[] {
  if (!shares(state)) return []
  const result: Observation[] = []
  try {
    const scan = opendirSync(dir)
    try {
      for (let scanned = 0; scanned < MAX_SHARED_PROJECTS && result.length < MAX_SHARED_ENTRIES; scanned++) {
        const file = scan.readSync()
        if (!file) break
        if (!file.isFile() || !file.name.endsWith('.json')) continue
        const projectId = file.name.slice(0, -5)
        if (projectId === state.projectId || !projectKey(projectId)) continue
        const peer = readState(dir, projectId, now)
        if (!shares(peer)) continue
        for (const run of peer.runs) {
          if (run.review === 'correct' || run.review === 'forget') continue
          const root = run.entries.find((entry) => entry.roleId === 'root')
          if (!root || root.at <= peer.shareAfter || root.outcome === 'corrected') continue
          result.push(overhead(root))
          if (result.length === MAX_SHARED_ENTRIES) break
        }
      }
    } finally {
      scan.closeSync()
    }
    return result
  } catch {
    return []
  }
}

function snapshot(dir: string, state: State, now: number): LearningSnapshot {
  const entries = state.runs.flatMap(resolvedEntries)
  return {
    policy: state.policy, entries, shared: collectShared(dir, state, now).length,
    lessons: state.policy.mode === 'off' ? [] : lessonsFrom(entries)
  }
}

/** Desktop-only learning IPC. Validate the whole request before inspecting the filesystem. */
export function learningRequest(dataDir: string, req: LearningRequest): LearningSnapshot {
  return storeSyncFor(dataDir).locked(() => applyRequest(dataDir,req))
}

function applyRequest(dataDir: string, req: LearningRequest): LearningSnapshot {
  const request = parseRequest(req)
  if (!request) throw new Error('Invalid learning request')
  if (!desktopData(dataDir)) throw new Error('Learning is available in the desktop app only')
  const dir = learningDir(dataDir)
  const now = Date.now()
  const stored = readState(dir, request.projectId, now)
  const state = stored ?? fresh(request.projectId, true)
  switch (request.action) {
    case 'read':
      return snapshot(dir, state, now)
    case 'save':
      if ((state.policy.mode === 'off') !== (request.policy.mode === 'off')) advanceRecordingCutoff(state, now)
      state.policy = request.policy
      break
    case 'reset':
      state.runs = []
      state.resetAt = Math.max(state.resetAt, now)
      if (!stored) state.policy = { ...DEFAULT_LEARNING }
      break
    case 'forgetShared':
      state.policy = { ...state.policy, shareStats: false }
      state.shareAfter = Math.max(state.shareAfter, now)
      break
    case 'correct':
    case 'forget':
    case 'accept': {
      const run = state.runs.find((batch) => batch.runId === request.runId && batch.review !== 'forget')
      if (!run) return snapshot(dir, state, now)
      if (request.action==='accept' && !resolvedEntries(run).some(e=>e.roleId==='root' && e.outcome==='unknown' && !e.failure)) return snapshot(dir,state,now)
      run.review = request.action
      if (request.action === 'forget') run.entries = []
    }
  }
  // Remove stale defaults as well, so an erased or corrected result cannot still influence Shadow's baseline.
  if (request.action === 'reset' || request.action === 'forget' || request.action === 'correct') {
    assertProfileLocation(dataDir,request.projectId)
    const file = join(dir,request.projectId+'.json')
    const stat = lstatSync(file,{throwIfNoEntry:false})
    if (stat && (!stat.isFile() || stat.nlink!==1 || basename(realpathSync.native(file))!==basename(file))) throw new Error('Invalid learning file')
    const prior = readStaffingProfile(dataDir,request.projectId)
    const entries = 'runId' in request ? prior.entries.filter(e=>e.runId!==request.runId) : []
    if (entries.length !== prior.entries.length && !writeStaffingProfile(dataDir,request.projectId,{entries})) {
      throw new Error('Could not update staffing history.')
    }
    try { saveState(dataDir,state) } catch (error) {
      if (entries.length !== prior.entries.length && !writeStaffingProfile(dataDir,request.projectId,prior)) throw new Error('Learning update failed. Retry to reconcile staffing history.')
      throw error
    }
  } else saveState(dataDir, state)
  return snapshot(dir, state, now)
}

/** Desktop run-end recording is best effort. A batch replaces the run as a unit and retains user review. */
export function recordLearning(dataDir: string, projectId: string, entries: Observation[], startedAt?: number): void {
  try { storeSyncFor(dataDir).locked(() => recordBatch(dataDir, projectId, entries, startedAt)) }
  catch { /* A failed learning write never blocks run teardown. */ }
}

/** Check run eligibility without scanning peers or deriving a learning snapshot. */
export function canRecordLearning(dataDir: string, projectId: string, startedAt: number, runId?: string): boolean {
  if (!projectKey(projectId) || (runId !== undefined && !isSafeId(runId))) return false
  try {
    if (!desktopData(dataDir)) return false
    const now = Date.now()
    const state = readState(learningDir(dataDir), projectId, now)
    return !!state && allowsRecording(state, startedAt, now) &&
      !state.runs.some((run) => run.runId === runId && run.review === 'forget')
  } catch {
    return false
  }
}

function recordBatch(dataDir: string, projectId: string, entries: Observation[], startedAt?: number): void {
  if (!projectKey(projectId)) return
  try {
    if (!desktopData(dataDir)) return
    const now = Date.now()
    const state = readState(learningDir(dataDir), projectId, now)
    if (!state || state.policy.mode === 'off') return
    const batch = parseBatch(entries, now)
    if (!batch || batch.at < now - RETENTION_MS) return
    const started = startedAt === undefined ? batch.at : startedAt
    if (!allowsRecording(state, started, now) || started > batch.at) return
    const previous = state.runs.find((run) => run.runId === batch.runId)
    if (previous?.review === 'forget' || (previous && previous.at > batch.at)) return
    if (previous?.review) batch.review = previous.review
    const runs = [batch, ...state.runs.filter((run) => run.runId !== batch.runId)].sort((a, b) => b.at - a.at)
    let total = 0
    state.runs = runs.filter((run, index) => {
      total += run.entries.length
      const retained = index < MAX_RUNS && total <= MAX_ENTRIES
      if (!retained && run.review === 'forget') advanceRecordingCutoff(state, run.at)
      return retained
    })
    saveState(dataDir, state)
  } catch {
    // Learning must never interrupt a completed run.
  }
}

/** Pooled run totals for estimating harness overhead. Both source and destination must opt in. */
export function sharedLearning(dataDir: string, projectId: string): Observation[] {
  if (!projectKey(projectId)) return []
  try {
    if (!desktopData(dataDir)) return []
    const dir = learningDir(dataDir)
    const now = Date.now()
    const state = readState(dir, projectId, now)
    return shares(state) ? collectShared(dir, state, now) : []
  } catch {
    return []
  }
}
