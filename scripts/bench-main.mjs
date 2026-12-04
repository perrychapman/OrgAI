#!/usr/bin/env node
// Main-process benchmark (docs/design/perf-benchmark-main.md). Token-free: the app runs on the mock adapter (ORGAI_MOCK=1)
// against throwaway data folders under the OS temp dir (ORGAI_DATA_DIR, the CLI's --data-dir / ORGAI_CLI_DATA_DIR); it never
// talks to a provider and never opens the user's data folder.
//
//   node scripts/bench-main.mjs [appDir] [--reps 5] [--idle-sec 25] [--out file.json] [--only a,b] [--label name]
//
// appDir (default: this repository) must hold a built app (`out/main`) and its own node_modules (its own Electron). The same
// script drives the dev build and a release checkout, so a baseline is measured exactly like dev. A scenario an old version
// cannot run is recorded as "n/a" with the reason, never as a failure.
//
// Instrumentation lives in scripts/bench-main/probe.cjs, loaded into the Electron main process with Electron's own `-r` switch
// (the one Playwright uses for its loader; Playwright drops NODE_OPTIONS):
// startup marks, ipcMain.handle timings, webContents.send counts and sizes, fs calls per phase, timer callbacks (with their
// call sites while idle), an event-loop delay histogram and CPU profiles (inspector session in the main process).
//
// Scenarios: cold-empty, seed (one seeded data folder per version, made by that version's own app), cold-seeded, ipc
// (projects list, runs list, run get, usage) + memory, idle (CPU, timer wakeups, fs calls), profile (startup CPU profile on
// the seeded folder, top self-time frames), flood-seeded (the flood below in the seeded folder's first project), flood (a mock work run of FLOOD_STEPS steps with no delay between steps:
// events per second to the window, event-loop delay, fs calls and writes per event), cli (orgai --version, projects list).
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..')
const require = createRequire(import.meta.url)
const { _electron: electron } = require('playwright-core')

// ---------- arguments ----------
const argv = process.argv.slice(2)
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`)
  if (i < 0) return dflt
  const v = argv[i + 1]
  argv.splice(i, 2)
  return v
}
const REPS = Number(opt('reps', '5'))
const IDLE_SEC = Number(opt('idle-sec', '25'))
const FLOOD_STEPS = Number(opt('flood-steps', '600'))
const SEED_PROJECTS = Number(opt('seed-projects', '40'))
const SEED_RUNS = Number(opt('seed-runs', '480'))
const ONLY = opt('only', '')?.split(',').filter(Boolean)
const LABEL = opt('label', '')
const OUT = opt('out', '')
const APP_DIR = path.resolve(argv[0] ?? REPO)
const label = LABEL || (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version
  } catch {
    return path.basename(APP_DIR)
  }
})()
const want = (s) => !ONLY?.length || ONLY.includes(s)
const TMP = fs.realpathSync.native(os.tmpdir())
const WORK = fs.mkdtempSync(path.join(TMP, `orgai-bench-main-${label.replace(/[^\w.-]/g, '_')}-`))
const RUN_STAMP = new Date().toISOString().replace(/[:.]/g, '-')
// Profiles are kept beside the results (WORK, the throwaway data folders, is removed at the end).
const PROFILE_DIR = path.join(TMP, 'orgai-bench-results', `profiles-${label.replace(/[^\w.-]/g, '_')}-${RUN_STAMP}`)
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), `[${label}]`, ...a)

if (!fs.existsSync(path.join(APP_DIR, 'out', 'main'))) {
  console.error(`${APP_DIR}/out/main is missing: build that app first.`)
  process.exit(2)
}

// ---------- stats ----------
const sorted = (xs) => [...xs].filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b)
const pct = (xs, p) => {
  const s = sorted(xs)
  if (!s.length) return null
  const i = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))
  return +s[i].toFixed(2)
}
const stat = (xs) => {
  const s = sorted(xs)
  return s.length ? { n: s.length, median: pct(s, 50), p95: pct(s, 95), min: +s[0].toFixed(2), max: +s.at(-1).toFixed(2) } : { n: 0, na: true }
}

// ---------- launching ----------
function electronBinary(appDir) {
  const req = createRequire(path.join(appDir, 'package.json'))
  const bin = req('electron')
  if (typeof bin !== 'string' || !fs.existsSync(bin)) throw new Error(`Electron binary not found under ${appDir}`)
  return bin
}
const ELECTRON = electronBinary(APP_DIR)
const PROBE = path.join(HERE, 'bench-main', 'probe.cjs')

function appEnv(dataDir, extra = {}) {
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (/^(ORGAI_|E2E_)/.test(k)) delete env[k]
  return {
    ...env,
    ORGAI_DATA_DIR: dataDir,
    ORGAI_MOCK: '1',
    ORGAI_WINDOW_HIDDEN: '1',
    ORGAI_QUIET: '1',
    ORGAI_VAULT_NO_OS_KEYSTORE: '1',
    ORGAI_CLI_VAULT_NO_OS_KEYSTORE: '1',
    ...(process.env.BENCH_DEBUG ? { ORGAI_BENCH_DEBUG: process.env.BENCH_DEBUG } : {}),
    ...extra
  }
}

/** Launch the app, wait for the first window and the renderer's shell; returns the app, page and startup marks. */
async function launch(dataDir, extraEnv = {}) {
  const spawnEpoch = Date.now()
  const t0 = performance.now()
  const app = await electron.launch({ executablePath: ELECTRON, args: ['-r', PROBE, '--use-mock-keychain', APP_DIR], cwd: APP_DIR, timeout: 90_000, env: appEnv(dataDir, extraEnv) })
  const tConnected = performance.now() - t0
  const page = await app.firstWindow({ timeout: 90_000 })
  const tWindow = performance.now() - t0
  page.on('dialog', (d) => void d.accept())
  let tShell = null
  try {
    await page.waitForSelector('.sidebar, [data-testid=welcome-setup], [data-testid=dashboard]', { timeout: 90_000 })
    tShell = performance.now() - t0
  } catch {
    /* renderer did not draw; main marks still count */
  }
  const probe = await app.evaluate(() => {
    const b = globalThis.__orgaiBench
    return b ? { marks: b.marks, timeOrigin: performance.timeOrigin } : null
  })
  if (!probe) throw new Error('probe not loaded in the main process (electron -r refused?)')
  const offset = probe.timeOrigin - spawnEpoch // process start lag after spawn (ms)
  const m = probe.marks
  const fromSpawn = (v) => (typeof v === 'number' ? +(v + offset).toFixed(1) : null)
  return {
    app,
    page,
    startup: {
      processStartLagMs: +offset.toFixed(1),
      probeLoadedMs: fromSpawn(m.probeLoaded),
      appReadyMs: fromSpawn(m.appReady),
      windowCreatedMs: fromSpawn(m.windowCreated),
      firstIpcAnsweredMs: fromSpawn(m.firstIpcAnswered),
      firstIpcChannel: m.firstIpcChannel ?? null,
      firstLoadMs: fromSpawn(m.firstLoad),
      wallInspectorConnectedMs: +tConnected.toFixed(1),
      wallFirstWindowMs: +tWindow.toFixed(1),
      wallRendererShellMs: tShell == null ? null : +tShell.toFixed(1)
    }
  }
}

async function close(app) {
  try {
    await Promise.race([app.close(), new Promise((r) => setTimeout(r, 15_000))])
  } catch {
    /* already gone */
  }
  try {
    app.process()?.kill()
  } catch {
    /* gone */
  }
}

const probeCall = (app, fn, arg) => app.evaluate(fn, arg)
const phase = (app, name, opts = {}) => probeCall(app, (_e, [n, o]) => globalThis.__orgaiBench.phase(n, o), [name, opts])
const readPhase = (app, name) => probeCall(app, (_e, n) => globalThis.__orgaiBench.read(n), name)
const memory = (app) => probeCall(app, () => globalThis.__orgaiBench.memory())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function rmrf(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch {
    /* a file the app still holds */
  }
}
function copyDir(from, to) {
  fs.cpSync(from, to, { recursive: true })
}
function freshDir(name) {
  const d = path.join(WORK, `${name}-${Math.random().toString(36).slice(2, 8)}`)
  fs.mkdirSync(d, { recursive: true })
  return d
}

// ---------- the flood script ----------
function floodScript(steps) {
  const work = [
    { type: 'text', text: 'Bench: flooding events.' },
    { type: 'spawn', id: 'bench-r1', description: 'Bench report one' },
    { type: 'spawn', id: 'bench-r2', description: 'Bench report two' }
  ]
  const agents = [undefined, 'bench-r1', 'bench-r2']
  for (let i = 0; i < steps; i++) {
    const agent = agents[i % 3]
    const k = i % 4
    if (k === 0) work.push({ type: 'text', ...(agent ? { agent } : {}), text: `Step ${i}: ${'lorem ipsum dolor sit amet '.repeat(8)}` })
    else if (k === 1) work.push({ type: 'tool', ...(agent ? { agent } : {}), name: 'Read', input: { file_path: `src/file-${i}.ts` }, result: `export const v${i} = ${i}\n`.repeat(20) })
    else if (k === 2) work.push({ type: 'thinking', ...(agent ? { agent } : {}), text: `Thinking about step ${i}.` })
    else work.push({ type: 'tool', ...(agent ? { agent } : {}), name: 'Grep', input: { pattern: `v${i}` }, result: `src/file-${i}.ts:1` })
  }
  work.push({ type: 'finish', id: 'bench-r1', result: 'Done one.' }, { type: 'finish', id: 'bench-r2', result: 'Done two.' }, { type: 'text', text: 'Bench flood finished.' })
  const file = path.join(WORK, `flood-${steps}.json`)
  // delayMs 1: the mock yields to the event loop between steps (with 0 the whole run is one blocked stretch and the
  // event-loop histogram has no samples), so loop delay shows the cost of one step; CPU per event is the throughput.
  fs.writeFileSync(file, JSON.stringify({ delayMs: 1, work }))
  return file
}

/** Create a mock project through IPC (projects:create, mock: true). Returns its id or throws. */
async function createProject(page, name, dir) {
  fs.mkdirSync(dir, { recursive: true })
  const res = await page.evaluate(async ([n, d]) => {
    const p = await window.orgai.projects.create({ name: n, path: d, brief: 'Bench project.', mock: true })
    return p?.id ?? p?.project?.id ?? null
  }, [name, dir])
  if (!res) throw new Error('projects.create returned no id')
  return res
}

/** Start a work run and wait until its first idle / finished status; returns timing and event counts seen by the renderer. */
async function runToIdle(page, projectId, prompt, timeoutMs = 180_000) {
  return page.evaluate(
    async ([pid, text, limit]) => {
      let events = 0
      let byType = {}
      let runId = null
      let done
      const finished = new Promise((r) => (done = r))
      const early = []
      const off = window.orgai.onRunEvent((e) => {
        if (runId && e.runId !== runId) return
        if (!runId) early.push(e)
        events++
        byType[e.type] = (byType[e.type] ?? 0) + 1
        if (e.type === 'run.status' && ['idle', 'finished', 'error'].includes(e.status ?? e.summary?.status)) done(e.status ?? e.summary?.status)
      })
      const t0 = performance.now()
      const started = await window.orgai.runs.start({ projectId: pid, prompt: text })
      runId = started?.id ?? started?.runId ?? started?.summary?.id ?? started
      const status = await Promise.race([finished, new Promise((r) => setTimeout(() => r('timeout'), limit))])
      const ms = performance.now() - t0
      off()
      return { runId: typeof runId === 'string' ? runId : JSON.stringify(runId).slice(0, 80), status, ms, events, byType }
    },
    [projectId, prompt, timeoutMs]
  )
}

// ---------- scenarios ----------
const result = { label, appDir: APP_DIR, machine: machineInfo(), startedAt: new Date().toISOString(), options: { REPS, IDLE_SEC, FLOOD_STEPS, SEED_PROJECTS, SEED_RUNS }, scenarios: {} }

function machineInfo() {
  return { platform: process.platform, release: os.release(), arch: process.arch, cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, memGB: +(os.totalmem() / 2 ** 30).toFixed(1), node: process.version }
}

async function coldStart(name, makeDataDir) {
  const reps = []
  for (let i = 0; i < REPS; i++) {
    const dir = makeDataDir()
    const { app, startup } = await launch(dir)
    // Settle, then read what main did synchronously at startup (the 'startup' phase covers process start to now).
    await sleep(1500)
    const st = await readPhase(app, 'startup')
    const mem = await memory(app)
    await close(app)
    rmrf(dir)
    const syncCalls = Object.entries(st.fs).filter(([k]) => k.endsWith('Sync')).reduce((s, [, v]) => s + v, 0)
    reps.push({ ...startup, syncFsCalls: syncCalls, fsWrites: Object.values(st.fsWrites).reduce((a, b) => a + b, 0), cpuMs: st.cpuUserMs + st.cpuSystemMs, rssMB: mem.rssMB, heapUsedMB: mem.heapUsedMB, fsTop: topN(st.fs, 12), pkgsTop: topN(st.pkgs, 15), writesTop: topN(st.fsWrites, 12), timerFires: st.timerFires, sendCount: st.sendCount, ipcTop: ipcTop(st.ipc, 10) })
    log(`${name} rep ${i + 1}: ready ${startup.appReadyMs} window ${startup.windowCreatedMs} firstIpc ${startup.firstIpcAnsweredMs} shell ${startup.wallRendererShellMs} syncFs ${syncCalls}`)
  }
  const keys = ['processStartLagMs', 'probeLoadedMs', 'appReadyMs', 'windowCreatedMs', 'firstIpcAnsweredMs', 'firstLoadMs', 'wallFirstWindowMs', 'wallRendererShellMs', 'syncFsCalls', 'fsWrites', 'cpuMs', 'rssMB', 'heapUsedMB']
  const summary = Object.fromEntries(keys.map((k) => [k, stat(reps.map((r) => r[k]))]))
  return { summary, reps }
}

const topN = (obj, n) =>
  Object.entries(obj ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
const ipcTop = (ipc, n) =>
  Object.entries(ipc ?? {})
    .sort((a, b) => b[1].totalMs - a[1].totalMs)
    .slice(0, n)
    .map(([k, v]) => [k, { n: v.n, totalMs: +v.totalMs.toFixed(1), maxMs: +v.maxMs.toFixed(1) }])

/** One seeded data folder per version, made by that version's own app (native format), then replicated on disk. */
async function makeSeed() {
  const seedRoot = path.join(WORK, 'seed')
  const dataDir = path.join(seedRoot, 'data')
  const folders = path.join(seedRoot, 'folders')
  fs.mkdirSync(dataDir, { recursive: true })
  const script = floodScript(Math.min(FLOOD_STEPS, 400))
  const { app, page } = await launch(dataDir, { ORGAI_MOCK_SCRIPT: script })
  const projectIds = []
  // The first project's folder is a small git repository (Home asks main for its git summary).
  const repo = path.join(folders, 'p0')
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true })
  for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(repo, 'src', `f${i}.ts`), `export const v${i} = ${i}\n`)
  const git = (...a) => spawnSync('git', ['-c', 'user.name=bench', '-c', 'user.email=bench@example.invalid', ...a], { cwd: repo, encoding: 'utf8' })
  git('init', '-q')
  git('add', '-A')
  git('commit', '-q', '-m', 'bench fixture')
  try {
    for (let i = 0; i < SEED_PROJECTS; i++) projectIds.push(await createProject(page, `Bench ${String(i).padStart(2, '0')}`, path.join(folders, `p${i}`)))
    const run = await runToIdle(page, projectIds[0], 'Bench seed run')
    log(`seed: ${projectIds.length} projects, seed run ${run.runId} ${run.status} in ${run.ms.toFixed(0)} ms, ${run.events} events`)
    if (run.status !== 'timeout') await page.evaluate((id) => window.orgai.runs.stop(id).catch(() => null), run.runId)
    await sleep(2500)
  } finally {
    await close(app)
  }
  // Replicate the seed run into a long history across the projects (ids and project ids rewritten, times spread).
  // The stores live in <ORGAI_DATA_DIR>/data (userData is the folder ORGAI_DATA_DIR names).
  const storeDir = fs.existsSync(path.join(dataDir, 'data', 'runs.json')) ? path.join(dataDir, 'data') : dataDir
  const index = JSON.parse(fs.readFileSync(path.join(storeDir, 'runs.json'), 'utf8'))
  const base = index.runs.find((r) => r.projectId === projectIds[0] && r.kind !== 'setup') ?? index.runs[0]
  const recordText = fs.readFileSync(path.join(storeDir, 'runs', `${base.id}.json`), 'utf8')
  const runs = [...index.runs]
  const day = 86_400_000
  for (let i = 0; i < SEED_RUNS; i++) {
    const id = `run_${(Date.now() - i * 1000).toString(36)}${Math.random().toString(36).slice(2, 10)}`
    const pid = projectIds[i % projectIds.length]
    const shift = i * ((60 * day) / SEED_RUNS)
    const text = recordText.split(base.id).join(id).split(projectIds[0]).join(pid)
    fs.writeFileSync(path.join(storeDir, 'runs', `${id}.json`), text)
    const s = JSON.parse(JSON.stringify(base).split(base.id).join(id).split(projectIds[0]).join(pid))
    if (typeof s.startedAt === 'number') s.startedAt -= shift
    if (typeof s.endedAt === 'number') s.endedAt -= shift
    s.status = s.status === 'idle' || s.status === 'running' ? 'finished' : s.status
    runs.unshift(s)
  }
  index.runs = runs.slice(-500)
  fs.writeFileSync(path.join(storeDir, 'runs.json'), JSON.stringify(index, null, 2))
  const bytes = dirBytes(dataDir)
  log(`seed ready: ${index.runs.length} runs in the index, record ${(recordText.length / 1024).toFixed(0)} KB, data ${(bytes / 1048576).toFixed(1)} MB`)
  return { dataDir, projectIds, bigRunId: base.id, recordKB: +(recordText.length / 1024).toFixed(1), dataMB: +(bytes / 1048576).toFixed(1), runsInIndex: index.runs.length }
}

function dirBytes(d) {
  let n = 0
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    n += e.isDirectory() ? dirBytes(p) : fs.statSync(p).size
  }
  return n
}

async function ipcScenario(seed) {
  const dir = freshDir('ipc')
  copyDir(seed.dataDir, dir)
  const { app, page } = await launch(dir)
  try {
    await sleep(3000)
    await phase(app, 'ipc')
    const calls = await page.evaluate(
      async ([pid, runId, reps]) => {
        const o = window.orgai
        const defs = {
          'projects.list': () => o.projects.list(),
          'runs.list': () => o.runs.list(pid),
          'runs.get': () => o.runs.get(runId),
          'runs.usageStats': () => o.runs.usageStats({ projectId: pid }),
          'runs.usageOverview': o.runs.usageOverview ? () => o.runs.usageOverview({}) : null,
          'gitInfo.summary': o.gitInfo?.summary ? () => o.gitInfo.summary(pid) : null,
          'gitInfo.branches': o.gitInfo?.branches ? () => o.gitInfo.branches(pid) : null,
          // Opening a project's Home asks for these together (ui-perf finding): time the pair as the renderer sees it.
          'home.open (summary + overview together)': o.gitInfo?.summary && o.runs.usageOverview ? () => Promise.all([o.gitInfo.summary(pid), o.runs.usageOverview({})]) : null,
          'settings.get': () => o.settings.get(),
          'connections.list': () => o.connections.list()
        }
        const out = {}
        for (const [name, fn] of Object.entries(defs)) {
          if (!fn) {
            out[name] = { na: 'not in this version' }
            continue
          }
          const ms = []
          let size = 0
          try {
            for (let i = 0; i < reps; i++) {
              const t0 = performance.now()
              const r = await fn()
              ms.push(performance.now() - t0)
              if (i === 0) size = JSON.stringify(r ?? null).length
            }
            out[name] = { ms, bytes: size }
          } catch (e) {
            out[name] = { na: String(e?.message ?? e).slice(0, 160) }
          }
        }
        return out
      },
      [seed.projectIds[0], seed.bigRunId, 15]
    )
    const main = await readPhase(app, 'ipc')
    const mem = await memory(app)
    await probeCall(app, () => globalThis.__orgaiBench.gc())
    await sleep(500)
    const memAfterGc = await memory(app)
    const summary = {}
    for (const [k, v] of Object.entries(calls)) summary[k] = v.na ? { na: v.na } : { roundTrip: stat(v.ms), bytes: v.bytes }
    return { summary, mainHandlers: ipcTop(main.ipc, 20), memory: mem, memoryAfterGc: memAfterGc }
  } finally {
    await close(app)
    rmrf(dir)
  }
}

async function idleScenario(seed) {
  const out = []
  for (const kind of ['empty', 'seeded']) {
    const dir = freshDir(`idle-${kind}`)
    if (kind === 'seeded') copyDir(seed.dataDir, dir)
    const { app } = await launch(dir)
    try {
      await sleep(8000) // let deferred startup work finish
      await phase(app, 'idle', { trackSites: true })
      await sleep(IDLE_SEC * 1000)
      const st = await readPhase(app, 'idle')
      const syncCalls = Object.entries(st.fs).filter(([k]) => k.endsWith('Sync')).reduce((s, [, v]) => s + v, 0)
      out.push({
        kind,
        seconds: IDLE_SEC,
        cpuMs: +(st.cpuUserMs + st.cpuSystemMs).toFixed(1),
        cpuPct: +(((st.cpuUserMs + st.cpuSystemMs) / st.wallMs) * 100).toFixed(2),
        timerFires: st.timerFires,
        timerFiresPerSec: +(st.timerFires / IDLE_SEC).toFixed(2),
        timerSites: topN(st.timers, 15),
        fsCalls: Object.values(st.fs).reduce((a, b) => a + b, 0),
        syncFsCalls: syncCalls,
        fsTop: topN(st.fs, 10),
        fsWrites: topN(st.fsWrites, 10),
        sends: st.sends,
        ipc: ipcTop(st.ipc, 10),
        eventLoop: st.eventLoop
      })
      log(`idle ${kind}: cpu ${out.at(-1).cpuMs} ms over ${IDLE_SEC} s, ${st.timerFires} timer fires, ${out.at(-1).fsCalls} fs calls`)
    } finally {
      await close(app)
      rmrf(dir)
    }
  }
  return out
}

async function profileScenario(seed) {
  const dir = freshDir('profile')
  copyDir(seed.dataDir, dir)
  const { app } = await launch(dir, { ORGAI_BENCH_PROFILE_STARTUP: '1' })
  try {
    await sleep(2000)
    const file = path.join(PROFILE_DIR, `${label}-startup-seeded.cpuprofile`)
    await probeCall(app, (_e, f) => globalThis.__orgaiBench.stopProfile(f), file)
    return { file, ...summarizeProfile(JSON.parse(fs.readFileSync(file, 'utf8'))) }
  } finally {
    await close(app)
    rmrf(dir)
  }
}

/** Top self-time frames of a V8 CPU profile, aggregated by function name and script (url basename:line). */
function summarizeProfile(profile, n = 25) {
  const dt = new Map()
  const { nodes, samples, timeDeltas } = profile
  const byId = new Map(nodes.map((x) => [x.id, x]))
  for (let i = 0; i < samples.length; i++) dt.set(samples[i], (dt.get(samples[i]) ?? 0) + (timeDeltas[i] ?? 0))
  const agg = new Map()
  let total = 0
  for (const [id, us] of dt) {
    const node = byId.get(id)
    if (!node) continue
    total += us
    const cf = node.callFrame
    const url = (cf.url || '').replace(/^.*[\\/](out|node_modules)[\\/]/, '$1/').replace(/^file:\/\/\//, '')
    const key = `${cf.functionName || '(anonymous)'} ${url ? `${url}:${cf.lineNumber + 1}` : ''}`.trim()
    agg.set(key, (agg.get(key) ?? 0) + us)
  }
  const top = [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, us]) => [k, +(us / 1000).toFixed(1)])
  // Inclusive time per bundle file: what share of the samples ran app code vs node internals.
  const byFile = new Map()
  for (const [id, us] of dt) {
    const cf = byId.get(id)?.callFrame
    const f = cf?.url ? cf.url.replace(/^.*[\\/](out|node_modules)[\\/]/, '$1/').replace(/^file:\/\/\//, '').split(/[\\/]/).slice(0, 3).join('/') : `(${cf?.functionName || 'native'})`
    byFile.set(f, (byFile.get(f) ?? 0) + us)
  }
  return { totalMs: +(total / 1000).toFixed(1), topSelf: top, byFile: [...byFile.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, us]) => [k, +(us / 1000).toFixed(1)]) }
}

/**
 * The flood: one mock work run of FLOOD_STEPS steps with delayMs 0. `seed` set: the run goes in the seeded folder's first
 * project (SEED_PROJECTS projects, SEED_RUNS runs on disk) instead of a fresh folder with one project.
 */
async function floodScenario(name, seed) {
  const reps = []
  const script = floodScript(FLOOD_STEPS)
  for (let i = 0; i < Math.max(1, Math.min(REPS, 3)); i++) {
    const dir = freshDir(name)
    if (seed) copyDir(seed.dataDir, dir)
    const { app, page } = await launch(dir, { ORGAI_MOCK_SCRIPT: script })
    try {
      const pid = seed ? seed.projectIds[0] : await createProject(page, 'Bench flood', path.join(WORK, `flood-folder-${i}`))
      await sleep(seed ? 4000 : 1500)
      await phase(app, 'flood')
      const profile = i === 0
      if (profile) await probeCall(app, () => globalThis.__orgaiBench.startProfile())
      const run = await runToIdle(page, pid, 'Bench flood run')
      const st = await readPhase(app, 'flood')
      let prof = null
      if (profile) {
        const file = path.join(PROFILE_DIR, `${label}-${name}.cpuprofile`)
        await probeCall(app, (_e, f) => globalThis.__orgaiBench.stopProfile(f), file)
        prof = { file, ...summarizeProfile(JSON.parse(fs.readFileSync(file, 'utf8')), 30) }
      }
      const runEvents = st.sends['runs:event'] ?? 0
      const fsCalls = Object.values(st.fs).reduce((a, b) => a + b, 0)
      const writes = Object.values(st.fsWrites).reduce((a, b) => a + b, 0)
      const r = {
        status: run.status,
        runMs: +run.ms.toFixed(0),
        rendererEvents: run.events,
        runEventsSent: runEvents,
        allSends: st.sendCount,
        eventsPerSec: +((runEvents / run.ms) * 1000).toFixed(1),
        sendBytes: st.sendBytes,
        bytesPerEvent: runEvents ? +(st.sendBytes / st.sendCount).toFixed(0) : null,
        cpuMs: +(st.cpuUserMs + st.cpuSystemMs).toFixed(0),
        cpuMsPerEvent: runEvents ? +((st.cpuUserMs + st.cpuSystemMs) / runEvents).toFixed(3) : null,
        fsCalls,
        fsCallsPerEvent: runEvents ? +(fsCalls / runEvents).toFixed(3) : null,
        fsWrites: writes,
        fsWritesPerEvent: runEvents ? +(writes / runEvents).toFixed(3) : null,
        fsWriteMB: +(st.fsWriteBytes / 1048576).toFixed(2),
        fsTop: topN(st.fs, 12),
        writesTop: topN(st.fsWrites, 12),
        sendsByChannel: st.sends,
        eventsByType: run.byType,
        eventLoop: st.eventLoop,
        ipc: ipcTop(st.ipc, 10),
        timerFires: st.timerFires,
        profile: prof
      }
      reps.push(r)
      log(`${name} rep ${i + 1}: ${run.status} ${r.runMs} ms, ${runEvents} run events (${r.eventsPerSec}/s), loop p99 ${st.eventLoop?.p99Ms?.toFixed(1)} max ${st.eventLoop?.maxMs?.toFixed(1)} ms, fs/event ${r.fsCallsPerEvent}, writes/event ${r.fsWritesPerEvent}`)
      if (run.status !== 'timeout') await page.evaluate((id) => window.orgai.runs.stop(id).catch(() => null), run.runId)
    } catch (e) {
      reps.push({ na: String(e?.message ?? e).slice(0, 200) })
      log(`${name} failed:`, e?.message)
    } finally {
      await close(app)
      rmrf(dir)
    }
  }
  const ok = reps.filter((r) => !r.na)
  const keys = ['runMs', 'runEventsSent', 'eventsPerSec', 'bytesPerEvent', 'cpuMs', 'cpuMsPerEvent', 'fsCallsPerEvent', 'fsWritesPerEvent', 'fsWriteMB']
  const summary = Object.fromEntries(keys.map((k) => [k, stat(ok.map((r) => r[k]))]))
  summary.loopP99Ms = stat(ok.map((r) => r.eventLoop?.p99Ms))
  summary.loopMaxMs = stat(ok.map((r) => r.eventLoop?.maxMs))
  return { summary, reps }
}

function cliScenario(seed) {
  const cli = path.join(APP_DIR, 'out', 'cli', 'orgai.mjs')
  if (!fs.existsSync(cli)) return { na: 'no out/cli/orgai.mjs in this version' }
  const dataDir = freshDir('cli-data')
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (/^ORGAI_/.test(k)) delete env[k]
  Object.assign(env, { ORGAI_CLI_DATA_DIR: dataDir, ORGAI_DATA_DIR: dataDir, ORGAI_CLI_VAULT_NO_OS_KEYSTORE: '1', ORGAI_VAULT_NO_OS_KEYSTORE: '1', ORGAI_MOCK: '1', NO_COLOR: '1' })
  const runOnce = (args) => {
    const t0 = performance.now()
    const r = spawnSync(process.execPath, ['--disable-sigusr1', cli, '--data-dir', dataDir, ...args], { env, cwd: WORK, encoding: 'utf8', timeout: 60_000 })
    return { ms: performance.now() - t0, code: r.status, err: (r.stderr || '').slice(0, 200) }
  }
  const out = {}
  for (const [name, args] of [
    ['version', ['--version']],
    ['projectsList', ['projects', 'list', '--output-format', 'json']]
  ]) {
    runOnce(args) // warm the OS file cache once
    const reps = []
    let failure = null
    for (let i = 0; i < REPS; i++) {
      const r = runOnce(args)
      if (r.code !== 0) {
        failure = `exit ${r.code}: ${r.err}`
        break
      }
      reps.push(r.ms)
    }
    out[name] = failure ? { na: failure } : stat(reps)
  }
  rmrf(dataDir)
  void seed
  return out
}

// ---------- main ----------
async function main() {
  log(`app ${APP_DIR}, electron ${ELECTRON}, work ${WORK}`)
  const save = () => {
    const file = OUT ? path.resolve(OUT) : path.join(TMP, 'orgai-bench-results', `main-${label.replace(/[^\w.-]/g, '_')}-${RUN_STAMP}.json`)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(result, null, 2))
    return file
  }
  const guard = async (name, fn) => {
    if (!want(name)) return
    const t0 = performance.now()
    try {
      result.scenarios[name] = await fn()
    } catch (e) {
      result.scenarios[name] = { na: String(e?.stack ?? e).slice(0, 400) }
      log(`${name} failed:`, e?.message)
    }
    log(`${name} done in ${((performance.now() - t0) / 1000).toFixed(0)} s`)
    save()
  }
  // One unmeasured launch first: the first start of a freshly installed electron.exe is scanned by the OS (measured 25 s
  // on Windows) and fills the file cache, which would otherwise land in the first cold-start repetition only.
  try {
    const warm = freshDir('warmup')
    const { app } = await launch(warm)
    await sleep(1000)
    await close(app)
    rmrf(warm)
  } catch (e) {
    log('warm-up launch failed:', e?.message)
  }
  await guard('cold-empty', () => coldStart('cold-empty', () => freshDir('cold-empty')))
  let seed = null
  const needsSeed = ['cold-seeded', 'ipc', 'idle', 'profile', 'flood-seeded'].some(want)
  if (needsSeed) {
    try {
      seed = await makeSeed()
      result.seed = { ...seed, dataDir: undefined }
    } catch (e) {
      result.seed = { na: String(e?.stack ?? e).slice(0, 400) }
      log('seed failed:', e?.message)
    }
  }
  if (seed) {
    await guard('cold-seeded', () =>
      coldStart('cold-seeded', () => {
        const d = freshDir('cold-seeded')
        copyDir(seed.dataDir, d)
        return d
      })
    )
    await guard('ipc', () => ipcScenario(seed))
    await guard('idle', () => idleScenario(seed))
    await guard('profile', () => profileScenario(seed))
    await guard('flood-seeded', () => floodScenario('flood-seeded', seed))
  }
  await guard('flood', () => floodScenario('flood'))
  await guard('cli', () => cliScenario(seed))
  result.finishedAt = new Date().toISOString()
  const file = save()
  log(`results: ${file}`)
  if (!process.env.BENCH_KEEP) rmrf(WORK)
  log(`profiles kept in ${PROFILE_DIR}`)
}

main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
