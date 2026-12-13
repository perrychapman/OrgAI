import { lstatSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

/**
 * Is an agent's working folder still a git worktree? (core-runtime.md "Leads that end a turn with work still running",
 * 2026-12-12.) An agent copy lives at `<checkout>/.claude/worktrees/agent-<id>`. When that folder is gone, or has lost its
 * `.git` link (a removal that stopped part way), git run from inside it finds no `.git` there and walks up to the checkout
 * that holds `.claude/worktrees`: the main checkout, or a parent report's copy. WorktreeIntegrator.toolRefusal refuses the
 * agent's tool calls then. Pure reads (lstat), never follows a link, never throws.
 */

const LONGEST_WALK = 256

const sameName = (a: string, b: string, platform: NodeJS.Platform = process.platform): boolean =>
  platform === 'win32' || platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b

/** The nearest `.claude/worktrees/agent-*` folder that is `cwd` or holds it, read from the path alone; null when none. */
export function enclosingAgentCopy(cwd: string, platform: NodeJS.Platform = process.platform): string | null {
  if (!cwd || !isAbsolute(cwd)) return null
  let cur = resolve(cwd)
  for (let i = 0; i < LONGEST_WALK; i++) {
    const parent = dirname(cur)
    if (parent === cur) return null
    // The `agent-` prefix is folded like the folder names (review L4). Not covered: a Windows 8.3 short name of any part.
    if (sameName(basename(cur).slice(0, 6), 'agent-', platform) && sameName(basename(parent), 'worktrees', platform) && sameName(basename(dirname(parent)), '.claude', platform)) return cur
    cur = parent
  }
  return null
}

/**
 * The agent copy that holds `cwd` when that copy is no longer a git worktree (the folder is gone, or it has no `.git` entry,
 * or the entry cannot be read: fail closed); null when `cwd` is in no agent copy or its copy still has its `.git` link.
 * The nearest copy decides: a live copy nested in a gutted one is still a worktree of its own.
 */
export function orphanedAgentCopy(cwd: string, platform: NodeJS.Platform = process.platform): string | null {
  const copy = enclosingAgentCopy(cwd, platform)
  if (!copy) return null
  try {
    lstatSync(join(copy, '.git'))
    return null
  } catch {
    return copy
  }
}
