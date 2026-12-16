import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { enclosingAgentCopy, orphanedAgentCopy } from './worktreeGuard'

let base: string

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'orgai-wtguard-'))
})
afterEach(() => {
  rmSync(base, { recursive: true, force: true })
})

const copy = (holder: string, id: string): string => join(holder, '.claude', 'worktrees', `agent-${id}`)

describe('enclosingAgentCopy', () => {
  it('finds the nearest agent copy holding a path, from the path alone', () => {
    const lead = copy(base, 'lead')
    const child = copy(lead, 'c1')
    expect(enclosingAgentCopy(lead)).toBe(lead)
    expect(enclosingAgentCopy(join(lead, 'src', 'main'))).toBe(lead)
    expect(enclosingAgentCopy(join(child, 'src'))).toBe(child)
    expect(enclosingAgentCopy(base)).toBeNull()
    expect(enclosingAgentCopy(join(base, '.claude', 'worktrees'))).toBeNull()
    expect(enclosingAgentCopy(join(base, 'worktrees', 'agent-x'))).toBeNull()
    expect(enclosingAgentCopy('relative/.claude/worktrees/agent-x')).toBeNull()
    expect(enclosingAgentCopy('')).toBeNull()
  })

  it('compares .claude and worktrees case-insensitively on Windows and macOS only', () => {
    const odd = join(base, '.Claude', 'Worktrees', 'agent-x', 'src')
    expect(enclosingAgentCopy(odd, 'win32')).toBe(join(base, '.Claude', 'Worktrees', 'agent-x'))
    expect(enclosingAgentCopy(odd, 'linux')).toBeNull()
    const upper = join(base, '.claude', 'worktrees', 'AGENT-X', 'src')
    expect(enclosingAgentCopy(upper, 'win32')).toBe(join(base, '.claude', 'worktrees', 'AGENT-X'))
    expect(enclosingAgentCopy(upper, 'linux')).toBeNull()
  })
})

describe('orphanedAgentCopy', () => {
  it('a copy with its .git link (file or folder) is a worktree', () => {
    const lead = copy(base, 'lead')
    mkdirSync(join(lead, 'src'), { recursive: true })
    writeFileSync(join(lead, '.git'), 'gitdir: x\n')
    expect(orphanedAgentCopy(join(lead, 'src'))).toBeNull()
    const other = copy(base, 'other')
    mkdirSync(join(other, '.git'), { recursive: true })
    expect(orphanedAgentCopy(other)).toBeNull()
  })

  it('a copy that lost its .git link, or is gone, is not: git there would walk up to another checkout', () => {
    const gutted = copy(base, 'gutted')
    mkdirSync(join(gutted, 'node_modules'), { recursive: true })
    expect(orphanedAgentCopy(join(gutted, 'node_modules'))).toBe(gutted)
    const gone = copy(base, 'gone')
    expect(orphanedAgentCopy(join(gone, 'src'))).toBe(gone)
  })

  it('the nearest copy decides: a live child inside a gutted lead is still a worktree, a gutted child inside a live lead is not', () => {
    const lead = copy(base, 'lead')
    const child = copy(lead, 'c1')
    mkdirSync(child, { recursive: true })
    writeFileSync(join(child, '.git'), 'gitdir: y\n')
    expect(orphanedAgentCopy(child)).toBeNull()
    expect(orphanedAgentCopy(lead)).toBe(lead)
    writeFileSync(join(lead, '.git'), 'gitdir: x\n')
    rmSync(join(child, '.git'))
    expect(orphanedAgentCopy(join(child, 'src'))).toBe(child)
  })

  it('a folder in no agent copy is never refused', () => {
    expect(orphanedAgentCopy(base)).toBeNull()
    expect(orphanedAgentCopy(join(base, 'src'))).toBeNull()
  })
})
