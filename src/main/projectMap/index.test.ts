import { describe, expect, it } from 'vitest'
import { ProjectIndex, revisionOf } from './index'
import type { MapSource, MapSources } from './contracts'

function fixture(initial: Record<string, string>, details: Record<string, Partial<MapSource>> = {}) {
  const files = new Map(Object.entries(initial))
  const source: MapSources = {
    async list() { return { files: [...files.keys()], partial: false } },
    async stamp(id) { const text = files.get(id); return text === undefined ? undefined : revisionOf(text) },
    async read(id) { const text = files.get(id); return text === undefined ? undefined : { text, revision: revisionOf(text) } },
    info(id) { return files.has(id) ? { title: id, kind: id.endsWith('.md') ? 'document' : 'code', ...details[id] } : undefined }
  }
  return { files, open: async () => source }
}
const results = (text: string) => JSON.parse(text).results as Array<{file:string; lines?:string[]; links?:string[][]; previouslyUsed?:boolean}>
const github = 'ghp_' + 'ab12'.repeat(9)
const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'bW9jay1hcHAtaWRlbnRpdHk', 'dGVzdC1zZWNyZXQ'].join('.')
const opaque = 'W1n45Vz8FAKE6vP0sD2xM3bL7jQ5cA9e'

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

  it.each([
    ['single-quoted provider token', `const sample = '${github}'`, github],
    ['double-quoted provider token', `const sample = "${github}"`, github],
    ['inline Markdown token', `# sample [preview](https://example.test/?id=${github})`, github],
    ['delimited JWT', `const sample = decode('${jwt}')`, jwt],
    ['delimited opaque value', `const sample = decode('${opaque}')`, opaque],
    ['padding on a base64 value containing a slash', `const sample = ('${opaque.slice(0, 24)}/${opaque.slice(24)}=')`, opaque.slice(0, 24)],
    ['token straddling the display cutoff', `const sample = '${'z'.repeat(285)} ${github}'`, 'ghp_']
  ])('filters a %s from ranked and focused excerpts', async (_name, unsafeLine, fragment) => {
    const f = fixture({ 'sample.ts': `export function sample() { return 42 }\n${unsafeLine}` })
    const index = new ProjectIndex()
    const ranked = await index.query(f.open, { query: 'sample', budget: 6200 })
    const focused = await index.query(f.open, { file: 'sample.ts', line: 2, budget: 6200 })
    for (const answer of [ranked, focused]) {
      expect(answer.text).toContain('return 42')
      expect(answer.text).not.toContain(fragment)
      expect(results(answer.text)[0].lines).toEqual(['1 export function sample() { return 42 }'])
    }
  })

  it('filters source ids and titles before they enter results, links, or anchors', async () => {
    const unsafeId = `src/${github}.md`
    const exact = 'redact this title fragment'
    const f = fixture({ 'visible.md': '# Visible', 'unsafe-title.md': '# Unlisted', 'exact-title.md': '# Unlisted', [unsafeId]: '# Unlisted' }, {
      'visible.md': { links: [unsafeId, 'unsafe-title.md', 'exact-title.md'] },
      'unsafe-title.md': { title: `Release note: \`${github}\`` },
      'exact-title.md': { title: `Release note: ${exact}` }
    })
    const answer = await new ProjectIndex().query(f.open, { mode: 'outline' }, {
      redact: text => text.replaceAll(exact, '[redacted]')
    })
    expect(answer.indexed).toBe(1)
    expect(results(answer.text)).toEqual([{ ref: 'm1', file: 'visible.md', lines: ['1 # Visible'] }])
    expect(answer.anchors.map(a => a.label)).toEqual(['visible.md'])
  })

  it('checks the raw query and file before opening sources', async () => {
    const index = new ProjectIndex()
    const open = async () => { throw new Error('Unexpected source open') }
    await expect(index.query(open, { query: `${'a '.repeat(260)}id=\`${github}\`` })).rejects.toThrow('Leave credentials')
    await expect(index.query(open, { file: `src/${github}.ts` })).rejects.toThrow('Leave credentials')
  })

  it('keeps ordinary identifiers, paths, and public UUID fixture values', async () => {
    const path = 'fixtures/2026/run3/service32/fixture42.md'
    const f = fixture({ [path]: '# Fixtures\nconst findPublicSampleFixtureVersion2026 = "123e4567-e89b-12d3-a456-426614174000"' })
    const answer = await new ProjectIndex().query(f.open, { file: path, line: 2 })
    expect(answer.text).toContain(path)
    expect(answer.text).toContain('findPublicSampleFixtureVersion2026')
    expect(answer.text).toContain('123e4567-e89b-12d3-a456-426614174000')
  })

  it('applies optional redaction to original excerpts in cold and warm lookups', async () => {
    const exact = 'private phrase'
    const f = fixture({ 'sample.ts': `export function sample() { return 42 }\nconst sample = '${exact}'` })
    const index = new ProjectIndex()
    const requests = [{ query: 'sample' }, { file: 'sample.ts', line: 2 }]
    expect((await index.query(f.open, requests[0])).text).toContain(exact)
    for (const request of requests) {
      const answer = await index.query(f.open, request, { redact: text => text.replaceAll(exact, '[redacted]') })
      expect(answer.text).toContain('return 42')
      expect(answer.text).not.toContain(exact)
    }
  })

  it('withholds excerpts across a multiline exact redaction or a private key block', async () => {
    const fragments = ['sample first fragment', 'sample second fragment']
    const key = ['-----BEGIN PRIVATE KEY-----', ...fragments, '-----END PRIVATE KEY-----'].join('\r\n')
    const f = fixture({ 'clean.md': '# sample safe excerpt', 'exact.md': fragments.join('\r\n'), 'key.md': key })
    const opts = { redact: (text: string) => text.replaceAll(fragments.join('\r\n'), '[redacted]') }
    const index = new ProjectIndex()
    for (const request of [{ query: 'sample' }, { file: 'exact.md', line: 2 }, { file: 'key.md', line: 2 }]) {
      const answer = await index.query(f.open, request, opts)
      if (request.query) expect(answer.text).toContain('safe excerpt')
      for (const fragment of fragments) expect(answer.text).not.toContain(fragment)
    }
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
