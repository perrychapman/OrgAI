import { isAbsolute, posix, resolve, win32 } from 'node:path'
import { hiddenCharIn } from '../capabilities/sanitize'
import { canonicalDeep, isInside, isInsideEither, isNetworkPath, pathKey } from '../quick/scratch'
import { editTargets, hasDotSegment, quickFolderEditCovered } from '../quick/sessionEdits'
import { revokedFolderOf } from './allowedDirectories'
import { permissionTargetOf } from './permissionRules'

/**
 * Live allowed folders (a folder that joined RuntimeContext.allowedDirectories() while a session runs). The Claude CLI
 * reads Options.additionalDirectories only when a query starts, so a folder granted mid-run (a folder offer card, the
 * Allowed folders panel) is not one of its working folders until the next query. The Claude adapter's PreToolUse hook
 * (and its canUseTool backstop) and the mock use this module to treat a read or edit under such a folder like one
 * under the project folder. Pure apart from realpath / lstat reads; never touches a network path.
 *
 * What counts (fails closed on anything else):
 * - Read `file_path`; Glob and Grep only with an explicit `path` (none = the cwd, not a live folder) and a Glob pattern
 *   or Grep `glob` that is relative and has no `..`; Edit / Write / MultiEdit / NotebookEdit through `editTargets`
 *   (no folder-wide request, no `.`/`..` segments).
 * - The target is the folder itself (reads only) or strictly inside it, lexically and by real path, with no symlink
 *   or junction below the folder, no protected folder segment (`.git`, `.claude`, `.codex`, `.agents`, ...) and no
 *   protected file name (quickFolderEditCovered; this applies to reads too, so such a read still asks).
 * - The target is in no read-only (reference) folder and no denied (protected, OrgAI data) folder, by either spelling.
 * - No network path, control or hidden characters.
 */

export const LIVE_FOLDER_READ_TOOLS: ReadonlySet<string> = new Set(['Read', 'Glob', 'Grep'])
export const LIVE_FOLDER_EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

export type LiveFolderAccess = 'read' | 'edit'

export interface LiveFolderLists {
  /** The folders that may free a call (already without the project folder or folders the provider knows). */
  folders: readonly string[]
  /** Reference folders: never free here (their own gate decides). */
  readOnly?: readonly string[]
  /** Protected folders (OrgAI's data folder): never free. */
  denied?: readonly string[]
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/

function cleanPath(p: unknown): p is string {
  return typeof p === 'string' && p.length > 0 && !CONTROL.test(p) && hiddenCharIn(p) === null && !hasDotSegment(p)
}

/** A glob that stays below its base: relative, no `..` anywhere (braces could build one), no home `~`. */
function safeGlob(g: unknown): boolean {
  return typeof g === 'string' && !CONTROL.test(g) && !g.includes('..') && !isAbsolute(g) && !/^[\\/~]/.test(g)
}

/** The access and target paths of a read or edit call, or null when it is neither or cannot be judged. */
export function liveFolderCall(toolName: string, input: unknown): { access: LiveFolderAccess; targets: string[] } | null {
  const i = (input && typeof input === 'object' ? input : null) as Record<string, unknown> | null
  if (!i) return null
  if (LIVE_FOLDER_EDIT_TOOLS.has(toolName)) {
    const targets = editTargets(toolName, i)
    return targets && targets.length ? { access: 'edit', targets } : null
  }
  if (toolName === 'Read') return cleanPath(i.file_path) ? { access: 'read', targets: [i.file_path] } : null
  if (toolName === 'Glob') {
    if (!cleanPath(i.path) || !safeGlob(i.pattern)) return null
    return { access: 'read', targets: [i.path] }
  }
  if (toolName === 'Grep') {
    if (!cleanPath(i.path)) return null
    if (i.glob !== undefined && !safeGlob(i.glob)) return null
    return { access: 'read', targets: [i.path] }
  }
  return null
}

/** True when `abs` is `folder` itself, lexically and by real path. */
function sameFolder(folder: string, abs: string): boolean {
  try {
    return pathKey(resolve(folder)) === pathKey(resolve(abs)) && pathKey(canonicalDeep(folder)) === pathKey(canonicalDeep(abs))
  } catch {
    return false
  }
}

/**
 * The live folder that frees one target, or null. `cwd` resolves a relative target (the agent's current folder).
 */
export function liveFolderFor(target: string, cwd: string, access: LiveFolderAccess, lists: LiveFolderLists): string | null {
  if (!cleanPath(target)) return null
  if (!isAbsolute(target) && (typeof cwd !== 'string' || !isAbsolute(cwd))) return null
  const abs = isAbsolute(target) ? target : resolve(cwd, target)
  if (isNetworkPath(abs)) return null
  try {
    for (const r of [...(lists.readOnly ?? []), ...(lists.denied ?? [])]) {
      if (typeof r !== 'string' || !r || !isAbsolute(r)) continue
      // Inside one, or above one (a Grep over a parent would search it).
      if (isInsideEither(r, abs) || (access === 'read' && isInsideEither(abs, r))) return null
    }
  } catch {
    return null
  }
  for (const f of lists.folders) {
    if (typeof f !== 'string' || !f || !isAbsolute(f) || isNetworkPath(f)) continue
    if (!isInside(f, abs) && !isInside(canonicalDeep(f), canonicalDeep(abs))) continue
    if (access === 'read' && sameFolder(f, abs)) return f
    if (quickFolderEditCovered(f, abs)) return f
  }
  return null
}

/**
 * The live folder that frees this whole call (every target inside a folder of `lists`, see the module comment), or
 * null. Edits are only judged here; whether the permission mode lets them through is the caller's decision.
 */
export function liveFolderCovers(toolName: string, input: unknown, cwd: string, lists: LiveFolderLists): { access: LiveFolderAccess; folder: string } | null {
  if (!lists.folders.length) return null
  const call = liveFolderCall(toolName, input)
  if (!call) return null
  let first: string | null = null
  for (const t of call.targets) {
    const f = liveFolderFor(t, cwd, call.access, lists)
    if (!f) return null
    first ??= f
  }
  return first ? { access: call.access, folder: first } : null
}

/**
 * Removed allowed folders (RuntimeContext.revokedDirectories, review M2). The folder a Read / Glob / Grep / edit call
 * works in, for the revoked-folder check: permissionTargetOf (an edit's or Read's file folder, a Glob `path` or the
 * fixed part of an absolute pattern, a Grep `path`), with relative paths resolved against `cwd`. A Glob or Grep with
 * no `path` searches `cwd`, so that is its target. Null for any other tool, or when no target can be judged (a UNC,
 * device or drive-relative path, a relative path with no absolute `cwd`).
 */
export function revocableTarget(toolName: string, input: unknown, cwd: string | undefined, platform: NodeJS.Platform = process.platform): { dir: string; access: LiveFolderAccess } | null {
  if (!LIVE_FOLDER_READ_TOOLS.has(toolName) && !LIVE_FOLDER_EDIT_TOOLS.has(toolName)) return null
  const p = platform === 'win32' ? win32 : posix
  const base = typeof cwd === 'string' && cwd && p.isAbsolute(cwd) ? cwd : undefined
  const t = permissionTargetOf(toolName, input, { ...(base ? { effectiveCwd: base } : {}), platform })
  if (t) return { dir: t.dir, access: t.access }
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  if ((toolName === 'Glob' || toolName === 'Grep') && (i.path === undefined || i.path === '') && base && !(toolName === 'Glob' && typeof i.pattern === 'string' && p.isAbsolute(i.pattern))) {
    return { dir: p.resolve(base), access: 'read' }
  }
  return null
}

/**
 * Folders an adapter holds itself (Codex / mock `sessionDirs` from an earlier card) that still count as free now: every
 * one is dropped while revokedFolderOf names a removed folder for it, with keep = the project plus allowedDirectories()
 * read now. Read at every check (never cached): a folder added back counts again. Fails closed: when a list cannot
 * be read, none of them counts.
 */
export function unrevokedDirs(dirs: Iterable<string>, ctx: { project: { path: string }; allowedDirectories?(): string[]; revokedDirectories?(): string[] }): string[] {
  const all = [...dirs]
  if (!all.length || !ctx.revokedDirectories) return all
  let revoked: string[]
  let keep: string[]
  try {
    revoked = ctx.revokedDirectories()
    if (!revoked.length) return all
    keep = [ctx.project.path, ...(ctx.allowedDirectories?.() ?? [])]
  } catch {
    return []
  }
  return all.filter((d) => revokedFolderOf(d, revoked, keep) === null)
}
