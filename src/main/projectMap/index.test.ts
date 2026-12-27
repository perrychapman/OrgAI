import { describe, expect, it } from 'vitest'
import { ProjectIndex, revisionOf } from './index'
import type { MapSources } from './contracts'

function fixture(initial: Record<string, string>) {
  const files = new Map(Object.entries(initial))
  const source: MapSources = {
    async list() { return { files: [...files.keys()], partial: false } },
    async stamp(id) { const text = files.get(id); return text === undefined ? undefined : revisionOf(text) },
    async read(id) { const text = files.get(id); return text === undefined ? undefined : { text, revision: revisionOf(text) } },
    info(id) { return files.has(id) ? { title: id, kind: id.endsWith('.md') ? 'document' : 'code' } : undefined }
  }
  return { files, open: async () => source }
}
const results = (text: string) => JSON.parse(text).results as Array<{file:string; lines?:string[]; links?:string[][]; previouslyUsed?:boolean}>

describe('ProjectIndex', () => {
  it('focuses a file and line, filters unsafe lines, and respects a small budget', async () => {
    const f = fixture({ 'a.ts': 'export function target() {\n  const token = "ghp_123456789012345678901234567890123456"\n  return 42\n}\n', 'b.ts': 'export const other = 1' })
    const answer = await new ProjectIndex().query(f.open, { file: 'a.ts', line: 3, budget: 480 })
    expect(results(answer.text).map(r => r.file)).toEqual(['a.ts'])
    expect(answer.text).toContain('return 42')
    expect(answer.text).not.toContain('ghp_')
    expect(answer.text.length).toBeLessThanOrEqual(480)
    expect(answer.anchors[0].line).toBe(3)
  })

  it('finds a precise symbol among more than 56 noisy files and traces import impact', async () => {
    const noise = Object.fromEntries(Array.from({length: 80}, (_, i) => [`noise/n${i}.ts`, `export const noise${i} = ${i}`]))
    const f = fixture({ ...noise, 'src/ledger.ts': 'export function reconcileLedger() { return 1 }', 'src/client.ts': "import { reconcileLedger } from './ledger'\nexport function submit() { return reconcileLedger() }" })
    const index = new ProjectIndex()
    const found = await index.query(f.open, { query: 'definition reconcileLedger' })
    expect(results(found.text)[0].file).toBe('src/ledger.ts')
    const impact = await index.query(f.open, { query: 'reconcileLedger', file: 'src/ledger.ts', mode: 'impact' })
    expect(impact.text).toContain('src/client.ts')
  })

  it('keeps warm results consistent after changes and removals and invalidates recalled revisions', async () => {
    const f = fixture({ 'a.ts': 'export function alpha() { return 1 }', 'b.ts': 'export function alphaCaller() { return 2 }' })
    const index = new ProjectIndex()
    const old = revisionOf(f.files.get('a.ts')!)
    await index.query(f.open, { query: 'alpha' })
    f.files.set('a.ts', 'export function alpha() { return 900 }')
    f.files.delete('b.ts')
    const opts = { recalled: (id: string, rev: string) => id === 'a.ts' ? (rev === old ? 'current' as const : 'changed' as const) : undefined }
    const warm = await index.query(f.open, { query: 'alpha' }, opts)
    const cold = await new ProjectIndex().query(f.open, { query: 'alpha' }, opts)
    expect(warm.text).toBe(cold.text)
    expect(warm.text).toContain('900')
    expect(warm.text).not.toContain('b.ts')
    expect(warm.invalidated).toBe(1)
    const current = await index.query(f.open, { query: 'alpha' }, { recalled: id => id === 'a.ts' ? 'current' : undefined })
    expect(results(current.text)[0].previouslyUsed).toBe(true)
  })

  it('applies the same byte cap to cold and warm scans', async () => {
    const f = fixture({ 'a.ts': 'export const alpha = 1\n', 'b.ts': 'export const alphaTwo = 2\n', 'c.ts': 'export const alphaThree = 3\n' })
    const index = new ProjectIndex()
    const a = await index.query(f.open, { query: 'alpha' }, { maxBytes: 48 })
    const b = await index.query(f.open, { query: 'alpha' }, { maxBytes: 48 })
    expect(a.partial).toBe(true)
    expect(b.text).toBe(a.text)
    expect(b.indexed).toBe(a.indexed)
  })
})
