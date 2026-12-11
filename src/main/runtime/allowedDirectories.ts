import { posix, win32 } from 'node:path'
import { canonicalDeep } from '../quick/scratch'
import { isOfferableDirectory, isWithinDir } from './permissionRules'

/** Why a folder is never an allowed directory on static grounds alone (no file-system access). */
export type AllowedDirectoryRisk = 'project' | 'unsafe'

export interface AllowedDirectoryRiskOpts {
  /** The project's folder: the folder itself and anything inside it is already free ('project'). */
  projectPath?: string
  /** The user's home folder. Empty string skips the home rules; undefined means os.homedir() (isOfferableDirectory). */
  home?: string
  /** OrgAI's data folder spellings; touching one in either direction is 'unsafe'. */
  deniedDirs?: readonly string[]
  /** Path flavour (tests); default process.platform. */
  platform?: NodeJS.Platform
}

/**
 * The static "too broad or sensitive" rules for Project.allowedDirectories, shared by ProjectStore
 * (cleanAllowedDirectories, on save and at boot) and RunManager (resolveAllowedDirectories, at run start, on the
 * canonical path). Lexical (win32 and darwin case-insensitive) and pure:
 * - 'project': the project folder or a folder inside it (already free).
 * - 'unsafe' (isOfferableDirectory, the one rule list): not absolute, a root, UNC / device, touching a denied folder,
 *   home or a folder containing it, a credential / agent config / PATH folder under home (.ssh, .aws, .gnupg, .claude,
 *   .codex, .config, AppData/Roaming, Library/Keychains, .local/bin, Documents/PowerShell ...: permissionRules.ts
 *   HOME_CONFIG_DIRS) or a folder inside OR containing one (so ~/Documents, ~/Library, ~/AppData/Local, ~/.local,
 *   ~/.cargo, ~/go), a system or PATH folder inside or containing (C:\Windows, C:\Program Files, C:\ProgramData,
 *   /usr, /etc, /opt/homebrew, /Library ...), or a folder containing the project. Review H1 / M3 (2026-12-10): saved
 *   folders that only contain such a folder are now dropped too (ProjectStore at save and boot, RunManager at run start
 *   with its "too broad or sensitive" run warning).
 */
export function allowedDirectoryRisk(dir: string, opts: AllowedDirectoryRiskOpts = {}): AllowedDirectoryRisk | null {
  const platform = opts.platform ?? process.platform
  const p = platform === 'win32' ? win32 : posix
  const project = opts.projectPath && p.isAbsolute(opts.projectPath) ? opts.projectPath : undefined
  if (project && typeof dir === 'string' && p.isAbsolute(dir) && isWithinDir(project, dir, platform)) return 'project'
  const ok = isOfferableDirectory(dir, {
    platform,
    ...(project ? { cwd: project } : {}),
    ...(opts.deniedDirs ? { deniedDirs: [...opts.deniedDirs] } : {}),
    ...(opts.home !== undefined ? { home: opts.home } : {})
  })
  return ok ? null : 'unsafe'
}

/**
 * The removed allowed folder (RuntimeContext.revokedDirectories) that `path` lies in, or null. Compared lexically and
 * by canonicalDeep (the real path of the nearest existing ancestor) on both sides, case folded on win32 and darwin. A
 * path inside any `keep` folder (the project, allowedDirectories() now, referenceDirectories() for reads) is never
 * revoked: a folder still allowed, or allowed again, wins. Never throws: a path it cannot read is treated as revoked
 * when any revoked folder exists (fails closed).
 */
export function revokedFolderOf(path: string, revoked: readonly string[] | undefined, keep: readonly string[] = [], platform: NodeJS.Platform = process.platform): string | null {
  const list = (revoked ?? []).filter((r): r is string => typeof r === 'string' && r.length > 0)
  if (!list.length) return null
  const p = platform === 'win32' ? win32 : posix
  try {
    if (typeof path !== 'string' || !path || !p.isAbsolute(path)) return null
    const spell = (s: string): string[] => {
      const a = p.resolve(s)
      // canonicalDeep reads the native file system: only for paths of this platform (tests pass other flavours).
      const b = platform === process.platform ? canonicalDeep(a) : a
      return a === b ? [a] : [a, b]
    }
    const mine = spell(path)
    const inside = (folder: string): boolean => spell(folder).some((f) => mine.some((m) => isWithinDir(f, m, platform)))
    if (keep.some((k) => typeof k === 'string' && k && p.isAbsolute(k) && inside(k))) return null
    return list.find((r) => p.isAbsolute(r) && inside(r)) ?? null
  } catch {
    return list[0]
  }
}
