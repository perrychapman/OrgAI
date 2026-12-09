import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Count every real-path read the gate makes (docs/design/perf-benchmark-main.md, finding 1): scratch.ts canonicalDeep is
// the one function that touches the disk for a spelling; the memos sit in front of it.
const reads = vi.hoisted(() => ({ paths: [] as string[] }))
vi.mock('../quick/scratch', async (orig) => {
  const real = await orig<typeof import('../quick/scratch')>()
  return {
    ...real,
    canonicalDeep: (p: string): string => {
      reads.paths.push(p)
      return real.canonicalDeep(p)
    }
  }
})

import { commandControlScan, pathAtOrUnder, searchReaches } from './referenceDirectories'
import { SELF_CONTROL_DENIAL_MESSAGE, checkSelfControlDenial, controlProtectedPaths } from './selfControlGate'

let root: string
let ref: string
let work: string
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-memo-')))
  ref = join(root, 'client-material')
  work = join(root, 'work')
  mkdirSync(join(ref, 'sub'), { recursive: true })
  mkdirSync(work, { recursive: true })
  reads.paths.length = 0
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const countOf = (p: string): number => reads.paths.filter((x) => x === p).length

describe('one real-path read per distinct path per check', () => {
  it('a shared realCache reads each path once across pathAtOrUnder, searchReaches and commandControlScan', () => {
    const realCache = new Map<string, string>()
    const target = join(work, 'notes.md')
    expect(pathAtOrUnder(target, [ref], undefined, { realCache })).toBeNull()
    expect(searchReaches(work, undefined, [ref], undefined, { realCache })).toBeNull()
    expect(commandControlScan(`cat ${target}`, work, [ref], { realCache })).toBeNull()
    expect(reads.paths.length).toBeGreaterThan(0)
    for (const p of new Set(reads.paths)) expect(countOf(p), p).toBe(1)
    expect(countOf(ref)).toBe(1)
  })

  it('protected-path list and gate check together read each path once in one synchronous stretch, and again after an await', async () => {
    const data = join(root, 'data')
    mkdirSync(join(data, 'run'), { recursive: true })
    const check = (): string | null => checkSelfControlDenial('Bash', { command: `cat ${join(work, 'a.txt')} && ls ${work}` }, { protectedPaths: controlProtectedPaths(data), cwd: work, home: root })
    expect(check()).toBeNull()
    for (const p of new Set(reads.paths)) expect(countOf(p), p).toBe(1)
    const first = reads.paths.length
    await Promise.resolve()
    reads.paths.length = 0
    expect(check()).toBeNull()
    // A later call reads the disk again: nothing is kept across calls.
    expect(reads.paths.length).toBe(first)
  })
})

/** A directory link (a junction on Windows: no privilege needed; file symlinks need one and are EPERM on this machine). */
function linkDir(target: string, at: string): boolean {
  try {
    symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir')
    return true
  } catch {
    return false
  }
}

describe('gate answers through links and other spellings are unchanged by the memos', () => {
  let data: string
  let linked: boolean
  beforeEach(() => {
    data = join(root, 'data')
    mkdirSync(join(data, 'run'), { recursive: true })
    writeFileSync(join(data, 'secrets.json'), '{}')
    writeFileSync(join(data, 'settings.json'), '{}')
    linked = linkDir(data, join(work, 'shortcut'))
  })

  const gate = (tool: string, input: Record<string, unknown>): string | null => checkSelfControlDenial(tool, input, { protectedPaths: controlProtectedPaths(data), cwd: work, home: root })

  it('Bash naming the data folder through a link is denied', async (t) => {
    if (!linked) t.skip()
    await Promise.resolve()
    expect(gate('Bash', { command: `cat ${join(work, 'shortcut', 'secrets.json')}` })).toBe(SELF_CONTROL_DENIAL_MESSAGE)
    expect(gate('Bash', { command: 'cat shortcut/run/daemon.json' })).toBe(SELF_CONTROL_DENIAL_MESSAGE)
  })

  it('Bash naming the data folder through a $HOME spelling is denied', () => {
    expect(gate('Bash', { command: 'cat $HOME/data/secrets.json' })).toBe(SELF_CONTROL_DENIAL_MESSAGE)
    expect(gate('Bash', { command: 'cat ~/data/settings.json' })).toBe(SELF_CONTROL_DENIAL_MESSAGE)
  })

  it('Grep rooted above a protected path is denied; with a safe filter it is not', () => {
    expect(gate('Grep', { pattern: 'token', path: root })).toBe(SELF_CONTROL_DENIAL_MESSAGE)
    expect(gate('Grep', { pattern: 'token', path: root, glob: '*.ts' })).toBeNull()
  })

  it('Read through the link is denied, an ordinary file is not', async (t) => {
    if (!linked) t.skip()
    await Promise.resolve()
    expect(gate('Read', { file_path: join(work, 'shortcut', 'settings.json') })).toBe(SELF_CONTROL_DENIAL_MESSAGE)
    expect(gate('Read', { file_path: join(work, 'notes.md') })).toBeNull()
  })

  it('the same answers in one stretch as on separate calls (many checks back to back)', () => {
    const inputs: [string, Record<string, unknown>][] = [
      ['Read', { file_path: join(work, 'shortcut', 'secrets.json') }],
      ['Read', { file_path: join(work, 'x.md') }],
      ['Bash', { command: `ls ${join(data, 'run')}` }],
      // The data folder itself is a parent of the protected entries, never protected (definite mode).
      ['Bash', { command: `ls ${data}` }],
      ['Bash', { command: 'echo hi' }],
      ['Glob', { pattern: '**/*', path: root }]
    ]
    const sameStretch = inputs.map(([tool, input]) => gate(tool, input))
    expect(sameStretch).toEqual([linked ? SELF_CONTROL_DENIAL_MESSAGE : null, null, SELF_CONTROL_DENIAL_MESSAGE, null, null, SELF_CONTROL_DENIAL_MESSAGE])
  })
})
