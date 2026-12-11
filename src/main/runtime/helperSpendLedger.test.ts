import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HELPER_SPEND_ENTRIES_MAX, HELPER_SPEND_FILE, HelperSpendLedger } from './helperSpendLedger'
import { periodBounds } from './projectSpend'

// F5 A3 / A5 review M2: priced drafts survive a restart so they keep counting toward the project's daily and monthly caps.

let dir: string
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-draftspend-')))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const now = new Date(2026, 11, 11, 15).getTime()

describe('HelperSpendLedger', () => {
  it('keeps what it recorded across a new instance (a restart)', () => {
    const a = new HelperSpendLedger({ dataDir: dir })
    a.record('p1', 0.25, now)
    a.record('p1', 0.5, now + 1)
    a.record('p2', 1, now)
    const b = new HelperSpendLedger({ dataDir: dir })
    expect(b.of('p1', now + 2).map((x) => x.usd)).toEqual([0.25, 0.5])
    expect(b.of('p2', now + 2)).toEqual([{ at: now, usd: 1 }])
    expect(b.of('p3', now + 2)).toEqual([])
  })

  it('ignores zero, negative, non-finite costs and bad project ids', () => {
    const l = new HelperSpendLedger({ dataDir: dir })
    for (const usd of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) l.record('p1', usd, now)
    l.record('../x', 1, now)
    expect(l.of('p1', now)).toEqual([])
    expect(new HelperSpendLedger({ dataDir: dir }).of('../x', now)).toEqual([])
  })

  it('drops entries from before the current month on read', () => {
    const lastMonth = periodBounds(now).monthFrom - 1
    writeFileSync(join(dir, HELPER_SPEND_FILE), JSON.stringify({ version: 1, projects: { p1: [{ at: lastMonth, usd: 9 }, { at: now, usd: 1 }] } }))
    expect(new HelperSpendLedger({ dataDir: dir }).of('p1', now)).toEqual([{ at: now, usd: 1 }])
  })

  it('reads junk as an empty ledger or drops the junk entries, and logs', () => {
    const logs: string[] = []
    writeFileSync(join(dir, HELPER_SPEND_FILE), '{not json')
    expect(new HelperSpendLedger({ dataDir: dir, log: (m) => logs.push(m) }).of('p1', now)).toEqual([])
    expect(logs[0]).toMatch(/could not be read/)
    // The unreadable file is kept aside before the next write replaces it.
    const corrupt = new HelperSpendLedger({ dataDir: dir })
    corrupt.record('p1', 0.5, now)
    expect(readFileSync(join(dir, `${HELPER_SPEND_FILE}.bad`), 'utf8')).toBe('{not json')
    expect(new HelperSpendLedger({ dataDir: dir }).of('p1', now)).toEqual([{ at: now, usd: 0.5 }])
    writeFileSync(join(dir, HELPER_SPEND_FILE), JSON.stringify({ version: 1, projects: { p1: [{ at: now, usd: 'x' }, null, { at: now, usd: 2 }], 'bad id': [{ at: now, usd: 3 }] } }))
    const l = new HelperSpendLedger({ dataDir: dir })
    expect(l.of('p1', now)).toEqual([{ at: now, usd: 2 }])
    expect(l.of('bad id', now)).toEqual([])
  })

  it('merges the oldest entries past the cap, keeping the total', () => {
    // A file already over the cap (as a long month would leave it), then one more record: written back at the cap.
    const over = Array.from({ length: HELPER_SPEND_ENTRIES_MAX + 4 }, (_, i) => ({ at: now + i, usd: 0.01 }))
    writeFileSync(join(dir, HELPER_SPEND_FILE), JSON.stringify({ version: 1, projects: { p1: over } }))
    const l = new HelperSpendLedger({ dataDir: dir })
    l.record('p1', 0.01, now + HELPER_SPEND_ENTRIES_MAX + 4)
    const list = l.of('p1', now + HELPER_SPEND_ENTRIES_MAX + 5)
    expect(list).toHaveLength(HELPER_SPEND_ENTRIES_MAX)
    expect(list.reduce((s, x) => s + x.usd, 0)).toBeCloseTo((HELPER_SPEND_ENTRIES_MAX + 5) * 0.01, 9)
    const file = JSON.parse(readFileSync(join(dir, HELPER_SPEND_FILE), 'utf8')) as { projects: Record<string, unknown[]> }
    expect(file.projects.p1).toHaveLength(HELPER_SPEND_ENTRIES_MAX)
  })

  it('without a data folder counts in memory only', () => {
    const l = new HelperSpendLedger()
    l.record('p1', 1, now)
    expect(l.of('p1', now)).toEqual([{ at: now, usd: 1 }])
  })
})
