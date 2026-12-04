import { resolve } from 'node:path'
import { canonicalDeep } from '../quick/scratch'

/**
 * canonicalDeep, remembered for the current synchronous stretch of JavaScript only (perf-benchmark-main.md, finding 1).
 *
 * Every tool call of every agent runs the self-control gate: the adapter reads the protected paths
 * (`controlProtectedPaths`, which spells each control entry and each project's team-files folder through canonicalDeep)
 * and then checks the call against them (referenceDirectories.ts `realOf`, canonicalDeep again for the same paths). On
 * Windows each canonicalDeep is several file system calls, and the list grows with the number of projects, so a tool
 * call cost about 15 ms of main-thread time with one project and more with forty. Both halves run in one synchronous
 * stretch (no await between them in any adapter), so they read the same path twice within microseconds.
 *
 * The memo is dropped by a microtask queued when it is first filled, so it ends with the current microtask checkpoint: it
 * never survives an I/O callback, a timer, or an await begun after it was filled (microtasks queued before it may still
 * see it), so a later tool call, or the same call after such an await, reads the disk again (a link created in between
 * is seen exactly as before). Tests: a fixture created in the same synchronous body as an earlier check of the same path
 * is not seen until an `await` (realPathTurn.test.ts). Within one stretch the answer is the one a single read would have given a moment earlier; the
 * gate's own window between its check and the tool running is far longer. Use only for checks, never between a write
 * and a read of the same path in one stretch.
 */
let turn: Map<string, string> | null = null

export function canonicalDeepThisTurn(p: string): string {
  const key = resolve(p)
  if (!turn) {
    turn = new Map()
    queueMicrotask(() => {
      turn = null
    })
  }
  const hit = turn.get(key)
  if (hit !== undefined) return hit
  const real = canonicalDeep(p)
  turn.set(key, real)
  return real
}

/** Test support: how many paths the current stretch has remembered (0 once its microtask ran). */
export function realPathTurnSize(): number {
  return turn?.size ?? 0
}
