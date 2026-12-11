import { lstatSync, realpathSync } from 'node:fs'
import { join, posix, resolve as resolvePath, win32 } from 'node:path'
import { canonicalDeep } from '../quick/scratch'
import { isOfferableDirectory, isSafeSavedDirectory, isWithinDir, type SuggestOptions } from './permissionRules'

/** Why a folder is never an allowed directory on static grounds alone (no file-system access). */
export type AllowedDirectoryRisk = 'project' | 'unsafe'

export interface AllowedDirectoryRiskOpts {
  /** The project's folder: the folder itself and anything inside it is already free ('project'). */
  projectPath?: string
  /** The user's home folder. Empty string skips the home rules; undefined means os.homedir() (isSafeSavedDirectory). */
  home?: string
  /** OrgAI's data folder spellings; touching one in either direction is 'unsafe'. */
  deniedDirs?: readonly string[]
  /** Path flavour (tests); default process.platform. */
  platform?: NodeJS.Platform
}

/**
 * The static "too broad or sensitive" rules for Project.allowedDirectories the user saved by hand, shared by ProjectStore
 * (cleanAllowedDirectories, on save and at boot), RunManager (resolveAllowedDirectories, at run start, on the canonical
 * path) and repoClone's destination check. Lexical (win32 and darwin case-insensitive) and pure:
 * - 'project': the project folder or a folder inside it (already free).
 * - 'unsafe' (permissionRules.ts isSafeSavedDirectory): not absolute, a root, UNC / device, touching a denied folder,
 *   home or a folder containing it, inside a credential / agent config folder under home (.ssh, .aws, .gnupg, .claude,
 *   .codex, .config, AppData/Roaming, Library/Keychains, .local/bin, Documents/PowerShell ...), or a folder containing
 *   the project.
 * Folder offer review N4 (2026-12-10): exactly the rule from before folder offers, so a folder the user typed in (for
 * example `~/Documents`, a reference folder there, `C:\tools`) is never dropped at boot by the stricter card rules.
 * Everything a permission card offers, shows or saves goes through isGrantableDirectory instead, BEFORE the store.
 */
export function allowedDirectoryRisk(dir: string, opts: AllowedDirectoryRiskOpts = {}): AllowedDirectoryRisk | null {
  const platform = opts.platform ?? process.platform
  const p = platform === 'win32' ? win32 : posix
  const project = opts.projectPath && p.isAbsolute(opts.projectPath) ? opts.projectPath : undefined
  if (project && typeof dir === 'string' && p.isAbsolute(dir) && isWithinDir(project, dir, platform)) return 'project'
  const ok = isSafeSavedDirectory(dir, {
    platform,
    ...(project ? { cwd: project } : {}),
    ...(opts.deniedDirs ? { deniedDirs: [...opts.deniedDirs] } : {}),
    ...(opts.home !== undefined ? { home: opts.home } : {})
  })
  return ok ? null : 'unsafe'
}

/** `path.resolve(p)`, lower-cased on win32 and darwin (case-insensitive file systems by default). */
function foldPath(p: string): string {
  const r = resolvePath(p)
  return process.platform === 'win32' || process.platform === 'darwin' ? r.toLowerCase() : r
}

/**
 * True when `dir` exists and the file system spells it exactly as `path.resolve(dir)` does (case folded on win32 and
 * darwin): no symlink, junction, 8.3 short name or trailing-dot spelling anywhere in it. False on any error.
 */
export function isRealSpelling(dir: string): boolean {
  try {
    if (typeof dir !== 'string' || !dir) return false
    return foldPath(dir) === foldPath(realpathSync.native(resolvePath(dir)))
  } catch {
    return false
  }
}

/** Names of a PowerShell profile folder the file-system backstop looks for directly inside a folder. */
const SHELL_PROFILE_CHILDREN = ['PowerShell', 'WindowsPowerShell', 'powershell']

/**
 * Review N2 backstop: true when `dir` has a direct child named `PowerShell` or `WindowsPowerShell` (any kind of entry:
 * a Documents folder wherever it is redirected). At most three lstat calls; any error other than "not there" counts as
 * true (fails closed).
 */
export function holdsShellProfileFolder(dir: string): boolean {
  for (const name of SHELL_PROFILE_CHILDREN) {
    try {
      lstatSync(join(dir, name))
      return true
    } catch (e) {
      const code = (e as NodeJS.ErrnoException)?.code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') return true
    }
  }
  return false
}

/**
 * The one test for a folder a permission card may offer, show or grant (addDirectories suggestions, folder offers, the
 * folder a card answer saves), shared by RunManager and every adapter (folder offer review N1): offerable as typed
 * (permissionRules.ts isOfferableDirectory, strict), its own real spelling (isRealSpelling: no link, junction, 8.3 or
 * trailing-dot spelling), offerable by its real path too, and holding no PowerShell profile folder directly
 * (holdsShellProfileFolder). Reads the file system; false on any error. `opts.platform` other than this process's
 * platform is always false (the real path cannot be read).
 */
export function isGrantableDirectory(dir: string, opts: SuggestOptions = {}): boolean {
  try {
    if ((opts.platform ?? process.platform) !== process.platform) return false
    if (typeof dir !== 'string' || !isOfferableDirectory(dir, opts) || !isRealSpelling(dir)) return false
    const real = realpathSync.native(resolvePath(dir))
    if (!isOfferableDirectory(real, opts)) return false
    return !holdsShellProfileFolder(real)
  } catch {
    return false
  }
}

/**
 * The removed allowed folder (RuntimeContext.revokedDirectories) that `path` lies in, or null. Compared lexically and
 * by canonicalDeep (the real path of the nearest existing ancestor) on both sides, case folded on win32 and darwin. A
 * path whose REAL spelling is inside any `keep` folder (the project, allowedDirectories() now, referenceDirectories() for
 * reads; either spelling of the keep folder) is never revoked: a folder still allowed, or allowed again, wins. Review
 * N5: the typed spelling alone never keeps a path, so a junction inside the project pointing into a removed folder is
 * still revoked. Never throws: a path it cannot read is treated as revoked when any revoked folder exists (fails
 * closed).
 */
export function revokedFolderOf(path: string, revoked: readonly string[] | undefined, keep: readonly string[] = [], platform: NodeJS.Platform = process.platform): string | null {
  const list = (revoked ?? []).filter((r): r is string => typeof r === 'string' && r.length > 0)
  if (!list.length) return null
  const p = platform === 'win32' ? win32 : posix
  try {
    if (typeof path !== 'string' || !path || !p.isAbsolute(path)) return null
    // canonicalDeep reads the native file system: only for paths of this platform (tests pass other flavours).
    const real = (s: string): string => (platform === process.platform ? canonicalDeep(p.resolve(s)) : p.resolve(s))
    const spell = (s: string): string[] => {
      const a = p.resolve(s)
      const b = real(s)
      return a === b ? [a] : [a, b]
    }
    const mine = spell(path)
    const mineReal = real(path)
    if (keep.some((k) => typeof k === 'string' && k && p.isAbsolute(k) && spell(k).some((f) => isWithinDir(f, mineReal, platform)))) return null
    return list.find((r) => p.isAbsolute(r) && spell(r).some((f) => mine.some((m) => isWithinDir(f, m, platform)))) ?? null
  } catch {
    return list[0]
  }
}
