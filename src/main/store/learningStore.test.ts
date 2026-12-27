import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LEARNING, type LearningPolicy, type LearningRequest, type Observation } from '../../shared/learning'
import type { ProjectMemory } from '../../shared/projectMemory'
import { canRecordLearning, learningRequest, recordLearning, sharedLearning } from './learningStore'

const now = Date.UTC(2026, 11, 19)
const day = 24 * 60 * 60 * 1000
let dataDir: string

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'orgai-learning-'))
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
})

afterEach(() => {
  vi.useRealTimers()
  rmSync(dataDir, { recursive: true, force: true })
})

function sample(runId: string, extra: Partial<Observation> = {}): Observation {
  return {
    runId, at: now - 1, roleId: 'root', model: 'provider/private-model', connection: 'private-connection',
    task: { kind: 'implementation', complexity: 'standard', risky: false, ambiguous: false, parallel: true },
    tier: 'everyday', effort: 'medium', goal: 'speed', outcome: 'passed',
    agents: 2, retries: 0, interventions: 0, wait: 125, ...extra
  }
}

function digest(index: number) {
  return index.toString(16).padStart(32, '0')
}

function practice(extra: Partial<ProjectMemory> = {}): ProjectMemory {
  return {
    kind: 'code', complexity: 'standard', scope: 'ab'.repeat(16), topics: [digest(1)],
    anchors: [digest(2) + ':' + digest(3)], steps: ['trace', 'verify'], result: 'accepted', applied: true, ...extra
  }
}

function setPolicy(projectId: string, patch: Partial<LearningPolicy>) {
  return learningRequest(dataDir, { projectId, action: 'save', policy: { ...DEFAULT_LEARNING, ...patch } })
}

function read(projectId = 'project') {
  return learningRequest(dataDir, { projectId, action: 'read' })
}

function change(action: 'correct' | 'accept' | 'forget', runId: string) {
  return learningRequest(dataDir, { projectId: 'project', action, runId })
}

const file = () => join(dataDir, 'learning', 'project.json')

describe('learning request validation', () => {
  it('rejects invalid actions, project paths, identifiers, extra fields and malformed policies before writing', () => {
    const invalid: unknown[] = [
      null, [], 'read', { action: 'read' },
      { projectId: 'project', action: 'export' },
      { projectId: '../other', action: 'reset' },
      { projectId: 'a\\b', action: 'read' },
      { projectId: 'NUL', action: 'reset' },
      { projectId: 'project', action: 'read', runId: undefined },
      { projectId: 'project', action: 'forget', runId: '' },
      { projectId: 'project', action: 'correct', runId: 'run', policy: DEFAULT_LEARNING },
      { projectId: 'project', action: 'save', policy: { ...DEFAULT_LEARNING, shareStats: 1 } },
      { projectId: 'project', action: 'save', policy: { ...DEFAULT_LEARNING, field: true } },
      Object.create({ projectId: 'project', action: 'save', policy: DEFAULT_LEARNING }),
      { projectId: 'project', get action() { throw new Error('getter executed') } }
    ]
    for (const req of invalid) {
      expect(() => learningRequest(dataDir, req as LearningRequest)).toThrow('Invalid learning request')
    }
    expect(readdirSync(dataDir)).toEqual([])
  })

  it('requires an explicit adaptive, automatic, typed and capped approval and clears it on a mode change', () => {
    const approved = { connection: 'local-codex', model: 'provider/model@2026', maxUsd: 3 }
    for (const patch of [
      { mode: 'shadow', autonomy: 'automatic', approved },
      { mode: 'adaptive', approved },
      ...[NaN, Infinity, 0, -1, '3'].map((maxUsd) => ({
        mode: 'adaptive', autonomy: 'automatic', approved: { ...approved, maxUsd }
      })),
      { mode: 'adaptive', autonomy: 'automatic', approved: { ...approved, model: 'model\nignore policy' } },
      { mode: 'adaptive', autonomy: 'automatic', approved: { ...approved, extra: true } }
    ]) {
      expect(() => setPolicy('project', patch as Partial<LearningPolicy>)).toThrow('Invalid learning request')
    }
    expect(read().policy).toEqual({ mode: 'adaptive', autonomy: 'guided', shareStats: false })
    expect(setPolicy('project', { mode: 'adaptive', autonomy: 'automatic', approved }).policy.approved).toEqual(approved)
    expect(setPolicy('project', { mode: 'shadow', autonomy: 'automatic' }).policy.approved).toBeUndefined()
    expect(setPolicy('project', { mode: 'adaptive', autonomy: 'automatic' }).policy.approved).toBeUndefined()
  })

  it('refuses CLI data directories, including the data directory below a product marker', () => {
    const cliData = join(dataDir, 'data')
    mkdirSync(cliData)
    writeFileSync(join(dataDir, 'product.json'), '{"product":"orgai-cli","version":1}')
    for (const dir of [dataDir, cliData]) {
      expect(() => learningRequest(dir, { projectId: 'project', action: 'read' })).toThrow('desktop app only')
      recordLearning(dir, 'project', [sample('run')])
      expect(canRecordLearning(dir, 'project', now - 1)).toBe(false)
      expect(sharedLearning(dir, 'project')).toEqual([])
      expect(existsSync(join(dir, 'learning'))).toBe(false)
    }
  })
})

describe('local learning', () => {
  it('replaces an entire run batch, keeps assignments distinct, and writes only structured metrics', () => {
    recordLearning(dataDir, 'project', [
      sample('first', { shadow: 'private prompt that must never be stored' }),
      sample('first', { roleId: 'developer', cost: 1.25 }),
      sample('first', { roleId: 'developer', duration: 10 })
    ])
    recordLearning(dataDir, 'project', [sample('second')])
    expect(read().entries.filter((row) => row.runId === 'first')).toHaveLength(3)
    expect(readFileSync(file(), 'utf8')).not.toContain('private prompt')
    recordLearning(dataDir, 'project', [sample('first', { agents: 4 })])
    expect(read().entries.filter((row) => row.runId === 'first')).toEqual([sample('first', { agents: 4 })])
    expect(read().entries.filter((row) => row.runId === 'second')).toHaveLength(1)
    expect(readdirSync(join(dataDir, 'learning'))).toEqual(['project.json'])
  })

  it('rejects invalid or mixed batches atomically and leaves history available after turning learning off', () => {
    recordLearning(dataDir, 'project', [sample('run')])
    const previous = readFileSync(file(), 'utf8')
    for (const entries of [
      [sample('run'), sample('different', { roleId: 'helper' })],
      [sample('run'), sample('run')],
      [sample('run', { cost: NaN })],
      [sample('run', { depth: -1 })],
      [sample('run', { task: { ...sample('run').task, ambiguous: 'no' } } as unknown as Partial<Observation>)],
      [sample('run', { at: now + 1 })],
      [sample('run', { at: now - 91 * day })]
    ]) recordLearning(dataDir, 'project', entries)
    expect(readFileSync(file(), 'utf8')).toBe(previous)

    setPolicy('project', { mode: 'off' })
    const off = readFileSync(file(), 'utf8')
    recordLearning(dataDir, 'project', [sample('off-run')])
    expect(readFileSync(file(), 'utf8')).toBe(off)
    expect(read().entries).toEqual([sample('run')])
    expect(read().lessons).toEqual([])
    expect(setPolicy('project', { mode: 'adaptive' }).entries).toEqual([sample('run')])
  })

  it('does not trust a version one green workflow as acceptance of the final result',()=>{
    recordLearning(dataDir,'project',[sample('old')])
    const data=JSON.parse(readFileSync(file(),'utf8'))
    writeFileSync(file(),JSON.stringify({...data,version:1}))
    expect(read().entries[0].outcome).toBe('unknown')
    expect(change('accept','old').entries[0].outcome).toBe('passed')
  })

  it('round-trips bounded project memory alongside historical metric rows', () => {
    const old = sample('old')
    const entry = sample('procedure', { memory: practice({
      kind: 'engagement', complexity: 'critical', result: 'revised', applied: false,
      topics: Array.from({ length: 16 }, (_, i) => digest(i)),
      anchors: Array.from({ length: 6 }, (_, i) => digest(i) + ':' + digest(i + 1)),
      steps: ['locate', 'compare', 'reconcile', 'exceptions', 'cite']
    }) })
    const minimal = sample('minimal', { memory: practice({ anchors: [], steps: ['verify'], result: 'rejected' }) })
    recordLearning(dataDir, 'project', [old])
    recordLearning(dataDir, 'project', [entry])
    recordLearning(dataDir, 'project', [minimal])
    expect(read().entries).toEqual([minimal, entry, old])
    expect(JSON.parse(readFileSync(file(), 'utf8')).runs[1].entries[0].memory).toEqual(entry.memory)
    expect(read('another-project').entries).toEqual([])
  })

  it('rejects malformed memory at ingestion and on disk without evaluating getters', () => {
    recordLearning(dataDir, 'project', [sample('run', { memory: practice() })])
    const previous = readFileSync(file(), 'utf8')
    const valid = practice()
    const getter = vi.fn(() => digest(1))
    const accessor = Object.defineProperty({ ...valid }, 'scope', { get: getter })
    const arrayAccessor = Object.defineProperty([digest(1)], '0', { get: getter })
    const invalid: unknown[] = [
      null, { ...valid, command: 'run arbitrary code' }, accessor, Object.create(valid),
      { ...valid, kind: 'assistant' }, { ...valid, complexity: 'small' }, { ...valid, applied: 1 },
      { ...valid, result: 'corrected' }, { ...valid, scope: 'AB'.repeat(16) }, { ...valid, scope: valid.scope + '\n' },
      { ...valid, topics: [] }, { ...valid, topics: new Array(1) }, { ...valid, topics: arrayAccessor },
      { ...valid, topics: Object.assign([digest(1)], { text: 'private text' }) },
      { ...valid, topics: [digest(1), digest(1)] }, { ...valid, topics: ['README.md'] },
      { ...valid, topics: Array.from({ length: 17 }, (_, i) => digest(i)) },
      { ...valid, anchors: [digest(1)] }, { ...valid, anchors: [valid.anchors[0], valid.anchors[0]] },
      { ...valid, anchors: Array.from({ length: 7 }, (_, i) => digest(i) + ':' + digest(i + 1)) },
      { ...valid, steps: [] }, { ...valid, steps: ['locate', 'locate'] }, { ...valid, steps: ['arbitrary command'] },
      { ...valid, steps: ['locate', 'trace', 'compare', 'isolate', 'verify', 'cite'] }
    ]
    for (const memory of invalid) {
      recordLearning(dataDir, 'project', [sample('run'), sample('run', { roleId: 'helper', memory: memory as ProjectMemory })])
      expect(readFileSync(file(), 'utf8')).toBe(previous)
    }
    expect(getter).not.toHaveBeenCalled()
    const stored = JSON.parse(previous)
    stored.runs[0].entries[0].memory.steps = ['hidden instructions']
    writeFileSync(file(), JSON.stringify(stored))
    expect(read()).toMatchObject({ policy: { mode: 'off' }, entries: [] })
    expect(canRecordLearning(dataDir, 'project', now - 1)).toBe(false)
  })

  it('refuses redirected staffing history before mutating learning',()=>{
    recordLearning(dataDir,'project',[sample('run')])
    const target=join(dataDir,'unrelated')
    mkdirSync(target)
    symlinkSync(target,join(dataDir,'staffing'),process.platform==='win32'?'junction':'dir')
    expect(()=>change('forget','run')).toThrow('Invalid staffing directory')
    expect(read().entries).toHaveLength(1)
    expect(readdirSync(target)).toEqual([])
  })
  it('retains review decisions across retries, accepts only unknown run totals, and forgets the whole run', () => {
    const root = sample('run', { outcome: 'unknown' })
    const memory = practice({ result: 'revised' })
    const assignment = sample('run', { roleId: 'helper', outcome: 'unknown', memory })
    recordLearning(dataDir, 'project', [root, assignment])
    expect(change('accept', 'run').entries.map((entry) => entry.outcome)).toEqual(['passed', 'unknown'])
    recordLearning(dataDir, 'project', [root, assignment])
    expect(read().entries[0].outcome).toBe('passed')
    expect(change('correct', 'run').entries.map((entry) => entry.outcome)).toEqual(['corrected', 'corrected'])
    recordLearning(dataDir, 'project', [root, assignment])
    expect(read().entries[0].outcome).toBe('corrected')
    expect(read().entries[1]).toMatchObject({ outcome: 'corrected', memory })
    expect(change('forget', 'run').entries).toEqual([])
    expect(readFileSync(file(), 'utf8')).not.toContain(root.model)
    expect(readFileSync(file(), 'utf8')).not.toContain(memory.scope)
    expect(canRecordLearning(dataDir, 'project', now - 1, 'run')).toBe(false)
    recordLearning(dataDir, 'project', [root, assignment], now - 1)
    expect(read().entries).toEqual([])
    recordLearning(dataDir, 'project', [sample('failed', { outcome: 'failed', failure: 'reasoning' })])
    expect(change('accept', 'failed').entries[0].outcome).toBe('failed')
  })

  it('keeps the latest bounded history, expires old runs, and resets history without changing a valid policy', () => {
    const policy = setPolicy('project', { mode: 'adaptive' }).policy
    const forgotten = sample('forgotten', { at: now - 400, memory: practice() })
    recordLearning(dataDir, 'project', [forgotten])
    change('forget', forgotten.runId)
    for (let n = 1; n <= 203; n++) {
      recordLearning(dataDir, 'project', [sample('run-' + n, { at: now - 300 + n, memory: practice() })])
    }
    expect(read().entries).toHaveLength(200)
    expect(read().entries[0]).toMatchObject({ runId: 'run-203', memory: practice() })
    expect(read().entries.at(-1)?.runId).toBe('run-4')
    recordLearning(dataDir, 'project', [{ ...forgotten, at: now }], forgotten.at - 1)
    expect(read().entries.some((entry) => entry.runId === forgotten.runId)).toBe(false)
    vi.setSystemTime(now + 91 * day)
    expect(read().entries).toEqual([])
    const entry = sample('next', { at: Date.now() })
    recordLearning(dataDir, 'project', [entry])
    expect(read().entries).toEqual([entry])
    expect(readFileSync(file(), 'utf8')).not.toContain(practice().scope)
    expect(learningRequest(dataDir, { projectId: 'project', action: 'reset' })).toEqual({
      policy, entries: [], lessons: [], shared: 0
    })
    recordLearning(dataDir, 'project', [entry])
    expect(read().entries).toEqual([])
    vi.setSystemTime(Date.now() + 1)
    const newer = sample('newer', { at: Date.now() })
    recordLearning(dataDir, 'project', [newer])
    expect(read().entries).toEqual([newer])
  })

  it('ignores late writes from runs invalidated by Off or Reset', () => {
    const memory = practice()
    const prior = sample('prior', { memory })
    recordLearning(dataDir, 'project', [prior], now - 10)
    expect(setPolicy('project', { mode: 'off' }).entries).toEqual([prior])
    vi.setSystemTime(now + 1)
    expect(canRecordLearning(dataDir, 'project', Date.now())).toBe(false)
    recordLearning(dataDir, 'project', [sample('off', { at: Date.now(), memory: practice() })], now - 1)
    vi.setSystemTime(now + 2)
    expect(setPolicy('project', { mode: 'adaptive' }).entries).toEqual([prior])
    vi.setSystemTime(now + 3)
    for (const startedAt of [now - 1, now, now + 1, now + 2]) {
      expect(canRecordLearning(dataDir, 'project', startedAt)).toBe(false)
      recordLearning(dataDir, 'project', [sample('late', { at: Date.now(), memory: practice() })], startedAt)
    }
    expect(read().entries).toEqual([prior])
    const startedAt = Date.now()
    expect(canRecordLearning(dataDir, 'project', startedAt)).toBe(true)
    learningRequest(dataDir, { projectId: 'project', action: 'reset' })
    vi.setSystemTime(now + 4)
    const afterReset = sample('after-reset', { at: Date.now(), memory: practice() })
    recordLearning(dataDir, 'project', [afterReset], startedAt)
    expect(canRecordLearning(dataDir, 'project', startedAt)).toBe(false)
    expect(read().entries).toEqual([])
    expect(readFileSync(file(), 'utf8')).not.toContain(memory.scope)
    recordLearning(dataDir, 'project', [afterReset], Date.now())
    expect(read().entries).toEqual([afterReset])
  })

  it('fails closed for corrupt, foreign and oversized state and permits an explicit reset', () => {
    setPolicy('project', { mode: 'adaptive', autonomy: 'automatic', approved: { connection: 'private', model: 'm', maxUsd: 2 } })
    recordLearning(dataDir, 'project', [sample('run')])
    const valid = JSON.parse(readFileSync(file(), 'utf8'))
    const broken = [
      '{',
      JSON.stringify({ ...valid, version: 3 }),
      JSON.stringify({ ...valid, projectId: 'other' }),
      JSON.stringify({ ...valid, policy: { ...valid.policy, autonomy: 'guided' } }),
      JSON.stringify({ ...valid, runs: [{ ...valid.runs[0], entries: [sample('run', { tokens: -1 })] }] }),
      ' '.repeat(2 * 1024 * 1024 + 1)
    ]
    for (const text of broken) {
      writeFileSync(file(), text)
      expect(read()).toEqual({ policy: { mode: 'off', autonomy: 'ask', shareStats: false }, entries: [], lessons: [], shared: 0 })
      recordLearning(dataDir, 'project', [sample('new')])
      expect(readFileSync(file(), 'utf8')).toBe(text)
    }
    expect(learningRequest(dataDir, { projectId: 'project', action: 'reset' }).policy).toEqual(DEFAULT_LEARNING)
  })

  it('refuses a linked learning directory', () => {
    const target = join(dataDir, 'redirected')
    mkdirSync(target)
    symlinkSync(target, join(dataDir, 'learning'), 'junction')
    recordLearning(dataDir, 'project', [sample('run')])
    expect(() => setPolicy('project', { shareStats: true })).toThrow('Invalid learning directory')
    expect(readdirSync(target)).toEqual([])
  })

  it('derives fixed lessons from distinct runs with verified outcomes', () => {
    recordLearning(dataDir, 'project', [
      sample('one'), ...Array.from({ length: 3 }, () => sample('one', { roleId: 'helper' }))
    ])
    recordLearning(dataDir, 'project', [sample('unknown', { outcome: 'unknown' })])
    recordLearning(dataDir, 'project', [sample('two')])
    expect(read().lessons).toEqual([])
    expect(change('accept', 'unknown').lessons).toEqual([
      '3 runs had verified passes for standard implementation run totals at everyday tier and medium effort.'
    ])
    expect(change('correct', 'one').lessons).toEqual([])
  })
})

describe('shared learning', () => {
  it('requires opt-in on both sides, shares only anonymized run totals, and excludes the requesting project', () => {
    recordLearning(dataDir, 'source-private', [
      sample('run-private', { cost: 2.5, failure: 'transient', recovered: true, shadow: 'private text', memory: practice() }),
      sample('run-private', { roleId: 'private-role', wait: 9999 })
    ])
    recordLearning(dataDir, 'recipient', [sample('own', { wait: 9999 })])
    setPolicy('recipient', { shareStats: true })
    expect(sharedLearning(dataDir, 'recipient')).toEqual([])
    setPolicy('source-private', { shareStats: true })
    const pooled = sharedLearning(dataDir, 'recipient')
    expect(pooled).toEqual([{
      runId: '', at: 0, task: sample('run').task, roleId: '', model: '', connection: '', goal: 'balanced',
      outcome: 'unknown', agents: 2, retries: 0, interventions: 0, effort: 'medium', tier: 'everyday', wait: 125, cost: 2.5
    }])
    expect(read('recipient').shared).toBe(1)
    expect(read('recipient').entries.every((entry) => entry.memory === undefined)).toBe(true)
    expect(sharedLearning(dataDir, 'unregistered')).toEqual([])
    setPolicy('source-private', { mode: 'off', shareStats: true })
    expect(sharedLearning(dataDir, 'recipient')).toEqual([])
    setPolicy('source-private', { shareStats: true })
    setPolicy('recipient', { shareStats: false })
    expect(sharedLearning(dataDir, 'recipient')).toEqual([])
  })

  it('forgets existing contributions and opts out without deleting local evidence', () => {
    setPolicy('project', { shareStats: true })
    setPolicy('peer', { shareStats: true })
    recordLearning(dataDir, 'project', [sample('old')])
    expect(read('peer').shared).toBe(1)
    expect(learningRequest(dataDir, { projectId: 'project', action: 'forgetShared' })).toMatchObject({
      policy: { shareStats: false }, shared: 0, entries: [sample('old')]
    })
    setPolicy('project', { shareStats: true })
    expect(read('peer').shared).toBe(0)
    vi.setSystemTime(now + 2)
    recordLearning(dataDir, 'project', [sample('new', { at: now + 1 })])
    expect(read('peer').shared).toBe(1)
    change('correct', 'new')
    expect(read('peer').shared).toBe(0)
    expect(read().entries).toHaveLength(2)
  })
})
