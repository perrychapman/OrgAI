import { posix, win32 } from 'node:path'
import { FOLDER_OFFER_THRESHOLD } from '@shared/types'
import { isWithinDir } from './permissionRules'

/**
 * Folder offers (PermissionRequest.folderOffer, docs/agent-notes/permissions.md "Folder offers"): a run that keeps asking
 * to read or change files under one folder outside the project and its allowed folders gets that folder offered on the
 * card. Pure: RunManager holds one FolderOfferState per run and supplies the free folders and the offerable check.
 *
 * Rules:
 * - Only targets outside every free folder (project, allowed folders, folders granted for this run) are counted.
 * - The folder offered is the deepest offerable ancestor of the new target (the target's own folder included) that holds
 *   at least `threshold` counted targets, this one included. None offerable: no offer.
 * - Fatigue: an offer card answered with anything but an allow for the session or the project is a decline of that
 *   folder. After FOLDER_OFFER_DECLINES_MAX declines, that folder, any folder inside it and any folder containing it are
 *   never offered again in this run.
 * - At most FOLDER_OFFER_TARGETS_MAX targets are kept (oldest dropped), so a long run stays bounded.
 */

/** Declines of one folder after which it is not offered again in this run. */
export const FOLDER_OFFER_DECLINES_MAX = 2
/** Counted targets kept per run (oldest dropped). */
export const FOLDER_OFFER_TARGETS_MAX = 500

export interface FolderOfferTarget {
  dir: string
  access: 'read' | 'edit'
}

export interface FolderOfferState {
  targets: FolderOfferTarget[]
  /** Folder -> declines (FOLDER_OFFER_DECLINES_MAX ends offers of it). */
  declines: Map<string, number>
}

export interface FolderOfferEnv {
  /** Absolute folders whose contents need no offer (project, allowed folders, session folders). */
  free: readonly string[]
  /** isOfferableDirectory with the run's home, project, data folder and reference folders. */
  offerable: (dir: string) => boolean
  platform?: NodeJS.Platform
  threshold?: number
}

export function newFolderOfferState(): FolderOfferState {
  return { targets: [], declines: new Map() }
}

const pathOf = (platform: NodeJS.Platform): typeof posix => (platform === 'win32' ? win32 : posix)
const keyOf = (dir: string, platform: NodeJS.Platform): string => (platform === 'win32' || platform === 'darwin' ? dir.toLowerCase() : dir)

function declinedNear(state: FolderOfferState, dir: string, platform: NodeJS.Platform): boolean {
  for (const [d, n] of state.declines) {
    if (n < FOLDER_OFFER_DECLINES_MAX) continue
    if (isWithinDir(d, dir, platform) || isWithinDir(dir, d, platform)) return true
  }
  return false
}

/**
 * Count `target` (when outside every free folder) and return the offer for this request, or null. Never throws on odd
 * input: a non-absolute target is ignored.
 */
export function recordAndOffer(state: FolderOfferState, target: FolderOfferTarget | null, env: FolderOfferEnv): { folder: string; access: 'read' | 'edit'; asked: number } | null {
  const platform = env.platform ?? process.platform
  const p = pathOf(platform)
  if (!target || typeof target.dir !== 'string' || !p.isAbsolute(target.dir)) return null
  const dir = p.resolve(target.dir)
  if (env.free.some((f) => typeof f === 'string' && p.isAbsolute(f) && isWithinDir(f, dir, platform))) return null
  state.targets.push({ dir, access: target.access === 'read' ? 'read' : 'edit' })
  if (state.targets.length > FOLDER_OFFER_TARGETS_MAX) state.targets.splice(0, state.targets.length - FOLDER_OFFER_TARGETS_MAX)
  const threshold = Math.max(1, env.threshold ?? FOLDER_OFFER_THRESHOLD)
  for (let a = dir; ; ) {
    if (env.offerable(a) && !declinedNear(state, a, platform)) {
      const under = state.targets.filter((t) => isWithinDir(a, t.dir, platform))
      if (under.length >= threshold) return { folder: a, access: under.some((t) => t.access === 'edit') ? 'edit' : 'read', asked: under.length }
    }
    const up = p.dirname(a)
    if (up === a) return null
    a = up
  }
}

/** The user answered an offer card for `folder` with anything but a session or project allow. */
export function recordDecline(state: FolderOfferState, folder: string, platform: NodeJS.Platform = process.platform): void {
  const k = keyOf(folder, platform)
  const existing = [...state.declines.keys()].find((d) => keyOf(d, platform) === k) ?? folder
  state.declines.set(existing, (state.declines.get(existing) ?? 0) + 1)
}
