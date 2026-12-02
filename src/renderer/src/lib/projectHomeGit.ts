import { formatUsdCompact } from '@shared/view/cost'
import type { Schedule } from '@shared/types'
import { relativeTime } from '@shared/view/runChains'
import { oneLine } from '@shared/view/decisionTitle'
import { showHidden } from '@shared/view/hiddenChars'
import { plural, type LineTone } from './projectHome'

/**
 * The git side of the code Home: the repo strip, the health lines and "merged lately". The shape below is what this
 * file needs; `normalizeGit` maps the main process's answer onto it and drops anything it cannot trust, so a missing
 * or odd field leaves its line out instead of showing a wrong one. Pure.
 */

export interface HomeCommit {
  /** Short sha as the repository gave it (hex only; absent when it was not). */
  sha?: string
  /** Untrusted repository text: draw as plain text only. */
  subject: string
  at: number
  /** Lines added / removed; absent = the repository did not say (draw nothing, never 0). */
  added?: number
  removed?: number
}

export interface HomeGit {
  /** The checked out branch ('' when detached or unknown). */
  branch?: string
  defaultBranch?: string
  /** The newest commit on the default branch ("last merge"). */
  lastMergeAt?: number
  /** Files with uncommitted changes in the working tree. */
  dirtyFiles?: number
  /** Branches not merged into the default branch, and when the oldest one's tip was committed. */
  unmerged?: { count: number; oldestAt?: number }
  ahead?: number
  behind?: number
  /** Recent commits on the default branch, newest first. */
  commits?: HomeCommit[]
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
/** Untrusted repository text made safe to show: control characters out, hidden characters visible, clamped. */
const safe = (v: unknown, max: number): string | undefined => {
  const s = str(v)
  return s ? oneLine(showHidden(s), max) || undefined : undefined
}

/**
 * Maps the main process's `gitInfo.summary` answer (GitSummary, src/shared/types.ts) onto HomeGit; null when it holds
 * nothing usable (the git sections are then left out). Every field is checked: a missing or odd one leaves its line out.
 */
export function normalizeGit(raw: unknown): HomeGit | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const out: HomeGit = {}
  const branch = safe(r.branch, 120)
  if (branch) out.branch = branch
  const def = safe(r.defaultBranch, 120)
  if (def) out.defaultBranch = def
  const dirty = num(r.dirtyFiles)
  if (dirty !== undefined) out.dirtyFiles = dirty
  const generatedAt = num(r.generatedAt)
  const un = r.unmergedBranches as Record<string, unknown> | undefined
  const unCount = num(un?.count)
  if (unCount !== undefined) {
    const age = num(un?.oldestAgeMs)
    out.unmerged = { count: unCount, ...(age !== undefined && generatedAt !== undefined ? { oldestAt: Math.max(0, generatedAt - age) } : {}) }
  }
  const up = r.upstream as Record<string, unknown> | undefined
  const ahead = num(up?.ahead)
  const behind = num(up?.behind)
  if (ahead !== undefined) out.ahead = ahead
  if (behind !== undefined) out.behind = behind
  if (Array.isArray(r.recentCommits)) {
    const commits: HomeCommit[] = []
    for (const c of r.recentCommits) {
      const cr = c as Record<string, unknown> | null
      const subject = safe(cr?.subject, 200)
      const at = num(cr?.at)
      if (!cr || !subject || at === undefined) continue
      const sha = typeof cr.sha === 'string' && /^[0-9a-f]{4,64}$/i.test(cr.sha) ? cr.sha.slice(0, 10) : undefined
      const added = num(cr.additions)
      const removed = num(cr.deletions)
      commits.push({ ...(sha ? { sha } : {}), subject, at, ...(added !== undefined ? { added } : {}), ...(removed !== undefined ? { removed } : {}) })
    }
    out.commits = commits
    if (commits.length > 0) out.lastMergeAt = commits[0].at
  }
  return Object.keys(out).length > 0 ? out : null
}

// ---------- Repo strip ----------

export interface StripItem {
  key: string
  label: string
  value: string
  /** 'accent' | 'ok' | 'working' | 'muted': the square before the label. */
  mark: 'accent' | 'ok' | 'working' | 'muted'
  title?: string
}

/** Unmerged branches need attention once the oldest has waited this many days. */
export const STALE_BRANCH_DAYS = 7

/**
 * Which git facts need attention. Each fact is shown once: the repo strip carries it while it is fine ("none", "in
 * step", "2 ahead", a young unmerged count) and Health carries it, with its tone, once it needs attention. A fact the
 * repository did not answer is neither (never shown as zero or clean).
 */
export function gitAttention(git: HomeGit | null | undefined, now: number): { dirty: boolean; behind: boolean; staleBranches: boolean } {
  return {
    dirty: (git?.dirtyFiles ?? 0) > 0,
    behind: (git?.behind ?? 0) > 0,
    staleBranches: !!git?.unmerged && git.unmerged.count > 0 && git.unmerged.oldestAt !== undefined && ageDays(git.unmerged.oldestAt, now) >= STALE_BRANCH_DAYS
  }
}

/**
 * The mono strip under the topbar: the at-a-glance summary. Branch, default branch, last commit, remote, uncommitted
 * files, unmerged branches, folder. Each item appears only when the repository answered it (a detached head says so)
 * and Health does not own it because it needs attention (`gitAttention`). The folder is always known.
 */
export function repoStrip(git: HomeGit | null | undefined, folder: string, now: number): StripItem[] {
  const items: StripItem[] = []
  const attention = gitAttention(git, now)
  if (git) {
    items.push({ key: 'branch', label: 'branch', value: git.branch ?? 'detached', mark: 'accent', title: git.branch })
    if (git.defaultBranch && git.defaultBranch !== git.branch) items.push({ key: 'default', label: 'default', value: git.defaultBranch, mark: 'muted', title: git.defaultBranch })
  }
  if (git?.lastMergeAt !== undefined) items.push({ key: 'merge', label: 'last commit', value: relativeTime(git.lastMergeAt, now), mark: 'ok' })
  // "in step" needs both sides answered; a single known side shows only what it says (ahead), or nothing.
  if (git && !attention.behind && git.ahead !== undefined) {
    if (git.ahead > 0) items.push({ key: 'sync', label: 'remote', value: `${git.ahead} ahead`, mark: 'ok' })
    else if (git.behind !== undefined) items.push({ key: 'sync', label: 'remote', value: 'in step', mark: 'ok' })
  }
  if (git?.dirtyFiles !== undefined && !attention.dirty) items.push({ key: 'dirty', label: 'uncommitted', value: 'none', mark: 'ok' })
  if (git?.unmerged && !attention.staleBranches) items.push({ key: 'branches', label: 'unmerged', value: git.unmerged.count === 0 ? 'none' : String(git.unmerged.count), mark: git.unmerged.count === 0 ? 'ok' : 'working' })
  items.push({ key: 'folder', label: 'folder', value: folder, mark: 'muted', title: folder })
  return items
}

// ---------- Health ----------

export interface HealthLine {
  key: string
  label: string
  value: string
  tone: LineTone
}

/** Whole days between two instants, at least 0. */
function ageDays(at: number, now: number): number {
  return Math.max(0, Math.floor((now - at) / 86_400_000))
}

/** "oldest 2 days" / "oldest today". */
export function oldestText(at: number, now: number): string {
  const d = ageDays(at, now)
  return d === 0 ? 'oldest today' : `oldest ${plural(d, 'day')}`
}

/**
 * Only what needs attention: git facts `gitAttention` flags (old unmerged branches, uncommitted files, behind the
 * remote), then the schedules' newest outcomes. Healthy git facts live in the strip. Empty = the section is left out.
 */
export function healthLines(git: HomeGit | null | undefined, schedules: readonly Pick<Schedule, 'id' | 'name' | 'lastEntry' | 'consecutiveFailures' | 'state'>[], now: number): HealthLine[] {
  const lines: HealthLine[] = []
  const attention = gitAttention(git, now)
  if (attention.staleBranches && git?.unmerged) {
    const { count, oldestAt } = git.unmerged
    lines.push({ key: 'unmerged', label: 'Unmerged branches', value: `${count}${oldestAt !== undefined ? `, ${oldestText(oldestAt, now)}` : ''}`, tone: 'warn' })
  }
  if (attention.dirty && git?.dirtyFiles !== undefined) {
    lines.push({ key: 'dirty', label: 'Changes not committed', value: plural(git.dirtyFiles, 'file'), tone: 'warn' })
  }
  if (attention.behind) {
    const ahead = git?.ahead ?? 0
    const behind = git?.behind ?? 0
    lines.push({
      key: 'sync',
      label: git?.defaultBranch ? `${git.defaultBranch} and its remote` : 'Branch and its remote',
      value: [ahead > 0 ? `${ahead} ahead` : '', `${behind} behind`].filter(Boolean).join(', '),
      tone: 'warn'
    })
  }
  for (const s of schedules) {
    const e = s.lastEntry
    if (!e) continue
    const bad = e.result === 'failed' || e.outcome === 'error'
    const warn = e.result === 'skipped' || e.outcome === 'needs-you'
    lines.push({
      key: `sch:${s.id}`,
      label: s.name,
      value: bad ? 'failed' : warn ? (e.result === 'skipped' ? 'skipped' : 'needs you') : e.outcome === 'finished' ? 'finished' : e.outcome === 'stopped' ? 'stopped' : 'started',
      tone: bad ? 'bad' : warn ? 'warn' : e.outcome === 'finished' ? 'ok' : 'muted'
    })
  }
  return lines
}

// ---------- Nightly bar ----------

export interface NightlyBar {
  /** Height in percent of the track, 18 to 100. */
  height: number
  tone: 'ok' | 'bad' | 'warn'
  label: string
}

export interface OutcomeIn {
  at: number
  outcome?: 'finished' | 'error' | 'stopped' | 'needs-you'
  result?: 'started' | 'skipped' | 'failed'
  costUsd?: number | null
}

/** Most bars drawn. */
export const NIGHTLY_MAX = 14

/**
 * One bar per handled slot of a schedule, oldest left, from its real history (failed or error = tall red; skipped and
 * needs-you = amber; finished = green, its height the cost when known and otherwise a fixed low bar). Fewer than 3 entries
 * is not a pattern: returns null and the bar is left out.
 */
export function nightlyBars(entries: readonly OutcomeIn[], now: number, max = NIGHTLY_MAX): NightlyBar[] | null {
  const recent = [...entries].sort((a, b) => b.at - a.at).slice(0, max).reverse()
  if (recent.length < 3) return null
  const costs = recent.map((e) => (typeof e.costUsd === 'number' ? e.costUsd : 0))
  const top = Math.max(...costs)
  return recent.map((e, i) => {
    const bad = e.result === 'failed' || e.outcome === 'error'
    const warn = e.result === 'skipped' || e.outcome === 'needs-you'
    const tone = bad ? 'bad' : warn ? 'warn' : 'ok'
    const height = bad ? 100 : warn ? 60 : top > 0 && costs[i] > 0 ? Math.round(30 + (costs[i] / top) * 40) : 40
    const word = bad ? 'failed' : warn ? (e.result === 'skipped' ? 'skipped' : 'needs you') : e.outcome === 'finished' ? 'finished' : 'started'
    const cost = typeof e.costUsd === 'number' ? `, ${formatUsdCompact(e.costUsd)}` : ''
    return { height, tone, label: `${relativeTime(e.at, now)}: ${word}${cost}` }
  })
}

/** The text alternative of the nightly bar: "Last 14 runs: 12 finished, 2 failed". */
export function nightlySummary(bars: readonly NightlyBar[]): string {
  const n = (t: NightlyBar['tone']): number => bars.filter((b) => b.tone === t).length
  const parts = [`${n('ok')} fine`, n('bad') ? `${n('bad')} failed` : '', n('warn') ? `${n('warn')} skipped or needing you` : ''].filter(Boolean)
  return `Last ${bars.length} runs: ${parts.join(', ')}`
}

// ---------- Merged lately ----------

export interface MergedRow {
  key: string
  sha?: string
  subject: string
  /** Absent = the repository did not say; the row then shows no +/- at all. */
  added?: number
  removed?: number
  when: string
}

/** Short age for a narrow column: "now", "5 m", "2 h", "3 d", "2 w". */
export function shortAge(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return 'now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} m`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h`
  const d = Math.round(h / 24)
  return d < 14 ? `${d} d` : `${Math.round(d / 7)} w`
}

export const MERGED_MAX = 5

export function mergedRows(git: HomeGit | null | undefined, now: number, max = MERGED_MAX): MergedRow[] {
  return (git?.commits ?? []).slice(0, max).map((c, i) => ({
    key: `${i}:${c.sha ?? c.at}`,
    ...(c.sha ? { sha: c.sha } : {}),
    subject: c.subject,
    ...(c.added !== undefined ? { added: c.added } : {}),
    ...(c.removed !== undefined ? { removed: c.removed } : {}),
    when: shortAge(c.at, now)
  }))
}
