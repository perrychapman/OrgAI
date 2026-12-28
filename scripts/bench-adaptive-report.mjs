// Offline only. One argument per planned 8-pair matrix, e.g.
// node scripts/bench-adaptive-report.mjs <folder> early:medium final:high:holdout
import { readTrials } from './lib/adaptive-bench/report.mjs'
const [dir, ...args] = process.argv.slice(2)
if (!dir || !args.length || args.some(v=>!/^[a-z0-9]+:(low|medium|high)(:holdout)?$/.test(v))) {
  console.error('Usage: node scripts/bench-adaptive-report.mjs DIR ROUND:EFFORT[:holdout] ...')
  process.exitCode=2
} else {
  const report=readTrials(dir,args.map(text=>{
    const [round,effort,suite]=text.split(':')
    return {round,effort,holdout:suite==='holdout'}
  }))
  console.log(JSON.stringify(report,null,2))
  if (report.pairs.some(pair=>[pair.base,pair.new].some(row=>['missing','invalid','mismatch'].includes(row.status)))) {
    console.error('Some cells are absent, invalid or have an inconsistent provider route. They score zero.')
    process.exitCode=1
  }
}
