/**
 * App redesign F5 A3 / A5 (review M2): the priced one-shot drafts (schedule drafts, to-do break-downs) of each stored
 * project this month, kept in `<dataDir>/draft-spend.json` so a restart does not drop them from the project's daily and
 * monthly caps. Electron-free. Written only by the desktop host (drafts are desktop-only and the app is single-instance;
 * the orgai CLI has its own data folder and never drafts), so no cross-process lock is taken.
 *
 * - Read lazily on first use; a missing, unreadable or oversized file is an empty ledger (logged), never an error.
 * - Entries before the current month are dropped on read and on write; junk entries and ids are dropped.
 * - At most HELPER_SPEND_ENTRIES_MAX entries per project: past it the two oldest are merged into one at the later time,
 *   which keeps the total and only moves spend later (conservative for a daily cap).
 * - A failed write is logged and the in-memory ledger still counts the spend until the app quits.
 */
import { join } from 'node:path'
import { nodeVaultFs, writeFileDurable } from '../store/durableFs'
import type { VaultFs } from '../store/durableFs'
import type { HelperSpend } from './projectSpend'

/** The local month start containing `now` (projectSpend.periodBounds' monthFrom; kept here so a test mock of that module cannot break the ledger). */
function monthFrom(now: number): number {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime()
}
const periodBounds = (now: number): { monthFrom: number } => ({ monthFrom: monthFrom(now) })

export const HELPER_SPEND_FILE = 'draft-spend.json'
export const HELPER_SPEND_ENTRIES_MAX = 2000
const PROJECTS_MAX = 1000
const MAX_FILE_BYTES = 4 * 1024 * 1024
const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const validEntry = (v: unknown): v is HelperSpend =>
  isRecord(v) && typeof v.at === 'number' && Number.isFinite(v.at) && v.at > 0 && typeof v.usd === 'number' && Number.isFinite(v.usd) && v.usd > 0

/** Entries from `from` on, oldest first, merged down to the cap. */
function prune(list: readonly HelperSpend[], from: number): HelperSpend[] {
  const kept = list.filter((x) => x.at >= from).map((x) => ({ at: x.at, usd: x.usd }))
  kept.sort((a, b) => a.at - b.at)
  while (kept.length > HELPER_SPEND_ENTRIES_MAX) {
    const [a, b] = kept.splice(0, 2)
    kept.unshift({ at: b.at, usd: a.usd + b.usd })
  }
  return kept
}

export interface HelperSpendLedgerOptions {
  /** The data folder; missing = memory only (tests, a host without one). */
  dataDir?: string
  fs?: VaultFs
  log?(message: string): void
}

export class HelperSpendLedger {
  private data: Map<string, HelperSpend[]> | undefined
  private readonly file: string | undefined
  private readonly fs: VaultFs
  private readonly log: (message: string) => void

  constructor(opts: HelperSpendLedgerOptions = {}) {
    this.file = opts.dataDir ? join(opts.dataDir, HELPER_SPEND_FILE) : undefined
    this.fs = opts.fs ?? nodeVaultFs
    this.log = opts.log ?? (() => {})
  }

  /**
   * Count `usd` (finite, above zero) for the stored project; anything else is ignored. Stored project ids are
   * newId('proj') (proj_<base36>), which PROJECT_ID_RE accepts; an id it refuses could not be a file key safely.
   */
  record(projectId: string, usd: number, now: number): void {
    if (!PROJECT_ID_RE.test(projectId) || !Number.isFinite(usd) || usd <= 0) return
    const data = this.load(now)
    const from = periodBounds(now).monthFrom
    data.set(projectId, prune([...(data.get(projectId) ?? []), { at: now, usd }], from))
    for (const [id, list] of data) {
      const kept = prune(list, from)
      if (kept.length === 0) data.delete(id)
      else data.set(id, kept)
    }
    this.persist(data)
  }

  /** The project's drafts this month (copies), for projectSpend's `extras`. */
  of(projectId: string, now: number): HelperSpend[] {
    const from = periodBounds(now).monthFrom
    return (this.load(now).get(projectId) ?? []).filter((x) => x.at >= from).map((x) => ({ ...x }))
  }

  private load(now: number): Map<string, HelperSpend[]> {
    if (this.data) return this.data
    this.data = new Map()
    if (!this.file || !this.fs.existsSync(this.file)) return this.data
    let bytes: Buffer | undefined
    try {
      bytes = this.fs.readFileSync(this.file)
      if (bytes.length > MAX_FILE_BYTES) throw new Error('the file is too large')
      const parsed: unknown = JSON.parse(bytes.toString('utf8'))
      if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.projects)) throw new Error('the file is not a draft spend ledger')
      const from = periodBounds(now).monthFrom
      for (const [id, raw] of Object.entries(parsed.projects)) {
        if (this.data.size >= PROJECTS_MAX) break
        if (!PROJECT_ID_RE.test(id) || !Array.isArray(raw)) continue
        const list = prune(raw.filter(validEntry), from)
        if (list.length > 0) this.data.set(id, list)
      }
    } catch (e) {
      // Kept aside before the next write replaces it (review recheck Low), so the lost month can be read by hand.
      this.unreadable = bytes
      this.data.clear()
      this.log(`draft spend: ${HELPER_SPEND_FILE} could not be read, starting empty: ${(e as Error)?.message ?? String(e)}`)
    }
    return this.data
  }

  /** The bytes of a file that could not be read, written to `<file>.bad` before the first write. */
  private unreadable: Buffer | undefined

  private persist(data: Map<string, HelperSpend[]>): void {
    if (!this.file) return
    // Newest projects win when there are too many (they are the ones still drafting).
    const entries = [...data.entries()].sort((a, b) => (b[1].at(-1)?.at ?? 0) - (a[1].at(-1)?.at ?? 0)).slice(0, PROJECTS_MAX)
    const projects: Record<string, HelperSpend[]> = {}
    for (const [id, list] of entries) projects[id] = list
    if (this.unreadable) {
      try {
        writeFileDurable(`${this.file}.bad`, this.unreadable, { fs: this.fs })
        this.unreadable = undefined
      } catch (e) {
        this.log(`draft spend: the unreadable ${HELPER_SPEND_FILE} could not be kept aside: ${(e as Error)?.message ?? String(e)}`)
      }
    }
    try {
      writeFileDurable(this.file, `${JSON.stringify({ version: 1, projects })}\n`, { fs: this.fs })
    } catch (e) {
      this.log(`draft spend: ${HELPER_SPEND_FILE} could not be written; this spend counts until OrgAI quits: ${(e as Error)?.message ?? String(e)}`)
    }
  }
}
