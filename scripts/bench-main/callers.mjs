// Who calls a hot frame? `node scripts/bench-main/callers.mjs <file.cpuprofile> <functionName> [depth]` prints the caller
// chains (by self time of the named frame) of a V8 CPU profile written by scripts/bench-main.mjs. Analysis helper only.
import * as fs from 'node:fs'

const [file, fn, depthArg] = process.argv.slice(2)
if (!file || !fn) {
  console.error('usage: callers.mjs <file.cpuprofile> <functionName> [depth]')
  process.exit(2)
}
const depth = Number(depthArg ?? 6)
const profile = JSON.parse(fs.readFileSync(file, 'utf8'))
const byId = new Map(profile.nodes.map((n) => [n.id, n]))
const parent = new Map()
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
const self = new Map()
profile.samples.forEach((s, i) => self.set(s, (self.get(s) ?? 0) + (profile.timeDeltas[i] ?? 0)))
const label = (n) => `${n.callFrame.functionName || '(anon)'}@${(n.callFrame.url || '').replace(/^.*[\\/]/, '')}:${n.callFrame.lineNumber + 1}`
const chains = new Map()
let total = 0
for (const [id, us] of self) {
  const n = byId.get(id)
  if (!n || n.callFrame.functionName !== fn) continue
  total += us
  const chain = []
  let p = parent.get(id)
  while (p && chain.length < depth) {
    chain.push(label(byId.get(p)))
    p = parent.get(p)
  }
  const k = chain.join(' < ')
  chains.set(k, (chains.get(k) ?? 0) + us)
}
console.log(`${fn}: ${(total / 1000).toFixed(1)} ms self`)
for (const [k, us] of [...chains].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`${(us / 1000).toFixed(1).padStart(8)} ms  ${k}`)
