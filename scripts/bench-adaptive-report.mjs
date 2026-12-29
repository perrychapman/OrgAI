// Offline only. One argument per planned 8-pair matrix, e.g.
// node scripts/bench-adaptive-report.mjs <folder> early:medium final:high:holdout fresh:high:transfer
import { readTrials } from './lib/adaptive-bench/report.mjs'
import { higherLeadTiers } from './lib/adaptive-bench/lead-profile.mjs'
const [dir, ...options] = process.argv.slice(2)
const explicitTier = options[0] === '--lead-tier'
const leadTier = explicitTier ? options[1] : 'fast'
const args = options.slice(explicitTier ? 2 : 0)
if (!dir || (explicitTier && !higherLeadTiers.includes(leadTier)) || !args.length ||
    args.some(v=>!/^[a-z0-9]+:(low|medium|high)(:(holdout|transfer))?$/.test(v))) {
  console.error('Usage: node scripts/bench-adaptive-report.mjs DIR [--lead-tier everyday|deep] ROUND:EFFORT[:holdout|:transfer] ...')
  process.exitCode=2
} else {
  const report=readTrials(dir,args.map(text=>{
    const [round,effort,suite]=text.split(':')
    return {round,effort,holdout:suite==='holdout',transfer:suite==='transfer'}
  }), leadTier)
  console.log(JSON.stringify(report,null,2))
  if (report.pairs.some(pair=>[pair.base,pair.new].some(row=>['missing','invalid','mismatch'].includes(row.status)))) {
    console.error('Some cells are absent, invalid or have an inconsistent provider route. They score zero.')
    process.exitCode=1
  }
}
