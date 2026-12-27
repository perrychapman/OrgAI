import { performance } from 'node:perf_hooks'
import { budgets, lexical } from './benchmark.mjs'
import { holdoutCases } from './holdout.mjs'

export function measure(evidence, lines, paths) {
  const unique = [...new Set(paths)]
  const gold = [...new Set(evidence.map(e => e.file))]
  const found = evidence.filter(e => lines.some(l => l.file === e.file && l.text.includes(e.contains))).length
  return { filesFound: gold.filter(f => unique.includes(f)).length, filesTotal: gold.length,
    top1: gold.includes(unique[0]), linesFound: found, linesTotal: evidence.length, wholeCase: found === evidence.length }
}
export function mapLines(answer) {
  const results = JSON.parse(answer.text).results ?? []
  return { paths: results.map(r => r.file), lines: results.flatMap(r => (r.lines ?? []).map(text => ({ file: r.file, text: String(text).replace(/^\d+ /, '') }))) }
}
export function traffic(request, result, count) {
  const a = JSON.stringify(request), b = JSON.stringify(result)
  return { bytes: Buffer.byteLength(a) + Buffer.byteLength(b), ...(count ? { tokens: count(a) + count(b) } : { estimatedTokens: Math.ceil((a.length + b.length) / 4) }) }
}
async function opened(source, paths, evidence, k) {
  const chosen = [...new Set(paths)].slice(0, k), lines = []
  let bytes = 0
  for (const file of chosen) {
    const item = await source.read(file)
    if (!item) continue
    bytes += Buffer.byteLength(item.text)
    for (const text of item.text.split(/\r?\n/)) lines.push({ file, text })
  }
  return { filesOpened: chosen.length, bytes, coverage: measure(evidence, lines, chosen) }
}
export async function runHoldout({ ProjectIndex, open, count, cases = holdoutCases }) {
  const source = await open()
  if (!source) throw new Error('Code sources unavailable')
  const listing = await source.list(), files = {}
  for (const file of listing.files) { const item = await source.read(file); if (item) files[file] = item.text }
  const rows = [], index = new ProjectIndex()
  for (const c of cases) {
    const request = { query: c.question, budget: budgets[c.level] }
    let t = performance.now(); const answer = await index.query(open, request); const elapsedMs = performance.now() - t
    t = performance.now(); const warm = await index.query(open, request); const warmMs = performance.now() - t
    const map = mapLines(answer), warmMap = mapLines(warm)
    rows.push({ id: c.id, level: c.level, method: 'map', elapsedMs, warmMs,
      routing: { partial: answer.partial, indexed: answer.indexed, parsed: answer.parsed, warmPartial: warm.partial, warmIndexed: warm.indexed, warmParsed: warm.parsed },
      warmParity: answer.text === warm.text, warmCoverage: measure(c.evidence, warmMap.lines, warmMap.paths),
      topPaths: map.paths, coverage: measure(c.evidence, map.lines, map.paths), traffic: traffic(request, JSON.parse(answer.text), count),
      extraRead: await opened(source, map.paths, c.evidence, 5) })
    t = performance.now(); const hits = lexical(files, c.question, request.budget); const lexicalMs = performance.now() - t
    const paths = [...new Set(hits.map(h => h.file))]
    rows.push({ id: c.id, level: c.level, method: 'lexical', elapsedMs: lexicalMs, topPaths: paths,
      coverage: measure(c.evidence, hits, paths), traffic: traffic(request, hits, count), extraRead: await opened(source, paths, c.evidence, 5) })
  }
  return { description: 'Offline navigation; strict literal line and file recall, not answer correctness. Extra read opens first five ranked files, selected without gold. Index and corpus loading I/O excluded from per-query time.', listing: { files: listing.files.length, partial: listing.partial, readable: Object.keys(files).length }, budgets, rows }
}
