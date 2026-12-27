import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runHoldout } from './lib/map-bench/measure-holdout.mjs'
const root = fileURLToPath(new URL('../', import.meta.url)), args = process.argv.slice(2)
let output, tokenizerPath, unseen = false
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--output') output = args[++i]
  else if (args[i] === '--tokenizer-path') tokenizerPath = args[++i]
  else if (args[i] === '--unseen') unseen = true
  else throw new Error(`Unknown argument: ${args[i]}`)
}
if (!output) throw new Error('Usage: node scripts/bench-project-map-holdout.mjs --output <directory> [--tokenizer-path <absolute js-tiktoken path>]')
if (tokenizerPath && !isAbsolute(tokenizerPath)) throw new Error('--tokenizer-path must be absolute')
const require = createRequire(import.meta.url)
let count
if (tokenizerPath) { const encoding = require(tokenizerPath).getEncoding('o200k_base'); count = text => encoding.encode(text).length }
const load = require('jiti').createJiti(import.meta.url, { fsCache: false, alias: { '@shared': join(root, 'src/shared') } })
const { ProjectIndex } = load(join(root, 'src/main/projectMap/index.ts'))
const { openCodeSources } = load(join(root, 'src/main/projectMap/sources.ts'))
const ctx = { project: { id: 'holdout', path: root, kind: 'code' }, run: { kind: 'work', projectId: 'holdout' } }
const open = async () => {
  const source = await openCodeSources(ctx, () => true)
  return source && { ...source, list: async () => { const list = await source.list(); return { ...list, files: list.files.filter(f => f.startsWith('src/')) } }, info: id => ({ title: id, kind: /\.(?:mdx?|rst)$/i.test(id) ? 'document' : 'code' }) }
}
const cases = unseen ? (await import('./lib/map-bench/unseen.mjs')).unseenCases : undefined
const report = await runHoldout({ ProjectIndex, open, count, cases })
report.set = unseen ? 'unseen' : 'development'
const dir = resolve(output); await mkdir(dir, { recursive: true })
const target = join(dir, unseen ? 'project-map-unseen.json' : 'project-map-holdout.json')
await writeFile(target, JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify({ output: target, listing: report.listing, rows: report.rows.map(({id,method,coverage,routing,warmParity,elapsedMs}) => ({id,method,coverage,routing,warmParity,elapsedMs})) }, null, 2))
