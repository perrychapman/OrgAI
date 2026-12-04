// Print a comparison table of scripts/bench-main.mjs result files: `node scripts/bench-main/summarize.mjs a.json b.json ...`
// (medians, with p95 in brackets). `--detail` adds the startup fs call mix, idle timer sites and the hot IPC handlers.
import * as fs from 'node:fs'

const args = process.argv.slice(2)
const detail = args.includes('--detail')
const files = args.filter((a) => !a.startsWith('--'))
const runs = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')))
const cell = (s) => (!s ? 'n/a' : s.na ? 'n/a' : s.median === undefined ? 'n/a' : `${s.median} [${s.p95}]`)
const rows = []
const add = (name, pick) => rows.push([name, ...runs.map((r) => {
  try {
    return pick(r.scenarios) ?? 'n/a'
  } catch {
    return 'n/a'
  }
})])
for (const sc of ['cold-empty', 'cold-seeded']) {
  for (const k of ['appReadyMs', 'windowCreatedMs', 'firstIpcAnsweredMs', 'wallRendererShellMs', 'syncFsCalls', 'cpuMs', 'rssMB', 'heapUsedMB']) add(`${sc} ${k}`, (s) => cell(s[sc].summary[k]))
}
for (const k of ['projects.list', 'runs.list', 'runs.get', 'runs.usageStats', 'runs.usageOverview', 'gitInfo.summary', 'gitInfo.branches', 'home.open (summary + overview together)', 'settings.get', 'connections.list']) add(`ipc ${k} ms`, (s) => (!s.ipc.summary[k] || s.ipc.summary[k].na ? 'n/a' : `${cell(s.ipc.summary[k].roundTrip)} ${(s.ipc.summary[k].bytes / 1024).toFixed(0)}KB`))
add('ipc memory rss/heap MB', (s) => `${s.ipc.memory.rssMB.toFixed(0)} / ${s.ipc.memory.heapUsedMB.toFixed(0)}`)
add('ipc memory after gc rss/heap MB', (s) => `${s.ipc.memoryAfterGc.rssMB.toFixed(0)} / ${s.ipc.memoryAfterGc.heapUsedMB.toFixed(0)}`)
for (const kind of [0, 1]) {
  add(`idle ${kind ? 'seeded' : 'empty'} cpu ms / ${'s'}`, (s) => `${s.idle[kind].cpuMs} (${s.idle[kind].cpuPct}%)`)
  add(`idle ${kind ? 'seeded' : 'empty'} timer fires/s`, (s) => `${s.idle[kind].timerFiresPerSec}`)
  add(`idle ${kind ? 'seeded' : 'empty'} fs calls`, (s) => `${s.idle[kind].fsCalls}`)
}
add('profile startup seeded total ms', (s) => `${s.profile.totalMs}`)
for (const sc of ['flood', 'flood-seeded']) {
  for (const k of ['runMs', 'runEventsSent', 'cpuMsPerEvent', 'fsCallsPerEvent', 'fsWritesPerEvent', 'bytesPerEvent', 'loopP99Ms', 'loopMaxMs']) add(`${sc} ${k}`, (s) => cell(s[sc].summary[k]))
}
add('cli --version ms', (s) => (s.cli.na ? 'n/a' : cell(s.cli.version)))
add('cli projects list ms', (s) => (s.cli.na ? 'n/a' : cell(s.cli.projectsList)))

const header = ['metric', ...runs.map((r) => r.label)]
console.log(`| ${header.join(' | ')} |`)
console.log(`|${header.map(() => ' --- ').join('|')}|`)
for (const r of rows) console.log(`| ${r.join(' | ')} |`)

if (detail) {
  for (const r of runs) {
    const s = r.scenarios
    console.log(`\n## ${r.label}`)
    const rep = s['cold-seeded']?.reps?.at(-1) ?? s['cold-empty']?.reps?.at(-1)
    if (rep) console.log('startup fs:', JSON.stringify(rep.fsTop), '\nstartup writes:', JSON.stringify(rep.writesTop), '\nstartup ipc:', JSON.stringify(rep.ipcTop))
    for (const i of s.idle ?? []) console.log(`idle ${i.kind} timers:`, JSON.stringify(i.timerSites), '\n  fs:', JSON.stringify(i.fsTop), 'writes:', JSON.stringify(i.fsWrites))
    if (s.ipc?.mainHandlers) console.log('ipc main handlers:', JSON.stringify(s.ipc.mainHandlers.slice(0, 10)))
    if (s.profile?.topSelf) console.log('startup profile top self:', JSON.stringify(s.profile.topSelf.slice(0, 20)), '\n  by file:', JSON.stringify(s.profile.byFile))
    for (const sc of ['flood', 'flood-seeded']) {
      const f = s[sc]?.reps?.find((x) => x.profile)
      if (f) console.log(`${sc} fs:`, JSON.stringify(f.fsTop), '\n  writes:', JSON.stringify(f.writesTop), '\n  profile top self:', JSON.stringify(f.profile.topSelf.slice(0, 15)))
    }
  }
}
