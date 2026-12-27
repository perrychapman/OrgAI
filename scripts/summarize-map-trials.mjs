import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { summarize, markdown } from './lib/map-bench/report.mjs'

const args = process.argv.slice(2)
if (args.length !== 6 || args[0] !== '--source' || args[2] !== '--prefix' || args[4] !== '--output') {
  console.error('Usage: node scripts/summarize-map-trials.mjs --source DIR --prefix PREFIX --output DIR')
  process.exitCode = 2
} else {
  try {
    const report = summarize(resolve(args[1]), args[3])
    const output = resolve(args[5]); mkdirSync(output, { recursive: true })
    writeFileSync(join(output, 'map-trials.json'), `${JSON.stringify(report, null, 2)}\n`)
    writeFileSync(join(output, 'map-trials.md'), markdown(report))
    console.log(`Wrote map-trials.json and map-trials.md to ${output}`)
  } catch (error) { console.error(`Report failed: ${error.message}`); process.exitCode = 1 }
}
