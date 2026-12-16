import { describe, expect, it } from 'vitest'
import { csvCells, csvRecords, narrowCsv } from './usageCsv'

const HEAD = 'project,client,started,started_utc,ended,kind,status,title,roles,tokens_in,tokens_out,tokens_cache_read,tokens_cache_write,cost_usd,cost_partial'
const t1 = Date.UTC(2026, 11, 10, 9, 0)
const t2 = Date.UTC(2026, 11, 10, 10, 0)
const t3 = Date.UTC(2026, 11, 10, 11, 0)
const iso = (t: number): string => new Date(t).toISOString()

describe('usage CSV narrowing (Export writes what the page shows)', () => {
  const csv =
    '﻿' +
    [
      HEAD,
      `Billing,,x,${iso(t1)},,work,finished,"Fix, then ship",0,1,1,0,0,0.500000,`,
      `Billing,,x,${iso(t2)},,work,finished,"two\r\nlines ""quoted""",0,1,1,0,0,,`,
      `'=Docs,,x,${iso(t3)},,work,finished,t,0,1,1,0,0,1.000000,true`
    ].join('\r\n')
  it('splits records on unquoted line breaks only', () => {
    const r = csvRecords(csv.slice(1))
    expect(r).toHaveLength(4)
    expect(csvCells(r[2]!)[7]).toBe('two\r\nlines "quoted"')
  })
  it('keeps the header and only the listed runs, byte for byte, with the BOM', () => {
    const out = narrowCsv(csv, [
      { startedAt: t2, projectName: 'Billing' },
      { startedAt: t3, projectName: '=Docs' }
    ])
    expect(out.kept).toBe(2)
    expect(out.csv.startsWith('﻿' + HEAD + '\r\n')).toBe(true)
    expect(out.csv).toContain('"two\r\nlines ""quoted"""')
    expect(out.csv).not.toContain('Fix, then ship')
    // Unknown cost stays an empty cell (never 0); a lower bound keeps cost_partial true.
    expect(out.csv).toMatch(/,0,0,,\r\n/)
    expect(out.csv.endsWith(',1.000000,true')).toBe(true)
  })
  it('a run with no usable start time matches the empty started_utc main writes, never throws', () => {
    const bad = [HEAD, `A,,,,,work,finished,x,0,1,1,0,0,,`].join('\r\n')
    expect(narrowCsv(bad, [{ startedAt: Number.NaN, projectName: 'A' }]).kept).toBe(1)
  })
  it('counts twins: two runs in one millisecond in one project keep two records', () => {
    const twin = [HEAD, `A,,x,${iso(t1)},,work,finished,one,0,1,1,0,0,,`, `A,,x,${iso(t1)},,work,finished,two,0,1,1,0,0,,`].join('\r\n')
    expect(narrowCsv(twin, [{ startedAt: t1, projectName: 'A' }]).kept).toBe(1)
    expect(narrowCsv(twin, [{ startedAt: t1, projectName: 'A' }, { startedAt: t1, projectName: 'A' }]).kept).toBe(2)
  })
})
