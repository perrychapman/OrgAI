import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { canonicalDeep } from '../quick/scratch'
import { canonicalDeepThisTurn, realPathTurnSize } from './realPathTurn'

let root: string
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-turn-')))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** A directory link (a junction on Windows, which needs no privilege). */
function link(target: string, at: string): void {
  symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir')
}

describe('canonicalDeepThisTurn', () => {
  it('answers like canonicalDeep for existing and missing paths', () => {
    mkdirSync(join(root, 'a'))
    for (const p of [join(root, 'a'), join(root, 'a', 'missing', 'deeper'), join(root, 'nope')]) expect(canonicalDeepThisTurn(p)).toBe(canonicalDeep(p))
  })

  it('remembers within one synchronous stretch and forgets at the next microtask', async () => {
    const real = join(root, 'real')
    mkdirSync(real)
    const at = join(root, 'data', 'run')
    mkdirSync(join(root, 'data'))
    // Missing: spelled under its real parent.
    expect(canonicalDeepThisTurn(at)).toBe(join(root, 'data', 'run'))
    expect(realPathTurnSize()).toBeGreaterThan(0)
    // A link made in the same stretch is not seen yet (the memo's whole point)...
    link(real, at)
    expect(canonicalDeepThisTurn(at)).toBe(join(root, 'data', 'run'))
    // ...but after any await the disk is read again and the link is followed.
    await Promise.resolve()
    expect(realPathTurnSize()).toBe(0)
    expect(canonicalDeepThisTurn(at)).toBe(real)
  })

  it('keys by the resolved path', () => {
    mkdirSync(join(root, 'b'))
    const a = canonicalDeepThisTurn(join(root, 'b', '.', 'x'))
    expect(canonicalDeepThisTurn(join(root, 'b', 'x'))).toBe(a)
  })
})
