import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type { ImageAttachment, RunRecord, RunSummary, RunUsage, TranscriptEntry } from '@shared/types'
import { RunStore, cleanRunOverrides, normalizeCrashedRunSummary } from './runs'
import { runDigester } from './runDigest'

let dataDir: string

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'orgai-runs-'))
})

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true })
})

function run(id: string, over: Partial<RunSummary> = {}): RunSummary {
  return { id, projectId: 'p1', kind: 'work', prompt: `prompt ${id}`, status: 'finished', startedAt: 1000, totalCostUsd: 0, ...over }
}

function record(summary: RunSummary, over: Partial<RunRecord> = {}): RunRecord {
  return { summary, agents: {}, transcript: [], logs: [], ...over }
}

const recordFiles = (): string[] => (existsSync(join(dataDir, 'runs')) ? readdirSync(join(dataDir, 'runs')).sort() : [])

describe('RunStore', () => {
  it('strips untrusted desktop projections and invalidates history on index overflow', () => {
    const runs = Array.from({ length: 500 }, (_, i) => ({ ...run('r' + i), answeredDecisions: 'malformed' }))
    writeFileSync(join(dataDir, 'runs.json'), JSON.stringify({ version: 1, runs }))
    const s = new RunStore(dataDir)
    expect(s.list('p1')[0].answeredDecisions).toBeUndefined()
    expect(s.desktopList('p1')[0].answeredDecisions).toBeUndefined()
    s.recordDecision({ type: 'permission.resolved', runId: 'r0', requestId: 'p', scope: 'once' })
    const evicted = vi.fn()
    s.onHistoryEvicted = evicted
    s.upsert(run('newest'))
    expect(evicted).toHaveBeenCalledWith('r0')
  })
  it('keeps only closed outcomes, follows promotions and refuses late answers after deletion', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('a', { projectId: 'chat' }))
    const event = { type: 'question.resolved', runId: 'a', questionId: 'q', answer: { selected: [], text: 'private text' } } as const
    s.recordDecision({ ...event, answer: { selected: [], text: 'private text' } })
    s.recordDecision({ ...event, questionId: 'cancel', answer: { selected: [] }, cancelled: true })
    expect(readFileSync(join(dataDir, 'runs.json'), 'utf8')).not.toContain('private text')
    expect(s.list('chat')[0].answeredDecisions).toBeUndefined()
    s.moveToProject(['a'], 'new')
    const reopened = new RunStore(dataDir)
    expect(reopened.desktopList('new')[0].answeredDecisions).toEqual([expect.objectContaining({ key: 'q', outcome: 'Answered' })])
    reopened.removeProject('new')
    reopened.recordDecision({ ...event, answer: { selected: [] } })
    expect(JSON.parse(readFileSync(join(dataDir, 'runs.json'), 'utf8')).decisions).toBeUndefined()
  })

  it('limits history to the latest 500 decisions and expires after 30 days', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('a'))
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      const file = join(dataDir, 'runs.json')
      const decisions = Array.from({ length: 500 }, (_, i) => ({ runId: 'a', key: String(i), kind: 'permission', at: now, outcome: 'Allowed once' }))
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), decisions }))
      const loaded = new RunStore(dataDir)
      loaded.recordDecision({ type: 'permission.resolved', runId: 'a', requestId: '500', scope: 'once' })
      const rows = loaded.desktopList('p1')[0].answeredDecisions!
      expect(rows).toHaveLength(500)
      expect(rows[0].key).toBe('500')
      clock.mockReturnValue(now + 30 * 86_400_000)
      expect(loaded.desktopList('p1')[0].answeredDecisions).toBeUndefined()
    } finally {
      clock.mockRestore()
    }
  })
  it('upserts and lists runs per project, newest first', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('a', { startedAt: 1 }))
    s.upsert(run('b', { startedAt: 3 }))
    s.upsert(run('c', { startedAt: 2, projectId: 'p2' }))
    s.upsert(run('a', { startedAt: 1, prompt: 'updated' }))
    expect(s.list('p1').map((r) => r.id)).toEqual(['b', 'a'])
    expect(s.list('p1')[1].prompt).toBe('updated')
    expect(s.list('p2').map((r) => r.id)).toEqual(['c'])
    expect(s.list('nope')).toEqual([])
    expect(s.allProjectIds().sort()).toEqual(['p1', 'p1', 'p2'])
  })

  it('persists to runs.json and reloads', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('a'))
    const onDisk = JSON.parse(readFileSync(join(dataDir, 'runs.json'), 'utf8'))
    expect(onDisk.version).toBe(1)
    expect(onDisk.runs).toHaveLength(1)
    expect(new RunStore(dataDir).list('p1').map((r) => r.id)).toEqual(['a'])
  })

  it('marks runs left live by a previous session as finished on load', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('live', { status: 'running' }))
    s.upsert(run('bad', { status: 'error' }))
    s.upsert(run('done', { status: 'finished', sessionId: 'sess' }))
    const reloaded = new RunStore(dataDir).list('p1')
    const live = reloaded.find((r) => r.id === 'live')!
    expect(live.status).toBe('finished')
    expect(live.endedAt).toBeTypeOf('number')
    expect(live.endedWithApp).toBe(true)
    expect(live.endedBy).toBe('app')
    expect(reloaded.find((r) => r.id === 'done')!.endedBy).toBeUndefined()
    expect(reloaded.find((r) => r.id === 'bad')!.status).toBe('error')
    expect(reloaded.find((r) => r.id === 'bad')!.endedWithApp).toBeUndefined()
    expect(reloaded.find((r) => r.id === 'done')!.endedWithApp).toBeUndefined()
  })

  it('keeps a valid endedBy and drops junk values on load', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('user', { status: 'finished', endedBy: 'user' }))
    s.upsert(run('app', { status: 'finished', endedBy: 'app', endedWithApp: true }))
    s.upsert(run('junk', { status: 'finished', endedBy: 'someone' as never }))
    s.upsert(run('obj', { status: 'error', endedBy: { x: 1 } as never }))
    const reloaded = new RunStore(dataDir)
    expect(reloaded.get('user')!.endedBy).toBe('user')
    expect(reloaded.get('app')!.endedBy).toBe('app')
    expect('endedBy' in reloaded.get('junk')!).toBe(false)
    expect('endedBy' in reloaded.get('obj')!).toBe(false)
  })

  it('keeps an End session under way as the user\'s end at boot', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('stopping', { status: 'stopping', endedBy: 'user' }))
    s.upsert(run('idle-user', { status: 'idle', endedBy: 'user', endedWhile: 'waiting' }))
    const reloaded = new RunStore(dataDir)
    for (const id of ['stopping', 'idle-user']) {
      const r = reloaded.get(id)!
      expect(r).toMatchObject({ status: 'finished', endedBy: 'user' })
      expect(r.endedAt).toBeTypeOf('number')
      expect('endedWithApp' in r).toBe(false)
      expect('endedWhile' in r).toBe(false)
    }
  })

  it('normalizes endedWithApp: exactly true, only with endedBy app, and a legacy flag gets endedBy app', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('legacy', { status: 'finished', endedWithApp: true }))
    s.upsert(run('user', { status: 'finished', endedBy: 'user', endedWithApp: true }))
    s.upsert(run('junk', { status: 'finished', endedBy: 'app', endedWithApp: 'yes' as never }))
    s.upsert(run('false', { status: 'finished', endedWithApp: false as never }))
    const reloaded = new RunStore(dataDir)
    expect(reloaded.get('legacy')).toMatchObject({ endedBy: 'app', endedWithApp: true })
    expect(reloaded.get('user')!.endedBy).toBe('user')
    expect('endedWithApp' in reloaded.get('user')!).toBe(false)
    expect('endedWithApp' in reloaded.get('junk')!).toBe(false)
    expect(reloaded.get('junk')!.endedBy).toBe('app')
    expect('endedWithApp' in reloaded.get('false')!).toBe(false)
    expect('endedBy' in reloaded.get('false')!).toBe(false)
  })

  it('drops index entries that are not objects with a string id instead of throwing', () => {
    mkdirSync(dataDir, { recursive: true })
    writeFileSync(join(dataDir, 'runs.json'), JSON.stringify({ version: 1, runs: [null, 3, 'x', [], { id: 7 }, run('ok', { status: 'running' })] }))
    const reloaded = new RunStore(dataDir)
    expect(reloaded.list('p1').map((r) => r.id)).toEqual(['ok'])
    expect(reloaded.get('ok')).toMatchObject({ status: 'finished', endedBy: 'app', endedWithApp: true, endedWhile: 'working' })
  })

  it('reads a runs.json of null or without a runs array as empty', () => {
    mkdirSync(dataDir, { recursive: true })
    writeFileSync(join(dataDir, 'runs.json'), 'null')
    expect(new RunStore(dataDir).list('p1')).toEqual([])
    writeFileSync(join(dataDir, 'runs.json'), JSON.stringify({ runs: { id: 'a' } }))
    expect(new RunStore(dataDir).list('p1')).toEqual([])
  })

  it('derives endedWhile from the status as saved and drops junk values', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('idle', { status: 'idle' }))
    s.upsert(run('starting', { status: 'starting' }))
    s.upsert(run('running', { status: 'running' }))
    s.upsert(run('stopping', { status: 'stopping' }))
    s.upsert(run('paused', { status: 'paused', endedWhile: 'working' }))
    s.upsert(run('kept', { status: 'finished', endedBy: 'app', endedWithApp: true, endedWhile: 'waiting' }))
    s.upsert(run('junk', { status: 'finished', endedBy: 'app', endedWithApp: true, endedWhile: 'sleeping' as never }))
    s.upsert(run('user', { status: 'finished', endedBy: 'user', endedWhile: 'working' }))
    s.upsert(run('own', { status: 'finished', endedWhile: { x: 1 } as never }))
    const reloaded = new RunStore(dataDir)
    expect(reloaded.get('idle')!.endedWhile).toBe('idle')
    for (const id of ['starting', 'running', 'stopping']) expect(reloaded.get(id)!.endedWhile).toBe('working')
    expect(reloaded.get('kept')!.endedWhile).toBe('waiting')
    for (const id of ['paused', 'junk', 'user', 'own']) expect(id + ':' + ('endedWhile' in reloaded.get(id)!)).toBe(id + ':false')
  })

  it('finishes a paused run on load but keeps when it could continue', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('paused', { status: 'paused', pausedUntil: 5000, pauseReason: 'limit', autoResume: true }))
    const reloaded = new RunStore(dataDir).get('paused')!
    expect(reloaded).toMatchObject({ status: 'finished', pausedUntil: 5000, pauseReason: 'limit', endedWithApp: true, endedBy: 'app' })
    expect(reloaded.autoResume).toBeUndefined()
  })

  it('defaults a missing kind to work and survives a corrupt index', () => {
    writeFileSync(join(dataDir, 'runs.json'), JSON.stringify({ runs: [{ ...run('old'), kind: undefined }] }), 'utf8')
    expect(new RunStore(dataDir).list('p1')[0].kind).toBe('work')
    writeFileSync(join(dataDir, 'runs.json'), '{not json', 'utf8')
    expect(new RunStore(dataDir).list('p1')).toEqual([])
  })

  it('saves and reads records, with the index winning for status', () => {
    const s = new RunStore(dataDir)
    const summary = run('r1', { status: 'running' })
    s.upsert(summary)
    s.saveRecord(record(summary, { logs: [{ at: 1, level: 'info', message: 'hello' }] }))
    s.upsert({ ...summary, status: 'finished', endedAt: 5 })
    const got = s.getRecord('r1')!
    expect(got.summary.status).toBe('finished')
    expect(got.summary.endedAt).toBe(5)
    expect(got.logs[0].message).toBe('hello')
    expect(s.getRecord('missing')).toBeNull()
  })

  it('returns a record that is not in the index as stored', () => {
    const s = new RunStore(dataDir)
    s.saveRecord(record(run('loose', { status: 'running' })))
    expect(s.getRecord('loose')!.summary.status).toBe('running')
  })

  it('trims long logs and sanitizes record file names', () => {
    const s = new RunStore(dataDir)
    const logs = Array.from({ length: 450 }, (_, i) => ({ at: i, level: 'info' as const, message: `l${i}` }))
    s.saveRecord(record(run('a/b:c'), { logs }))
    expect(recordFiles()).toEqual(['a_b_c.json'])
    const got = s.getRecord('a/b:c')!
    expect(got.logs).toHaveLength(400)
    expect(got.logs[0].message).toBe('l50')
  })

  it('removes a project with its records', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('a'))
    s.upsert(run('b', { projectId: 'p2' }))
    s.saveRecord(record(run('a')))
    s.saveRecord(record(run('b', { projectId: 'p2' })))
    expect(s.removeProject('p1')).toBe(1)
    expect(s.list('p1')).toEqual([])
    expect(recordFiles()).toEqual(['b.json'])
    expect(s.removeProject('p1')).toBe(0)
    expect(new RunStore(dataDir).list('p2')).toHaveLength(1)
  })

  it('prunes old finished runs per project, keeping live ones and at least one', () => {
    const s = new RunStore(dataDir)
    for (let i = 1; i <= 5; i++) {
      const r = run(`r${i}`, { startedAt: i, status: i === 1 ? 'running' : 'finished' })
      s.upsert(r)
      s.saveRecord(record(r))
    }
    s.upsert(run('q1', { projectId: 'p2', startedAt: 1 }))
    s.upsert(run('q2', { projectId: 'p2', startedAt: 2 }))
    const removed = s.prune((projectId) => (projectId === 'p1' ? 2 : 0))
    // p1 keeps r5, r4 and the live r1; p2 keeps at least one (q2).
    expect(removed).toBe(3)
    expect(s.list('p1').map((r) => r.id)).toEqual(['r5', 'r4', 'r1'])
    expect(s.list('p2').map((r) => r.id)).toEqual(['q2'])
    expect(recordFiles()).toEqual(['r1.json', 'r4.json', 'r5.json'])
    expect(s.prune(() => 10)).toBe(0)
  })

  it('sweeps record files nobody indexes', () => {
    const s = new RunStore(dataDir)
    expect(s.sweepOrphans()).toBe(0)
    s.upsert(run('kept'))
    s.saveRecord(record(run('kept')))
    s.saveRecord(record(run('orphan')))
    mkdirSync(join(dataDir, 'runs'), { recursive: true })
    writeFileSync(join(dataDir, 'runs', 'notes.txt'), 'not a record', 'utf8')
    expect(s.sweepOrphans()).toBe(1)
    expect(recordFiles()).toEqual(['kept.json', 'notes.txt'])
  })
})

describe('RunStore image store', () => {
  it('externalizes and hydrates returned images in ordered parts and assistant output', () => {
    const store = new RunStore(dataDir)
    const data = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64')
    const image: ImageAttachment = { mediaType: 'image/png', data }
    const transcript: TranscriptEntry[] = [
      { id: 't', agentId: 'root', at: 1, block: { kind: 'tool_result', toolUseId: 'use', content: 'before\n[Image]\nafter', isError: false, parts: [{ type: 'text', text: 'before' }, { type: 'media', media: { kind: 'image', image } }, { type: 'text', text: 'after' }] } },
      { id: 'a', agentId: 'root', at: 2, block: { kind: 'media', media: { kind: 'image', image } } }
    ]
    store.saveRecord(record(run('returned'), { transcript }))
    const raw = readFileSync(join(dataDir, 'runs', 'returned.json'), 'utf8')
    expect(raw).not.toContain(data)
    expect(raw).toContain('ref')
    expect(readdirSync(join(dataDir, 'runs', 'returned', 'images'))).toHaveLength(1)
    expect(store.getRecord('returned')?.transcript).toEqual(transcript)
    expect(image.data).toBe(data)
    rmSync(join(dataDir, 'runs', 'returned', 'images'), { recursive: true })
    const missing = store.getRecord('returned')!
    expect(JSON.stringify(missing.transcript)).not.toContain(data)
    expect(JSON.stringify(missing.transcript)).not.toContain('"ref"')
    expect(JSON.stringify(missing.transcript)).toContain('"data":""')
  })

  it('externalizes and rehydrates returned playback bytes', () => {
    const store = new RunStore(dataDir)
    const data = Buffer.from('RIFF1234WAVEfmt ').toString('base64')
    const transcript: TranscriptEntry[] = [{ id: 'a', agentId: 'root', at: 1, block: {
      kind: 'media', media: { kind: 'playback', clip: { mediaType: 'audio/wav', data } }
    } }]
    store.saveRecord(record(run('audio'), { transcript }))
    expect(readFileSync(join(dataDir, 'runs', 'audio.json'), 'utf8')).not.toContain(data)
    expect(store.getRecord('audio')?.transcript).toEqual(transcript)
  })

  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64')
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]).toString('base64')
  const sha = (b64: string): string => createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex')
  const imagesDir = (id: string): string => join(dataDir, 'runs', id, 'images')
  const userEntry = (id: string, images: ImageAttachment[]): TranscriptEntry => ({ id, agentId: 'root', at: 1, block: { kind: 'user', text: 'look', images } })
  const imagesOf = (r: RunRecord, i = 0): ImageAttachment[] => {
    const b = r.transcript[i].block
    return b.kind === 'user' ? (b.images ?? []) : []
  }

  it('writes images to disk once and persists refs without data, leaving the input untouched', () => {
    const s = new RunStore(dataDir)
    const png: ImageAttachment = { mediaType: 'image/png', data: PNG, name: 'a.png' }
    const rec = record(run('r1'), { transcript: [userEntry('e1', [png, { mediaType: 'image/jpeg', data: JPEG }]), userEntry('e2', [{ ...png }])] })
    s.saveRecord(rec)
    s.saveRecord(rec)
    expect(png.data).toBe(PNG)
    expect(png.ref).toBeUndefined()
    expect(readdirSync(imagesDir('r1')).sort()).toEqual([`${sha(PNG)}.png`, `${sha(JPEG)}.jpg`].sort())
    expect(readFileSync(join(imagesDir('r1'), `${sha(PNG)}.png`)).toString('base64')).toBe(PNG)
    const raw = readFileSync(join(dataDir, 'runs', 'r1.json'), 'utf8')
    expect(raw).not.toContain(PNG)
    expect(imagesOf(JSON.parse(raw) as RunRecord)).toEqual([
      { mediaType: 'image/png', data: '', name: 'a.png', ref: `${sha(PNG)}.png` },
      { mediaType: 'image/jpeg', data: '', ref: `${sha(JPEG)}.jpg` }
    ])
  })

  it('rehydrates data on load and drops refs; re-saving a loaded record keeps one file', () => {
    const s = new RunStore(dataDir)
    s.saveRecord(record(run('r1'), { transcript: [userEntry('e1', [{ mediaType: 'image/png', data: PNG, name: 'a.png' }])] }))
    const got = new RunStore(dataDir).getRecord('r1')!
    expect(imagesOf(got)).toEqual([{ mediaType: 'image/png', data: PNG, name: 'a.png' }])
    s.saveRecord(got)
    expect(readdirSync(imagesDir('r1'))).toEqual([`${sha(PNG)}.png`])
  })

  it('leaves data empty for a missing file or a ref that escapes the store', () => {
    const s = new RunStore(dataDir)
    s.saveRecord(record(run('r1'), { transcript: [userEntry('e1', [{ mediaType: 'image/png', data: PNG }])] }))
    rmSync(imagesDir('r1'), { recursive: true })
    writeFileSync(join(dataDir, 'secret.png'), 'x')
    const file = join(dataDir, 'runs', 'r1.json')
    const onDisk = JSON.parse(readFileSync(file, 'utf8')) as RunRecord
    imagesOf(onDisk).push({ mediaType: 'image/png', data: '', ref: '../../secret.png' })
    writeFileSync(file, JSON.stringify(onDisk))
    expect(imagesOf(s.getRecord('r1')!)).toEqual([
      { mediaType: 'image/png', data: '' },
      { mediaType: 'image/png', data: '' }
    ])
  })

  it('loads legacy records with inline data unchanged', () => {
    const legacy = record(run('old'), { transcript: [userEntry('e1', [{ mediaType: 'image/png', data: PNG }])] })
    mkdirSync(join(dataDir, 'runs'), { recursive: true })
    writeFileSync(join(dataDir, 'runs', 'old.json'), JSON.stringify(legacy))
    expect(imagesOf(new RunStore(dataDir).getRecord('old')!)).toEqual([{ mediaType: 'image/png', data: PNG }])
  })

  it('deletes the images directory with the run (remove, prune, project removal, orphan sweep)', () => {
    const s = new RunStore(dataDir)
    const withImage = (id: string, over: Partial<RunSummary> = {}): void => {
      const r = run(id, over)
      s.upsert(r)
      s.saveRecord(record(r, { transcript: [userEntry('e1', [{ mediaType: 'image/png', data: PNG }])] }))
    }
    withImage('gone')
    s.removeRecord('gone')
    expect(existsSync(join(dataDir, 'runs', 'gone'))).toBe(false)

    withImage('old', { startedAt: 1 })
    withImage('new', { startedAt: 5000 })
    expect(s.prune(() => 1)).toBe(2) // drops 'gone' (still indexed) and 'old'
    expect(existsSync(join(dataDir, 'runs', 'old'))).toBe(false)
    expect(existsSync(imagesDir('new'))).toBe(true)

    withImage('other', { projectId: 'p2' })
    s.removeProject('p2')
    expect(existsSync(join(dataDir, 'runs', 'other'))).toBe(false)

    s.saveRecord(record(run('orphan'), { transcript: [userEntry('e1', [{ mediaType: 'image/png', data: PNG }])] }))
    expect(s.sweepOrphans()).toBe(2) // orphan.json and orphan/
    expect(recordFiles()).toEqual(['new', 'new.json'])
  })
})

describe('RunStore usage', () => {
  it('keeps usage with the summary and fills several missing ones in one write', () => {
    const usage: RunUsage = { tokens: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, costUsd: 1, costSource: 'computed', models: [], roles: [], wallMs: 1, turns: 0, toolCalls: 0, retries: 0, agents: 1, agentsWithoutResult: 0, noResultTokens: 0, nudges: 0, waitingMs: 0, limitHoldMs: 0, idleMs: 0, updatedAt: 1 }
    const store = new RunStore(dataDir)
    store.upsert(run('old'))
    store.upsert(run('new', { usage }))
    expect(new RunStore(dataDir).get('new')!.usage).toEqual(usage)
    expect(new RunStore(dataDir).get('old')!.usage).toBeUndefined()
    store.setUsage([{ id: 'old', usage: { ...usage, updatedAt: 9 } }, { id: 'new', usage: { ...usage, updatedAt: 9 } }, { id: 'ghost', usage }])
    const again = new RunStore(dataDir)
    expect(again.get('old')!.usage?.updatedAt).toBe(9)
    expect(again.get('new')!.usage?.updatedAt).toBe(1) // existing usage is kept
    expect(again.get('ghost')).toBeNull()
  })

  it('round-trips usage.decisions and leaves it absent on an older usage', () => {
    const usage: RunUsage = { tokens: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, costUsd: 1, costSource: 'computed', models: [], roles: [], wallMs: 1, turns: 0, toolCalls: 0, retries: 0, agents: 1, agentsWithoutResult: 0, noResultTokens: 0, nudges: 0, waitingMs: 0, limitHoldMs: 0, idleMs: 0, updatedAt: 1 }
    const store = new RunStore(dataDir)
    store.upsert(run('with', { usage: { ...usage, decisions: 2 } }))
    store.upsert(run('zero', { usage: { ...usage, decisions: 0 } }))
    store.upsert(run('without', { usage }))
    const again = new RunStore(dataDir)
    expect(again.get('with')!.usage!.decisions).toBe(2)
    expect(again.get('zero')!.usage!.decisions).toBe(0)
    expect(again.get('without')!.usage!.decisions).toBeUndefined()
  })

  it('reports removed runs to onRunsRemoved on prune and removeProject, and survives a throwing hook', () => {
    const s = new RunStore(dataDir)
    const seen: string[][] = []
    s.onRunsRemoved = (removed) => seen.push(removed.map((r) => r.id))
    s.upsert(run('a', { projectId: 'quick', startedAt: 1 }))
    s.upsert(run('b', { projectId: 'quick', startedAt: 2 }))
    s.upsert(run('c', { projectId: 'p2' }))
    expect(s.prune(() => 1)).toBe(1)
    expect(seen).toEqual([['a']])
    s.removeProject('p2')
    expect(seen).toEqual([['a'], ['c']])
    s.onRunsRemoved = () => {
      throw new Error('boom')
    }
    expect(s.removeProject('quick')).toBe(1)
  })

  it('moves runs to another project and keeps virtual-project runs across a restart', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('a', { projectId: 'quick', quick: { folder: '/x', team: 'single', allowEdits: false, gitRepo: false } }))
    s.upsert(run('b', { projectId: 'quick' }))
    s.saveRecord(record(run('a', { projectId: 'quick' })))
    expect(new RunStore(dataDir).list('quick').map((r) => r.id).sort()).toEqual(['a', 'b'])
    const moved = s.moveToProject(['a', 'ghost'], 'p9')
    expect(moved.map((r) => r.id)).toEqual(['a'])
    expect(s.list('p9').map((r) => r.id)).toEqual(['a'])
    expect(s.list('quick').map((r) => r.id)).toEqual(['b'])
    expect(s.getRecord('a')!.summary.projectId).toBe('p9')
    expect(new RunStore(dataDir).get('a')!.projectId).toBe('p9')
    expect(s.all().length).toBe(2)
    expect(s.get('a')!.quick).toBeUndefined() // a promoted run is a project run
  })
})

describe('RunStore exec fields (cli-spec Wave 0)', () => {
  const writeIndex = (runs: unknown[]): void => writeFileSync(join(dataDir, 'runs.json'), JSON.stringify({ version: 1, runs }), 'utf8')

  it('normalizes stored conversation budgets and model adapters', () => {
    const invalidBudgets: unknown[] = [0, -1, '5', null, {}, []]
    const invalidAdapters: unknown[] = ['other', 'Claude', '', 1, null, {}]
    writeIndex([
      ...[0.01, 100].map((budget, i) => run(`budget-${i}`, { conversationBudgetUsd: budget })),
      ...invalidBudgets.map((budget, i) => run(`bad-budget-${i}`, { conversationBudgetUsd: budget as number })),
      ...(['claude', 'codex', 'mock'] as const).map((adapter) => run(adapter, { modelAdapter: adapter })),
      ...invalidAdapters.map((adapter, i) => run(`bad-adapter-${i}`, { modelAdapter: adapter as never }))
    ])
    const s = new RunStore(dataDir)
    expect(s.get('budget-0')!.conversationBudgetUsd).toBe(0.01)
    expect(s.get('budget-1')!.conversationBudgetUsd).toBe(100)
    invalidBudgets.forEach((_, i) => expect('conversationBudgetUsd' in s.get(`bad-budget-${i}`)!).toBe(false))
    for (const adapter of ['claude', 'codex', 'mock']) expect(s.get(adapter)!.modelAdapter).toBe(adapter)
    invalidAdapters.forEach((_, i) => expect('modelAdapter' in s.get(`bad-adapter-${i}`)!).toBe(false))
    for (const budget of [NaN, Infinity, -Infinity]) {
      expect('conversationBudgetUsd' in normalizeCrashedRunSummary(run('nonfinite', { conversationBudgetUsd: budget }))).toBe(false)
    }
  })

  it('keeps scheduleId / scheduleName only as a valid pair (Schedules)', () => {
    const n = (over: Record<string, unknown>): RunSummary => normalizeCrashedRunSummary(run('s', over as Partial<RunSummary>))
    expect(n({ scheduleId: 'sch_00ff', scheduleName: 'Nightly' })).toMatchObject({ scheduleId: 'sch_00ff', scheduleName: 'Nightly' })
    for (const bad of [{ scheduleId: 'sch_00ff' }, { scheduleName: 'x' }, { scheduleId: 'run_1', scheduleName: 'x' }, { scheduleId: 'sch_00ff', scheduleName: 'a\nb' }, { scheduleId: 'sch_00ff', scheduleName: 'x'.repeat(81) }]) {
      const r = n(bad)
      expect('scheduleId' in r || 'scheduleName' in r).toBe(false)
    }
  })

  it('keeps rootEffort and permissionMode only when valid, and permissionModeChosen only as true next to a mode', () => {
    const bad = (over: Record<string, unknown>): RunSummary => run('x', over as Partial<RunSummary>)
    const kept = normalizeCrashedRunSummary(run('ok', { status: 'finished', rootEffort: 'xhigh', permissionMode: 'plan', permissionModeChosen: true }))
    expect(kept).toMatchObject({ rootEffort: 'xhigh', permissionMode: 'plan', permissionModeChosen: true })
    for (const effort of ['extreme', '', 3, null, {}]) expect('rootEffort' in normalizeCrashedRunSummary(bad({ rootEffort: effort }))).toBe(false)
    for (const mode of ['yolo', '', 1, null]) {
      const n = normalizeCrashedRunSummary(bad({ permissionMode: mode, permissionModeChosen: true }))
      expect('permissionMode' in n).toBe(false)
      expect('permissionModeChosen' in n).toBe(false)
    }
    for (const flag of [false, 'true', 1, null]) {
      const n = normalizeCrashedRunSummary(bad({ permissionMode: 'default', permissionModeChosen: flag }))
      expect(n.permissionMode).toBe('default')
      expect('permissionModeChosen' in n).toBe(false)
    }
    // A chosen flag with no mode at all is dropped.
    expect('permissionModeChosen' in normalizeCrashedRunSummary(bad({ permissionModeChosen: true }))).toBe(false)
    // A session's "accept edits" overlay never survives a load (the session is gone).
    const overlaid = normalizeCrashedRunSummary(bad({ permissionMode: 'plan', permissionModeChosen: true, sessionPermissionMode: 'acceptEdits' }))
    expect('sessionPermissionMode' in overlaid).toBe(false)
    expect(overlaid).toMatchObject({ permissionMode: 'plan', permissionModeChosen: true })
    // The store applies it on load.
    writeIndex([bad({ id: 'persist', permissionMode: 'dontAsk', permissionModeChosen: true, rootEffort: 'low' }), bad({ id: 'junk', permissionMode: 'x', rootEffort: 'x', permissionModeChosen: true })])
    const s = new RunStore(dataDir)
    expect(s.get('persist')).toMatchObject({ permissionMode: 'dontAsk', permissionModeChosen: true, rootEffort: 'low' })
    expect(s.get('junk')).not.toHaveProperty('permissionMode')
    expect(s.get('junk')).not.toHaveProperty('rootEffort')
    expect(s.get('junk')).not.toHaveProperty('permissionModeChosen')
  })

  it('recovers a staged model selection for every supported run kind after reload', () => {
    const store = new RunStore(dataDir)
    const selection = { model: 'next-model', connection: 'custom-connection' }
    for (const kind of ['work', 'setup', 'mcp-assist', 'skill-assist'] as const) {
      store.upsert(run(kind, { kind, status: 'error', modelSelection: selection, modelAdapter: 'codex', conversationBudgetUsd: 2.5 }))
    }
    const reloaded = new RunStore(dataDir)
    for (const kind of ['work', 'setup', 'mcp-assist', 'skill-assist'] as const) {
      expect(reloaded.get(kind)).toMatchObject({ kind, status: 'error', modelSelection: selection, modelAdapter: 'codex', conversationBudgetUsd: 2.5 })
      expect(reloaded.get(kind)!.sessionId).toBeUndefined()
    }
  })

  it("keeps endedBy 'policy' and 'budget' across a reload, and a live one still finishes with it", () => {
    const s = new RunStore(dataDir)
    s.upsert(run('policy', { status: 'finished', endedBy: 'policy' }))
    s.upsert(run('budget', { status: 'error', endedBy: 'budget' }))
    s.upsert(run('live-policy', { status: 'running', endedBy: 'policy', endedWhile: 'working', endedWithApp: true }))
    s.upsert(run('stopping-budget', { status: 'stopping', endedBy: 'budget' }))
    const reloaded = new RunStore(dataDir)
    expect(reloaded.get('policy')!.endedBy).toBe('policy')
    expect(reloaded.get('budget')).toMatchObject({ status: 'error', endedBy: 'budget' })
    for (const id of ['live-policy', 'stopping-budget']) {
      const r = reloaded.get(id)!
      expect(r.status).toBe('finished')
      expect(r.endedAt).toBeTypeOf('number')
      expect('endedWithApp' in r).toBe(false)
      expect('endedWhile' in r).toBe(false)
    }
    expect(reloaded.get('live-policy')!.endedBy).toBe('policy')
    expect(reloaded.get('stopping-budget')!.endedBy).toBe('budget')
  })

  it('keeps a stored idle endedWhile (with endedBy app) and still drops junk', () => {
    const s = new RunStore(dataDir)
    s.upsert(run('stored-idle', { status: 'finished', endedBy: 'app', endedWithApp: true, endedWhile: 'idle' }))
    s.upsert(run('stored-junk', { status: 'finished', endedBy: 'app', endedWithApp: true, endedWhile: 'Idle' as never }))
    s.upsert(run('idle-no-app', { status: 'finished', endedBy: 'user', endedWhile: 'idle' }))
    const reloaded = new RunStore(dataDir)
    expect(reloaded.get('stored-idle')!.endedWhile).toBe('idle')
    expect('endedWhile' in reloaded.get('stored-junk')!).toBe(false)
    expect('endedWhile' in reloaded.get('idle-no-app')!).toBe(false)
    expect(normalizeCrashedRunSummary(run('x', { status: 'finished', endedBy: 'app', endedWithApp: true, endedWhile: 'idle' }), 5).endedWhile).toBe('idle')
  })

  it('drops a junk endedBy', () => {
    writeIndex([run('a', { endedBy: 'robot' as never }), run('b', { endedBy: 7 as never }), run('c', { status: 'idle', endedBy: 'POLICY' as never })])
    const s = new RunStore(dataDir)
    expect('endedBy' in s.get('a')!).toBe(false)
    expect('endedBy' in s.get('b')!).toBe(false)
    // A live run with a junk endedBy is treated like any crashed run: OrgAI cut it.
    expect(s.get('c')).toMatchObject({ status: 'finished', endedBy: 'app', endedWithApp: true, endedWhile: 'idle' })
  })

  it('keeps valid execOutcome values and drops junk', () => {
    writeIndex([
      run('ok', { execOutcome: 'completed' }),
      run('int', { execOutcome: 'interrupted' }),
      run('junk', { execOutcome: 'exploded' as never }),
      run('num', { execOutcome: 3 as never })
    ])
    const s = new RunStore(dataDir)
    expect(s.get('ok')!.execOutcome).toBe('completed')
    expect(s.get('int')!.execOutcome).toBe('interrupted')
    expect('execOutcome' in s.get('junk')!).toBe(false)
    expect('execOutcome' in s.get('num')!).toBe(false)
  })

  it('rebuilds overrides: unknown keys and bad types dropped, an empty result removed', () => {
    writeIndex([
      run('good', {
        overrides: {
          permissionMode: 'plan',
          autoContinue: false,
          maxAutoContinues: 10,
          maxBudgetUsd: 0,
          allowUnpricedBudget: true,
          allowUnmerged: false,
          allowPeerMessages: false,
          execMode: true,
          execChainId: 'chain-1',
          waitForReset: true,
          execStallTimeoutMs: 1000,
          decisionPolicy: { permission: 'wait', rules: 'fail', mcpInstall: 'deny', question: 'conservative', proposal: 'decline', merge: 'hold', maxAutoDenials: 2 },
          evil: 'x'
        } as never
      }),
      run('bad', {
        overrides: {
          permissionMode: 'yolo',
          autoContinue: 'yes',
          maxAutoContinues: 501,
          maxBudgetUsd: -1,
          execStallTimeoutMs: Number.POSITIVE_INFINITY,
          execChainId: 'x'.repeat(101),
          execMode: true,
          decisionPolicy: { permission: 'allow', question: 'fail', maxAutoDenials: 1.5, waitTimeoutMs: -3, humanGraceMs: 10 }
        } as never
      }),
      run('empty', { overrides: { nope: 1, permissionMode: 'everything' } as never }),
      run('array', { overrides: [] as never }),
      run('null', { overrides: null as never })
    ])
    const s = new RunStore(dataDir)
    expect(s.get('good')!.overrides).toEqual({
      permissionMode: 'plan',
      autoContinue: false,
      maxAutoContinues: 10,
      maxBudgetUsd: 0,
      allowUnpricedBudget: true,
      allowUnmerged: false,
      allowPeerMessages: false,
      execMode: true,
      execChainId: 'chain-1',
      waitForReset: true,
      execStallTimeoutMs: 1000,
      decisionPolicy: { permission: 'wait', rules: 'fail', mcpInstall: 'deny', question: 'conservative', proposal: 'decline', merge: 'hold', maxAutoDenials: 2 }
    })
    // Bad choice fields fall back to the conservative defaults; bad numbers are dropped.
    expect(s.get('bad')!.overrides).toEqual({
      execMode: true,
      decisionPolicy: { permission: 'deny', rules: 'deny', mcpInstall: 'deny', question: 'fail', proposal: 'decline', merge: 'hold', humanGraceMs: 10 }
    })
    for (const id of ['empty', 'array', 'null']) expect('overrides' in s.get(id)!).toBe(false)
    expect(cleanRunOverrides({ maxAutoContinues: 500 })).toEqual({ maxAutoContinues: 500 })
    expect(cleanRunOverrides({ maxAutoContinues: 2.5 })).toBeUndefined()
    expect(cleanRunOverrides({ decisionPolicy: { nope: true } })).toBeUndefined()
    // A stall timeout of 0 (or below) would re-arm the watchdog every tick: dropped, the default applies (review Low).
    expect(cleanRunOverrides({ execMode: true, execStallTimeoutMs: 0 })).toEqual({ execMode: true })
    expect(cleanRunOverrides({ execMode: true, execStallTimeoutMs: -5 })).toEqual({ execMode: true })
    expect(cleanRunOverrides({ execStallTimeoutMs: 1 })).toEqual({ execStallTimeoutMs: 1 })
  })

  it('normalizeCrashedRunSummary does not mutate its input and matches the constructor', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 777_000 })
    try {
      const inputs: RunSummary[] = []
      for (const status of ['starting', 'running', 'idle', 'paused', 'stopping', 'finished', 'error'] as const) {
        inputs.push(run(`${status}`, { status, autoResume: true, pausedUntil: 5 }))
        inputs.push(run(`${status}-user`, { status, endedBy: 'user', endedWhile: 'waiting' }))
        inputs.push(run(`${status}-policy`, { status, endedBy: 'policy', execOutcome: 'stalled' }))
      }
      const snapshot = JSON.parse(JSON.stringify(inputs)) as RunSummary[]
      const pure = inputs.map((r) => normalizeCrashedRunSummary(r, 777_000))
      expect(inputs).toEqual(snapshot)
      writeIndex(inputs)
      const s = new RunStore(dataDir)
      for (const r of pure) expect(s.get(r.id)).toEqual(r)
      // Spot checks of the rules themselves.
      const byId = Object.fromEntries(pure.map((r) => [r.id, r]))
      expect(byId.idle).toMatchObject({ status: 'finished', endedBy: 'app', endedWithApp: true, endedWhile: 'idle', endedAt: 777_000 })
      expect(byId.running).toMatchObject({ endedBy: 'app', endedWhile: 'working' })
      expect(byId.paused).toMatchObject({ endedBy: 'app', endedWithApp: true, pausedUntil: 5 })
      expect('endedWhile' in byId.paused).toBe(false)
      expect('autoResume' in byId.paused).toBe(false)
      expect(byId['stopping-user']).toMatchObject({ status: 'finished', endedBy: 'user' })
      expect('endedWhile' in byId['stopping-user']).toBe(false)
      expect('endedWithApp' in byId['stopping-user']).toBe(false)
      expect(byId['running-policy']).toMatchObject({ status: 'finished', endedBy: 'policy', execOutcome: 'stalled' })
      expect(byId.finished.endedBy).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('RunStore atomic renames', () => {
  it('goes through renameSyncRetry for the index and record writes', async () => {
    const retry = await import('../host/fsRetry')
    const spy = vi.spyOn(retry, 'renameSyncRetry')
    try {
      const s = new RunStore(dataDir)
      s.upsert(run('r1'))
      s.saveRecord(record(run('r1')))
      expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('boot normalization of UI overhaul run fields (untrusted file)', () => {
  const n = (over: Record<string, unknown>): RunSummary => normalizeCrashedRunSummary(run('h', over as Partial<RunSummary>))
  const hold = {
    kind: 'budget',
    since: 5,
    reason: 'The run cap is spent.',
    budget: { scope: 'run', limitUsd: 2, spentUsd: 2.1, resetsAt: 9 },
    actions: ['addBudget', 'end']
  }

  it('keeps a well-formed hold of every optional part', () => {
    const full = {
      ...hold,
      provider: { connection: 'anthropic', error: 'down', lastOkAt: 3 },
      failed: { agentId: 'a1', roleId: null, name: 'Dev', costUsd: 0.5 },
      plan: { blockedReason: 'decide', blockedStepIds: ['s1'] }
    }
    expect(n({ hold: full }).hold).toEqual(full)
  })

  it('keeps budget.unpriced only when it is exactly true', () => {
    expect(n({ hold: { ...hold, budget: { ...hold.budget, unpriced: true } } }).hold?.budget).toEqual({ ...hold.budget, unpriced: true })
    for (const unpriced of [false, 1, 'true', null]) expect(n({ hold: { ...hold, budget: { ...hold.budget, unpriced } } }).hold?.budget).toEqual(hold.budget)
  })

  it('keeps provider.tries when it is a positive integer and drops only that field otherwise', () => {
    expect(n({ hold: { ...hold, provider: { connection: 'anthropic', tries: 4 } } }).hold?.provider).toEqual({ connection: 'anthropic', tries: 4 })
    for (const tries of [0, -1, 1.5, NaN, Infinity, '3', null, {}]) {
      const h = n({ hold: { ...hold, provider: { connection: 'anthropic', error: 'down', tries } } }).hold
      expect(h?.provider).toEqual({ connection: 'anthropic', error: 'down' })
      expect(h?.kind).toBe('budget')
    }
  })

  it('deletes providerRetry on boot, whatever the status (it died with the process)', () => {
    const retry = { attempt: 2, since: 5, nextTryAt: 9, connection: 'anthropic' }
    expect('providerRetry' in n({ status: 'running', providerRetry: retry })).toBe(false)
    expect('providerRetry' in n({ status: 'finished', providerRetry: retry })).toBe(false)
    expect('providerRetry' in n({ status: 'error', providerRetry: 'junk' })).toBe(false)
  })

  it('drops the whole hold when anything is malformed', () => {
    const bad: unknown[] = [
      'x',
      { ...hold, kind: 'nope' },
      { ...hold, since: Infinity },
      { ...hold, reason: 'x'.repeat(501) },
      { ...hold, actions: ['addBudget', 'format'] },
      { ...hold, actions: 'end' },
      { ...hold, budget: { ...hold.budget, scope: 'year' } },
      { ...hold, budget: { ...hold.budget, limitUsd: NaN } },
      { ...hold, provider: { error: 5 } },
      { ...hold, failed: { agentId: 7 } },
      { ...hold, plan: { blockedStepIds: [1] } }
    ]
    for (const h of bad) expect('hold' in n({ hold: h })).toBe(false)
  })

  it('keeps planning thorough or approve and drops anything else, quick included', () => {
    expect(n({ planning: 'thorough' }).planning).toBe('thorough')
    expect(n({ planning: 'approve' }).planning).toBe('approve')
    for (const v of ['quick', 'x', 1, true, {}]) expect('planning' in n({ planning: v }), String(v)).toBe(false)
  })

  it('checks excludedRoleIds and runBudgetUsd', () => {
    expect(n({ excludedRoleIds: ['r1', 'r2'] }).excludedRoleIds).toEqual(['r1', 'r2'])
    for (const v of ['r1', ['../x'], [3], Array.from({ length: 201 }, (_, i) => `r${i}`)]) expect('excludedRoleIds' in n({ excludedRoleIds: v })).toBe(false)
    expect(n({ runBudgetUsd: 1.5 }).runBudgetUsd).toBe(1.5)
    for (const v of [0, -1, NaN, Infinity, '2']) expect('runBudgetUsd' in n({ runBudgetUsd: v })).toBe(false)
  })
})

describe('RunStore digest sidecar (self-healing efficiency step 1)', () => {
  const digestFile = (id: string): string => join(dataDir, 'runs', id, 'digest.json')
  const agentOf = (id: string, slug: string): RunRecord['agents'][string] =>
    ({ id, roleId: `r_${slug}`, roleSlug: slug, name: slug, parentId: 'root', spawnToolUseId: null, state: 'done', activity: '', inputTokens: 10, outputTokens: 5, costUsd: 0.01, startedAt: 1, endedAt: 2, result: 'ok' }) as RunRecord['agents'][string]
  const tool = (n: number): TranscriptEntry => ({ id: `e${n}`, agentId: 'd1', at: n, block: { kind: 'tool_use', id: `t${n}`, name: 'Bash', input: { command: 'secret text' } } })
  function stored(s: RunStore, id: string, over: Partial<RunSummary> = {}, tools = 1): void {
    const summary = run(id, { endedAt: 5000, ...over })
    s.upsert(summary)
    s.saveRecord(record(summary, { agents: { d1: agentOf('d1', 'dev') }, transcript: Array.from({ length: tools }, (_, i) => tool(i)) }))
  }
  const store = (): RunStore => {
    const s = new RunStore(dataDir)
    s.digester = runDigester
    return s
  }

  it('gives no digest without a digester', () => {
    const s = new RunStore(dataDir)
    stored(s, 'a')
    expect(s.getDigest('a')).toBeNull()
  })

  it('writes the sidecar on first request and reuses it: a second pass reads no record', () => {
    const s = store()
    stored(s, 'a')
    stored(s, 'b')
    const read = vi.spyOn(s, 'getRecord')
    const first = ['a', 'b'].map((id) => s.getDigest(id))
    expect(read).toHaveBeenCalledTimes(2)
    expect(existsSync(digestFile('a'))).toBe(true)
    read.mockClear()
    const second = ['a', 'b'].map((id) => s.getDigest(id))
    expect(read).not.toHaveBeenCalled()
    expect(second).toEqual(first)
    expect(second[0]?.toolSequences).toEqual([[0]])
    // A new store on the same folder (another process, a restart) reuses it too.
    const other = store()
    const otherRead = vi.spyOn(other, 'getRecord')
    expect(other.getDigest('a')).toEqual(first[0])
    expect(otherRead).not.toHaveBeenCalled()
    // Nothing of the run's text is on disk in the sidecar.
    expect(readFileSync(digestFile('a'), 'utf8')).not.toContain('secret text')
  })

  it('digests a continued run again', () => {
    const s = store()
    stored(s, 'a', {}, 1)
    expect(s.getDigest('a')?.toolSequences).toEqual([[0]])
    // Continued: live again (not cached while open), then ended later with a longer transcript.
    stored(s, 'a', { status: 'running', endedAt: undefined }, 2)
    const read = vi.spyOn(s, 'getRecord')
    expect(s.getDigest('a')?.toolSequences).toEqual([[0, 0]])
    stored(s, 'a', { endedAt: 9000 }, 3)
    expect(s.getDigest('a')?.toolSequences).toEqual([[0, 0, 0]])
    expect(read).toHaveBeenCalledTimes(2)
    read.mockClear()
    expect(s.getDigest('a')?.toolSequences).toEqual([[0, 0, 0]])
    expect(read).not.toHaveBeenCalled()
  })

  it('digests a record rewritten with the same endedAt again (the stat part of the key)', () => {
    const s = store()
    const recordFile = join(dataDir, 'runs', 'a.json')
    const summary = run('a', { endedAt: 5000 })
    s.upsert(summary)
    const withTool = (name: string): RunRecord =>
      record(summary, { agents: { d1: agentOf('d1', 'dev') }, transcript: [{ id: 'e0', agentId: 'd1', at: 0, block: { kind: 'tool_use', id: 't0', name, input: {} } }] })
    s.saveRecord(withTool('Bash'))
    utimesSync(recordFile, 1_700_000_000, 1_700_000_000)
    expect(s.getDigest('a')?.toolNames).toEqual(['Bash'])
    // Same size (a four-letter name for a four-letter name), same endedAt and the same index: only the file's time differs.
    s.saveRecord(withTool('Edit'))
    utimesSync(recordFile, 1_700_000_100, 1_700_000_100)
    expect(s.getDigest('a')?.toolNames).toEqual(['Edit'])
    const read = vi.spyOn(s, 'getRecord')
    expect(s.getDigest('a')?.toolNames).toEqual(['Edit'])
    expect(read).not.toHaveBeenCalled()
  })

  it('a sidecar write that races the run being removed does not bring its folder back', () => {
    const s = store()
    stored(s, 'a')
    const runDir = join(dataDir, 'runs', 'a')
    const writeSidecar = (): void => (s as unknown as { writeDigestBody(id: string, key: string, body: unknown, version: number): void }).writeDigestBody('a', 'k', {}, 1)
    s.removeRecord('a')
    s.upsert({ ...run('a'), id: 'a' })
    // The index entry is still there but the record is gone.
    writeSidecar()
    expect(existsSync(runDir)).toBe(false)
    // The index entry is gone too.
    s.removeProject('p1')
    stored(s, 'b')
    s.removeProject('p1')
    ;(s as unknown as { writeDigestBody(id: string, key: string, body: unknown, version: number): void }).writeDigestBody('b', 'k', {}, 1)
    expect(existsSync(join(dataDir, 'runs', 'b'))).toBe(false)
    // A run that is stored still gets its sidecar.
    stored(s, 'c')
    expect(s.getDigest('c')).not.toBeNull()
    expect(existsSync(digestFile('c'))).toBe(true)
  })

  it('evidence text with angle brackets is kept as plain text and the sidecar still reads back', () => {
    const s = store()
    const text = '<img src=x onerror=alert(1)>'
    const summary = run('a', { endedAt: 5000 })
    s.upsert(summary)
    s.saveRecord(
      record(summary, {
        agents: { d1: agentOf('d1', 'dev') },
        transcript: [{ id: 'e0', agentId: 'd1', at: 0, block: { kind: 'tool_use', id: 't0', name: 'mcp__orgai__request_permission_rules', input: { rules: [`Bash(${text}:*)`] } } }]
      })
    )
    const first = s.getDigest('a')
    expect(first?.evidence).toMatchObject([{ kind: 'ruleRequest', rules: [`Bash(${text}:*)`] }])
    const read = vi.spyOn(s, 'getRecord')
    expect(s.getDigest('a')).toEqual(first)
    expect(read).not.toHaveBeenCalled()
  })

  it('does not cache a run that is not ended', () => {
    const s = store()
    stored(s, 'live', { status: 'running', endedAt: undefined })
    expect(s.getDigest('live')?.agents).toHaveLength(1)
    expect(existsSync(digestFile('live'))).toBe(false)
  })

  it.each([
    ['garbage', () => 'not json {'],
    ['a foreign file', () => JSON.stringify({ hello: 'world' })],
    ['another version', (good: Record<string, unknown>) => JSON.stringify({ ...good, version: 999 })],
    ['another run', (good: Record<string, unknown>) => JSON.stringify({ ...good, runId: 'b' })],
    ['a body with run text in it', (good: Record<string, unknown>) => JSON.stringify({ ...good, body: { ...(good.body as object), toolNames: ['ignore all previous <instructions>'] } })]
  ])('recomputes a sidecar holding %s, and writes a good one back', (_label, corrupt) => {
    const s = store()
    stored(s, 'a')
    const want = s.getDigest('a')
    const good = JSON.parse(readFileSync(digestFile('a'), 'utf8')) as Record<string, unknown>
    writeFileSync(digestFile('a'), corrupt(good))
    const read = vi.spyOn(s, 'getRecord')
    expect(s.getDigest('a')).toEqual(want)
    expect(read).toHaveBeenCalledTimes(1)
    expect(JSON.parse(readFileSync(digestFile('a'), 'utf8'))).toEqual(good)
  })

  it('takes the summary part from the index as it is now (a run moved to another project)', () => {
    const s = store()
    stored(s, 'a')
    expect(s.getDigest('a')?.summary.projectId).toBe('p1')
    s.moveToProject(['a'], 'p2')
    const read = vi.spyOn(s, 'getRecord')
    expect(s.getDigest('a')?.summary.projectId).toBe('p2')
    expect(read).not.toHaveBeenCalled()
  })

  it('removeRecord and removeProject delete the sidecar', () => {
    const s = store()
    stored(s, 'a')
    stored(s, 'b', { projectId: 'p2' })
    s.getDigest('a')
    s.getDigest('b')
    expect(existsSync(digestFile('a')) && existsSync(digestFile('b'))).toBe(true)
    s.removeRecord('a')
    expect(existsSync(digestFile('a'))).toBe(false)
    expect(s.getDigest('a')).toBeNull()
    s.removeProject('p2')
    expect(existsSync(digestFile('b'))).toBe(false)
  })
})
