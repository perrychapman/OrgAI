#!/usr/bin/env node
// Renderer performance benchmark (token-free: mock adapter, a throwaway data dir and fixture repository per iteration).
// Method, machine notes and results: docs/design/perf-benchmark-renderer.md.
//
//   node scripts/bench-renderer.mjs [appDir] [flags]
//
// appDir is a checkout with a built app (out/main/index.js, out/renderer) and its own node_modules (its own Electron);
// default: this repository. The same script drives the dev build and an older release's build: selectors are tolerant and a
// scenario an old version does not have is recorded as "n/a" instead of failing.
//
// Flags: --runs <n> (3; each run is a fresh launch on a fresh data dir), --label <text> (the app's version), --out <file.json>
// (bench-results/renderer/<label>-<UTC time>.json), --idle <s> (20; idle CPU window), --steps <n> (300; mock run steps),
// --delay <ms> (20; mock delay between steps), --rounds <n> (3; view switch rounds per run), --profile (one extra
// instrumented run: React component render counts per scenario and the busiest functions in a trace; its timings are
// perturbed and kept out of the summary), --only <a,b> (scenarios: cold,reload,views,stream,typing,scroll,heap,idle),
// --keep (keep data dirs), --projects <n> (1; seed n mock projects), --compare <a.json> <b.json> ... (print saved medians side
// by side; BENCH_FILTER=<regex>, BENCH_P95=1), BENCH_TRACE_STACK=1 (trace the JS stack of forced layouts; adds overhead).
//
// Windows are shown inactive (ORGAI_WINDOW_INACTIVE=1: visible and painting, not focused) with Chromium's native occlusion
// tracking off, so a window behind another one keeps painting. ORGAI_QUIET=1 keeps notifications off where supported.
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..')
const TMP = fs.realpathSync.native(os.tmpdir())
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)

// --compare a.json b.json ...: the medians of saved results side by side (BENCH_FILTER=<regex> keeps matching metrics,
// BENCH_P95=1 adds the p95 after a slash). Reads files only; launches nothing.
if (process.argv[2] === '--compare') {
  const data = process.argv.slice(3).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')))
  const keys = [...new Set(data.flatMap((d) => Object.keys(d.summary)))]
  const filter = process.env.BENCH_FILTER ? new RegExp(process.env.BENCH_FILTER) : null
  const cell = (v) => (v ? `${v.median}${process.env.BENCH_P95 ? `/${v.p95}` : ''}` : 'n/a').padStart(16)
  console.log('metric'.padEnd(44) + data.map((d) => d.label.slice(0, 15).padStart(16)).join(''))
  for (const k of keys) if (!filter || filter.test(k)) console.log(k.padEnd(44) + data.map((d) => cell(d.summary[k])).join(''))
  for (const d of data) console.log(`${d.label}: entry JS ${d.bundle.entryJsBytes}, entry CSS ${d.bundle.entryCssBytes}, all JS ${d.bundle.allJsBytes}, Electron ${d.electron}, failed runs ${d.runs.filter((r) => r.error).length}`)
  process.exit(0)
}

process.env.ORGAI_VAULT_NO_OS_KEYSTORE = '1'
process.env.ORGAI_CLI_VAULT_NO_OS_KEYSTORE = '1'

// ---------- Arguments ----------
function parseArgs(argv) {
  const o = { appDir: REPO, runs: 3, label: '', out: '', idle: 20, steps: 300, delay: 20, rounds: 3, profile: false, only: null, keep: false, projects: 1 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => argv[++i]
    if (a === '--runs') o.runs = Number(next())
    else if (a === '--label') o.label = next()
    else if (a === '--out') o.out = next()
    else if (a === '--idle') o.idle = Number(next())
    else if (a === '--steps') o.steps = Number(next())
    else if (a === '--delay') o.delay = Number(next())
    else if (a === '--rounds') o.rounds = Number(next())
    else if (a === '--profile') o.profile = true
    else if (a === '--only') o.only = new Set(next().split(','))
    else if (a === '--keep') o.keep = true
    else if (a === '--projects') o.projects = Math.max(1, Number(next()))
    else if (!a.startsWith('--')) o.appDir = path.resolve(a)
    else throw new Error(`unknown flag ${a}`)
  }
  return o
}
const opt = parseArgs(process.argv.slice(2))
const want = (s) => !opt.only || opt.only.has(s)

const appPkg = JSON.parse(fs.readFileSync(path.join(opt.appDir, 'package.json'), 'utf8'))
const appSha = (() => {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: opt.appDir, encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
})()
const label = opt.label || `${appPkg.version}-${appSha}`
if (!fs.existsSync(path.join(opt.appDir, 'out', 'main', 'index.js'))) throw new Error(`${opt.appDir}: out/main/index.js missing (build it first)`)

function electronBinary(appDir) {
  const bin = createRequire(path.join(appDir, 'package.json'))('electron')
  if (typeof bin !== 'string' || !fs.existsSync(bin)) throw new Error(`Electron binary not found for ${appDir}`)
  return bin
}
const electronVersion = (() => {
  try {
    const req = createRequire(path.join(opt.appDir, 'package.json'))
    return JSON.parse(fs.readFileSync(req.resolve('electron/package.json'), 'utf8')).version
  } catch {
    return 'unknown'
  }
})()

// ---------- Statistics ----------
const median = (xs) => quantile(xs, 0.5)
function quantile(xs, q) {
  const v = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b)
  if (!v.length) return null
  const pos = (v.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return v[lo] + (v[hi] - v[lo]) * (pos - lo)
}
const round = (x, d = 1) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d)

// ---------- Bundle sizes ----------
function bundleSizes(appDir) {
  const dir = path.join(appDir, 'out', 'renderer')
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
  const refs = [...html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1])
  const size = (rel) => fs.statSync(path.join(dir, rel)).size
  const assets = fs.readdirSync(path.join(dir, 'assets'))
  const total = (ext) => assets.filter((f) => f.endsWith(ext)).reduce((n, f) => n + size(path.join('assets', f)), 0)
  const entryJs = refs.filter((r) => r.endsWith('.js'))
  const entryCss = refs.filter((r) => r.endsWith('.css'))
  return {
    entryJsBytes: entryJs.reduce((n, r) => n + size(r), 0),
    entryJsFiles: entryJs.map((r) => `${path.basename(r)} ${size(r)}`),
    entryCssBytes: entryCss.reduce((n, r) => n + size(r), 0),
    allJsBytes: total('.js'),
    allCssBytes: total('.css'),
    jsChunks: assets.filter((f) => f.endsWith('.js')).length
  }
}

// ---------- Fixture ----------
function git(cwd, args) {
  return execFileSync('git', ['-c', 'user.name=OrgAI Bench', '-c', 'user.email=bench@orgai.local', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}
function makeRepo(root) {
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'bench-fixture', version: '0.1.0', type: 'module' }, null, 2))
  fs.writeFileSync(path.join(root, 'README.md'), '# bench fixture\n')
  fs.writeFileSync(path.join(root, 'src', 'example.ts'), 'export const x = 1\n')
  git(root, ['init', '-q', '-b', 'main'])
  git(root, ['config', 'user.name', 'OrgAI Bench'])
  git(root, ['config', 'user.email', 'bench@orgai.local'])
  git(root, ['add', '-A'])
  git(root, ['commit', '-q', '-m', 'initial'])
}

/** A long mock work run: markdown text, tool calls with multi-line results, three reports. Ends with END_MARK. */
const END_MARK = 'BENCH-STREAM-END'
function mockScript(steps, delayMs) {
  const work = [{ type: 'text', text: 'Planning the benchmark work: reading the repository, delegating, reviewing.' }]
  const para = (i) =>
    `Step ${i}: I looked at **module ${i % 17}** and the \`handler${i}\` function.\n\n- reads the config\n- writes \`out/${i}.json\`\n- calls [the docs](https://example.invalid/${i})\n\n` +
    (i % 5 === 0 ? '```ts\nexport function handler' + i + '(input: string): number {\n  return input.length * ' + i + '\n}\n```\n' : 'Nothing else changed in this part of the tree.')
  const result = (i) => Array.from({ length: 12 }, (_, k) => `src/module-${i % 17}/file-${k}.ts:${10 + k}: const value${k} = compute(${i}, ${k})`).join('\n')
  const reports = 3
  const perReport = Math.floor(steps / 6)
  let n = 0
  for (let r = 0; r < reports; r++) {
    const id = `bench-report-${r + 1}`
    work.push({ type: 'spawn', id, description: `Benchmark report ${r + 1}` })
    for (let k = 0; k < perReport; k++, n++) {
      if (k % 2 === 0) work.push({ type: 'tool', agent: id, name: 'Grep', input: { pattern: `value${k}`, path: 'src' }, result: result(n) })
      else work.push({ type: 'text', agent: id, text: para(n) })
    }
    work.push({ type: 'finish', id, result: `Report ${r + 1} finished.` })
  }
  for (; n < steps; n++) {
    if (n % 3 === 0) work.push({ type: 'tool', name: 'Read', input: { file_path: `src/module-${n % 17}/file.ts` }, result: result(n) })
    else work.push({ type: 'text', text: para(n) })
  }
  work.push({ type: 'text', text: `${END_MARK}: all steps done.` })
  return { delayMs, work }
}

// ---------- Launch ----------
const PROJECT = 'Bench project'
const W = 1424
const H = 881

// In-page instrumentation, installed on every document load after the first (addInitScript): React commit counter through
// the DevTools hook (React calls it in production builds), long tasks, Event Timing for typing, the shell-ready time, and in
// profile mode a per-component render count (DevTools' own didFiberRender rule, walked only where the tree changed).
const INIT = `(() => {
  const B = (window.__bench = { commits: 0, lt: [], ev: [], keys: [], typing: false, renders: null, shellAt: null })
  const isComp = (t) => t === 0 || t === 1 || t === 11 || t === 14 || t === 15
  const nameOf = (f) => {
    const t = f.type
    if (!t) return '?'
    if (typeof t === 'function') return t.displayName || t.name || 'anon'
    if (t.displayName) return t.displayName
    if (t.render) return t.render.displayName || t.render.name || 'forwardRef'
    if (t.type) return (t.type.displayName || t.type.name || 'memo')
    return '?'
  }
  const walk = (fiber) => {
    for (let f = fiber; f; f = f.sibling) {
      const alt = f.alternate
      if (isComp(f.tag)) {
        const key = nameOf(f) + (alt === null ? ' (mount)' : '')
        if (alt === null || (f.flags & 1) === 1) B.renders[key] = (B.renders[key] || 0) + 1
      }
      if (f.child && !(alt && alt.child === f.child)) walk(f.child)
    }
  }
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, renderers: new Map(), isDisabled: false,
    inject() { return 1 }, checkDCE() {}, onScheduleFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id, root) { B.commits++; if (B.renders) { try { walk(root.current.child) } catch (e) {} } }
  }
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) B.lt.push([e.startTime, e.duration]) }).observe({ type: 'longtask' }) } catch {}
  try { new PerformanceObserver((l) => { if (B.typing) for (const e of l.getEntries()) B.ev.push([e.name, e.duration, e.interactionId || 0]) }).observe({ type: 'event', durationThreshold: 16 }) } catch {}
  addEventListener('keydown', (e) => {
    if (!B.typing) return
    const ts = e.timeStamp
    requestAnimationFrame(() => setTimeout(() => B.keys.push(performance.now() - ts), 0))
  }, true)
  const ready = () => document.querySelector('#sidebar') && document.querySelector('[data-testid=dashboard], .editor, [data-testid=project-home]')
  const mo = new MutationObserver(() => { if (B.shellAt == null && ready()) { B.shellAt = performance.now(); mo.disconnect() } })
  const start = () => mo.observe(document.documentElement, { childList: true, subtree: true })
  if (document.documentElement) start(); else addEventListener('DOMContentLoaded', start)
})()`

async function launchApp(dataDir, scriptFile) {
  const env = {
    ...process.env,
    ORGAI_DATA_DIR: dataDir,
    ORGAI_MOCK: '1',
    ORGAI_MOCK_SCRIPT: scriptFile,
    ORGAI_WINDOW_INACTIVE: '1',
    ORGAI_QUIET: '1'
  }
  delete env.ORGAI_WINDOW_HIDDEN
  const t0 = performance.now()
  const app = await electron.launch({
    executablePath: electronBinary(opt.appDir),
    args: ['--use-mock-keychain', '--disable-features=CalculateNativeWinOcclusion', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', opt.appDir],
    cwd: opt.appDir,
    timeout: 90_000,
    env
  })
  const page = await app.firstWindow()
  const tWindow = performance.now() - t0
  page.on('pageerror', (e) => log('pageerror:', e.message.slice(0, 160)))
  page.on('dialog', (d) => void d.accept())
  page.setDefaultTimeout(30_000)
  await page.waitForSelector('#sidebar', { timeout: 90_000 })
  const tSidebar = performance.now() - t0
  await page.waitForSelector('[data-testid=dashboard], .editor, [data-testid=project-home]', { timeout: 90_000 })
  const tShell = performance.now() - t0
  return { app, page, tWindow, tSidebar, tShell }
}

async function closeApp(app) {
  const proc = app.process()
  await Promise.race([app.close().catch(() => {}), sleep(10_000)])
  try {
    proc.kill()
  } catch {
    /* gone */
  }
}

async function setSize(app, page) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setContentSize(w, h)
  }, [W, H])
  await page.waitForFunction((w) => Math.abs(window.innerWidth - w) <= 1, W, { timeout: 10_000 }).catch(() => {})
}

// ---------- CDP helpers ----------
async function metrics(cdp) {
  await cdp.send('Performance.enable').catch(() => {})
  const { metrics: m } = await cdp.send('Performance.getMetrics')
  return Object.fromEntries(m.map((x) => [x.name, x.value]))
}

const TRACE_CATS = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel', 'v8.execute', 'blink.user_timing', 'v8', 'disabled-by-default-v8.gc', ...(process.env.BENCH_TRACE_STACK === '1' ? ['disabled-by-default-devtools.timeline.stack'] : [])].join(',')
async function traceStart(cdp) {
  await cdp.send('Tracing.start', { categories: TRACE_CATS, transferMode: 'ReturnAsStream' })
}
async function traceStop(cdp) {
  const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r))
  await cdp.send('Tracing.end')
  const { stream } = await done
  const parts = []
  for (;;) {
    const { data, eof, base64Encoded } = await cdp.send('IO.read', { handle: stream, size: 4 << 20 })
    parts.push(base64Encoded ? Buffer.from(data, 'base64').toString('utf8') : data)
    if (eof) break
  }
  await cdp.send('IO.close', { handle: stream }).catch(() => {})
  const json = JSON.parse(parts.join(''))
  return Array.isArray(json) ? json : json.traceEvents
}

const SCRIPT = new Set(['FunctionCall', 'EvaluateScript', 'v8.compile', 'v8.compileModule', 'v8.evaluateModule', 'TimerFire', 'FireAnimationFrame', 'EventDispatch', 'v8.callFunction', 'V8.Execute', 'RunMicrotasks', 'v8.run', 'FireIdleCallback', 'v8.produceModuleCache', 'v8.produceCache'])
const STYLE = new Set(['UpdateLayoutTree', 'RecalculateStyles', 'ParseAuthorStyleSheet', 'InvalidateLayout', 'ScheduleStyleRecalculation'])
const LAYOUT = new Set(['Layout', 'UpdateLayerTree', 'HitTest'])
const PAINT = new Set(['Paint', 'PrePaint', 'Layerize', 'PaintImage', 'Commit', 'UpdateLayer', 'CompositeLayers', 'Decode Image'])
const GC = (n) => /GC|Scavenge|MarkCompact|Sweep/.test(n)

/** Main-thread breakdown of a trace: busy time, long tasks, self time per bucket, frames, top JS functions. */
function analyseTrace(events) {
  const threadNames = new Map()
  for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') threadNames.set(`${e.pid}:${e.tid}`, e.args?.name)
  const counts = new Map()
  for (const e of events) {
    const k = `${e.pid}:${e.tid}`
    if (threadNames.get(k) === 'CrRendererMain') counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  const main = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  if (!main) return null
  // Complete events (X) plus B/E pairs, on the renderer main thread.
  const xs = []
  const open = []
  for (const e of events) {
    if (`${e.pid}:${e.tid}` !== main) continue
    if (e.ph === 'X') xs.push({ name: e.name, ts: e.ts, dur: e.dur ?? 0, args: e.args })
    else if (e.ph === 'B') open.push(e)
    else if (e.ph === 'E') {
      const b = open.pop()
      if (b) xs.push({ name: b.name, ts: b.ts, dur: e.ts - b.ts, args: b.args })
    }
  }
  xs.sort((a, b) => a.ts - b.ts || b.dur - a.dur)
  // Top-level tasks only (a RunTask can nest another one, or ThreadControllerImpl::RunTask).
  const tasks = []
  let taskEnd = -Infinity
  for (const e of xs) {
    if ((e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask') && e.ts >= taskEnd) {
      tasks.push(e)
      taskEnd = e.ts + e.dur
    }
  }
  const span = xs.length ? (xs[xs.length - 1].ts + xs[xs.length - 1].dur - xs[0].ts) / 1000 : 0
  // Self time per event name (nesting by a stack).
  const self = new Map()
  const fnSelf = new Map()
  const stack = []
  for (const e of xs) {
    while (stack.length && stack[stack.length - 1].ts + stack[stack.length - 1].dur <= e.ts) stack.pop()
    const parent = stack[stack.length - 1]
    if (parent) parent.child += Math.min(e.dur, parent.ts + parent.dur - e.ts)
    const node = { ...e, child: 0 }
    stack.push(node)
    e.node = node
  }
  for (const e of xs) {
    const s = Math.max(0, e.dur - e.node.child) / 1000
    self.set(e.name, (self.get(e.name) ?? 0) + s)
    if (e.name === 'FunctionCall') {
      const d = e.args?.data ?? {}
      const fn = `${d.functionName || '(anonymous)'} @${String(d.url ?? '').split('/').pop()}:${d.lineNumber ?? '?'}`
      const cur = fnSelf.get(fn) ?? { count: 0, totalMs: 0, selfMs: 0 }
      cur.count++
      cur.totalMs += e.dur / 1000
      cur.selfMs += s
      fnSelf.set(fn, cur)
    }
  }
  // Layout passes: how much of the tree each one touched, and (with BENCH_TRACE_STACK=1) which JS forced the synchronous ones.
  const layoutEvents = xs.filter((e) => e.name === 'Layout')
  const forcedBy = new Map()
  let objects = 0
  let dirty = 0
  let partial = 0
  for (const e of layoutEvents) {
    const b = e.args?.beginData ?? {}
    objects += b.totalObjects ?? 0
    dirty += b.dirtyObjects ?? 0
    if (b.partialLayout) partial++
    const top = b.stackTrace?.[0]
    if (top) {
      const k = `${top.functionName || '(anonymous)'} @${String(top.url ?? '').split('/').pop()}:${top.lineNumber}`
      const cur = forcedBy.get(k) ?? { count: 0, ms: 0 }
      cur.count++
      cur.ms += e.dur / 1000
      forcedBy.set(k, cur)
    }
  }
  const layoutDetail = {
    meanTotalObjects: layoutEvents.length ? Math.round(objects / layoutEvents.length) : 0,
    meanDirtyObjects: layoutEvents.length ? Math.round(dirty / layoutEvents.length) : 0,
    partialLayouts: partial,
    forcedBy: [...forcedBy.entries()].sort((a, b) => b[1].ms - a[1].ms).slice(0, 12).map(([fn, v]) => ({ fn, count: v.count, ms: round(v.ms) }))
  }
  const bucket = (pred) => [...self.entries()].filter(([n]) => pred(n)).reduce((s, [, v]) => s + v, 0)
  const count = (name) => xs.filter((e) => e.name === name).length
  const long = tasks.filter((t) => t.dur > 50_000)
  return {
    spanMs: round(span),
    busyMs: round(tasks.reduce((s, t) => s + t.dur, 0) / 1000),
    tasks: tasks.length,
    longTasks: long.length,
    longTaskMs: round(long.reduce((s, t) => s + t.dur, 0) / 1000),
    maxTaskMs: round(Math.max(0, ...tasks.map((t) => t.dur)) / 1000),
    scriptMs: round(bucket((n) => SCRIPT.has(n))),
    styleMs: round(bucket((n) => STYLE.has(n))),
    layoutMs: round(bucket((n) => LAYOUT.has(n))),
    paintMs: round(bucket((n) => PAINT.has(n))),
    gcMs: round(bucket(GC)),
    styleRecalcs: count('UpdateLayoutTree'),
    layouts: count('Layout'),
    paints: count('Paint'),
    mainFrames: count('BeginMainThreadFrame'),
    animationFrames: count('FireAnimationFrame'),
    timers: count('TimerFire'),
    layoutDetail,
    topFunctions: [...fnSelf.entries()].sort((a, b) => b[1].totalMs - a[1].totalMs).slice(0, 15).map(([fn, v]) => ({ fn, count: v.count, totalMs: round(v.totalMs), selfMs: round(v.selfMs) }))
  }
}

// ---------- CPU profile (profile mode only) ----------
async function profStart(cdp) {
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: 250 })
  await cdp.send('Profiler.start')
}
/** Self and inclusive time per function (name, file and line), top `n` of each. */
async function profStop(cdp, n = 25) {
  const { profile } = await cdp.send('Profiler.stop')
  const byId = new Map(profile.nodes.map((x) => [x.id, x]))
  const parent = new Map()
  for (const x of profile.nodes) for (const c of x.children ?? []) parent.set(c, x.id)
  const key = (x) => `${x.callFrame.functionName || '(anonymous)'} @${String(x.callFrame.url).split('/').pop()}:${x.callFrame.lineNumber + 1}`
  const self = new Map()
  const incl = new Map()
  let total = 0
  profile.samples.forEach((id, i) => {
    const dt = (profile.timeDeltas[i] ?? 0) / 1000
    total += dt
    const node = byId.get(id)
    if (!node) return
    const k = key(node)
    self.set(k, (self.get(k) ?? 0) + dt)
    const seen = new Set()
    for (let cur = id; cur != null; cur = parent.get(cur)) {
      const kk = key(byId.get(cur))
      if (seen.has(kk)) continue
      seen.add(kk)
      incl.set(kk, (incl.get(kk) ?? 0) + dt)
    }
  })
  const top = (m) => [...m.entries()].filter(([k]) => !/^\((idle|program|root|garbage collector)\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([fn, ms]) => ({ fn, ms: round(ms) }))
  return { totalMs: round(total), idleMs: round(self.get('(idle) @:0') ?? 0), gcMs: round(self.get('(garbage collector) @:0') ?? 0), self: top(self), inclusive: top(incl) }
}

// ---------- In-page measurement helpers ----------

// Candidate element finders for every version: [css, textRegex?]. The first visible match wins.
const VIEWS = {
  home: [['[data-testid=nav-home]'], ['#sidebar .ui-nav-item', '^(Home|Dashboard|Projects)$'], ['#sidebar [aria-label="Dashboard"]'], ['#sidebar [aria-label="All projects"]']],
  project: [[`#sidebar [data-testid=nav-project][data-name="${PROJECT}"]`], ['#sidebar .ui-nav-item', `^${PROJECT}`]],
  team: [['[data-testid=tab-team]'], ['[data-testid=tab-org]'], ['[role=tab]', '^(Team|Org chart)\\b']],
  live: [['[data-testid=tab-live]'], ['[role=tab]', '^Live\\b']],
  settings: [['[data-testid=tab-settings]'], ['[role=tablist] [role=tab]', '^Settings\\b']],
  appSettings: [['button[aria-label="App settings"]'], ['#sidebar [aria-label="Settings"]']],
  usage: [['[data-testid=nav-usage]'], ['#sidebar .ui-nav-item', '^Usage$']]
}

/** Click a view's control in the page and time it: the synchronous handler, then the first frame after the DOM went quiet. */
async function switchView(page, name) {
  return page.evaluate(
    async ([cands, quietMs, maxMs]) => {
      const visible = (el) => !!el && el.getClientRects().length > 0
      let el = null
      for (const [css, re] of cands) {
        const all = [...document.querySelectorAll(css)].filter(visible)
        el = re ? all.find((x) => new RegExp(re).test((x.textContent || x.getAttribute('aria-label') || '').trim())) : all[0]
        if (el) break
      }
      if (!el) return null
      const B = window.__bench
      const commits0 = B?.commits ?? 0
      const lt0 = B?.lt.length ?? 0
      let last = 0
      let muts = 0
      const frames = []
      let raf = true
      const loop = (ts) => {
        frames.push(performance.now())
        if (raf) requestAnimationFrame(loop)
      }
      const mo = new MutationObserver((l) => {
        last = performance.now()
        muts += l.length
      })
      mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
      const t0 = performance.now()
      last = t0
      el.click()
      const tSync = performance.now()
      requestAnimationFrame(loop)
      await new Promise((res) => {
        const tick = () => {
          const n = performance.now()
          if (n - last >= quietMs || n - t0 > maxMs) res()
          else setTimeout(tick, 10)
        }
        setTimeout(tick, 10)
      })
      raf = false
      mo.disconnect()
      const frameAfter = frames.find((f) => f >= last) ?? performance.now()
      return {
        syncMs: tSync - t0,
        settledMs: frameAfter - t0,
        lastMutationMs: last - t0,
        mutations: muts,
        commits: (B?.commits ?? 0) - commits0,
        longTasks: B ? B.lt.slice(lt0).length : null,
        longTaskMs: B ? B.lt.slice(lt0).reduce((s, x) => s + x[1], 0) : null,
        capped: last - t0 > maxMs
      }
    },
    [VIEWS[name], 150, 10_000]
  )
}

/** rAF frame intervals for `ms` (no work requested besides the rAF itself). */
async function frameIntervals(page, ms) {
  return page.evaluate(
    (ms) =>
      new Promise((res) => {
        const ts = []
        const end = performance.now() + ms
        const loop = (t) => {
          ts.push(t)
          if (t < end) requestAnimationFrame(loop)
          else res(ts.slice(1).map((x, i) => x - ts[i]))
        }
        requestAnimationFrame(loop)
      }),
    ms
  )
}

function frameStats(intervals, refresh) {
  if (!intervals?.length) return null
  const ref = refresh ?? median(intervals)
  return {
    frames: intervals.length,
    medianMs: round(median(intervals), 2),
    p95Ms: round(quantile(intervals, 0.95), 2),
    maxMs: round(Math.max(...intervals), 1),
    janky: intervals.filter((x) => x > ref * 1.5).length,
    droppedEst: round(intervals.reduce((s, x) => s + Math.max(0, Math.round(x / ref) - 1), 0), 0)
  }
}

async function cpuSample(app) {
  return app.evaluate(({ app: a }) =>
    a.getAppMetrics().map((m) => ({ type: m.type, pid: m.pid, cpu: m.cpu.percentCPUUsage, wakeups: m.cpu.idleWakeupsPerSecond, cum: m.cpu.cumulativeCPUUsage ?? null }))
  )
}

async function infiniteAnimations(page) {
  return page.evaluate(() => {
    const live = document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming?.().endTime === Infinity)
    const by = {}
    for (const a of live) {
      const t = a.effect?.target
      const k = `${a.animationName || a.constructor.name} on ${t ? t.tagName.toLowerCase() + (t.classList[0] ? '.' + t.classList[0] : '') : '?'}`
      by[k] = (by[k] ?? 0) + 1
    }
    return { count: live.length, by }
  })
}

async function blurLayers(page) {
  return page.evaluate(() => {
    let n = 0
    let area = 0
    for (const el of document.querySelectorAll('*')) {
      const cs = getComputedStyle(el)
      const bf = cs.backdropFilter || cs.webkitBackdropFilter
      if (bf && bf !== 'none') {
        const r = el.getBoundingClientRect()
        if (r.width > 0 && r.height > 0) {
          n++
          area += r.width * r.height
        }
      }
    }
    return { count: n, viewportShare: Math.round((area / (innerWidth * innerHeight)) * 100) / 100 }
  })
}

// ---------- One iteration ----------
async function iteration(idx, { profile }) {
  const dir = fs.mkdtempSync(path.join(TMP, 'orgai-bench-'))
  const dataDir = path.join(dir, 'data')
  const repo = path.join(dir, 'repo')
  fs.mkdirSync(dataDir)
  fs.mkdirSync(repo)
  makeRepo(repo)
  const scriptFile = path.join(dir, 'mock-script.json')
  fs.writeFileSync(scriptFile, JSON.stringify(mockScript(opt.steps, opt.delay)))
  const r = { iteration: idx, profile }
  let app
  try {
    // Seed launch: first-launch steps done, one mock project. Also warms the OS file cache for the timed launch.
    {
      const s = await launchApp(dataDir, scriptFile).catch(async (e) => {
        throw new Error(`seed launch: ${e.message}`)
      })
      await s.page.evaluate(() => localStorage.setItem('orgai.welcome.done', '1'))
      await s.page.evaluate(([name, p]) => window.orgai.projects.create({ name, path: p, brief: 'Benchmark fixture.', mock: true }), [PROJECT, repo])
      // --projects N: N - 1 more projects, each on its own small repository (the startup and Home cost per project).
      for (let i = 2; i <= opt.projects; i++) {
        const extra = path.join(dir, `repo-${i}`)
        fs.mkdirSync(extra)
        makeRepo(extra)
        await s.page.evaluate(([name, p]) => window.orgai.projects.create({ name, path: p, brief: 'Benchmark fixture.', mock: true }), [`Extra project ${i}`, extra])
      }
      await sleep(1500)
      await closeApp(s.app)
    }

    // Cold start: process start to shell interactive (sidebar plus the opening view), then the page's own timings.
    const c = await launchApp(dataDir, scriptFile)
    app = c.app
    const page = c.page
    const cdp = await page.context().newCDPSession(page)
    if (want('cold')) {
      const nav = await page.evaluate(() => {
        const n = performance.getEntriesByType('navigation')[0]
        const p = Object.fromEntries(performance.getEntriesByType('paint').map((e) => [e.name, e.startTime]))
        const js = performance.getEntriesByType('resource').filter((e) => /\.js$/.test(e.name))
        return {
          domInteractive: n?.domInteractive,
          dcl: n?.domContentLoadedEventEnd,
          load: n?.loadEventEnd,
          fcp: p['first-contentful-paint'] ?? null,
          scriptsFetched: js.length
        }
      })
      const m = await metrics(cdp)
      r.cold = {
        windowMs: round(c.tWindow),
        sidebarMs: round(c.tSidebar),
        shellMs: round(c.tShell),
        domInteractiveMs: round(nav.domInteractive),
        dclMs: round(nav.dcl),
        loadMs: round(nav.load),
        fcpMs: round(nav.fcp),
        scriptsFetched: nav.scriptsFetched,
        heapMB: round(m.JSHeapUsedSize / 1048576),
        nodes: m.Nodes
      }
      log(`cold: shell ${r.cold.shellMs} ms (window ${r.cold.windowMs}, fcp ${r.cold.fcpMs}, dcl ${r.cold.dclMs})`)
    }
    await setSize(app, page)

    // Instrumentation for every later load, then a traced reload: renderer startup without the main process's.
    await page.context().addInitScript({ content: INIT })
    if (profile) await page.context().addInitScript({ content: 'window.__bench && (window.__bench.renders = {})' })
    if (want('reload')) {
      await traceStart(cdp)
      await page.reload()
      await page.waitForFunction(() => window.__bench?.shellAt != null, null, { timeout: 60_000 })
      await sleep(800)
      const ev = await traceStop(cdp)
      const tr = analyseTrace(ev)
      const shellAt = await page.evaluate(() => window.__bench.shellAt)
      const paint = await page.evaluate(() => Object.fromEntries(performance.getEntriesByType('paint').map((e) => [e.name, e.startTime])))
      r.reload = { shellMs: round(shellAt), fcpMs: round(paint['first-contentful-paint']), commits: await page.evaluate(() => window.__bench.commits), trace: tr }
      log(`reload: shell ${r.reload.shellMs} ms, script ${tr?.scriptMs} ms, style ${tr?.styleMs} ms, layout ${tr?.layoutMs} ms, long tasks ${tr?.longTasks} (${tr?.longTaskMs} ms)`)
    } else {
      await page.reload()
      await page.waitForFunction(() => window.__bench?.shellAt != null, null, { timeout: 60_000 })
    }
    await sleep(1500)
    const refresh = median(await frameIntervals(page, 1000))
    r.refreshMs = round(refresh, 2)

    const viewRounds = async (tag) => {
      const out = {}
      for (let k = 0; k < opt.rounds; k++) {
        for (const v of ['home', 'project', 'team', 'live', 'settings', 'appSettings', 'usage']) {
          const prof = profile && k === 0
          if (prof) await profStart(cdp)
          const res = await switchView(page, v).catch((e) => ({ error: String(e.message).slice(0, 120) }))
          if (prof) (out.profiles ??= {})[v] = await profStop(cdp, 15)
          ;(out[v] ??= []).push(res)
          await sleep(400)
        }
      }
      if (profile) out.renders = await page.evaluate(() => {
        const r = window.__bench.renders
        window.__bench.renders = {}
        return r
      })
      return out
    }
    if (want('views')) {
      r.views = await viewRounds('before')
      log('views:', Object.entries(r.views).filter(([k]) => k !== 'renders').map(([k, v]) => `${k} ${v[0] ? round(median(v.map((x) => x?.settledMs))) : 'n/a'}`).join(', '))
    }

    // Stream: start a long mock run from the Live tab's composer, type into the composer while it streams.
    if (want('stream') || want('typing') || want('scroll')) {
      await switchView(page, 'project')
      await sleep(300)
      await switchView(page, 'live')
      await sleep(800)
      const ta = page.locator('.composer textarea, textarea[placeholder]').first()
      await ta.waitFor({ timeout: 15_000 })
      await ta.fill('Benchmark run: stream many events.')
      await page.evaluate(() => {
        const B = window.__bench
        B.lt = []
        B.commits = 0
        if (B.renders) B.renders = {}
      })
      const m0 = await metrics(cdp)
      if (profile) await profStart(cdp)
      else await traceStart(cdp)
      const tStart = performance.now()
      const sendBtn = page.locator('.composer .btn.primary, .composer button[type=submit]').first()
      if (await sendBtn.count()) await sendBtn.click()
      else await ta.press('Enter')
      // Wait for the run view's composer, then type into it while events stream.
      let typing = null
      if (want('typing')) {
        await sleep(2500)
        const live = page.locator('.composer textarea').first()
        if (await live.count()) {
          await live.click()
          await page.evaluate(() => {
            window.__bench.typing = true
            window.__bench.keys = []
            window.__bench.ev = []
          })
          await page.keyboard.type('the quick brown fox jumps over the lazy dog while the run streams events '.repeat(1), { delay: 45 })
          const t = await page.evaluate(() => {
            const B = window.__bench
            B.typing = false
            return { keys: B.keys.slice(), ev: B.ev.slice() }
          })
          await page.keyboard.press('Control+a')
          await page.keyboard.press('Delete')
          const byInteraction = new Map()
          for (const [, d, id] of t.ev) if (id) byInteraction.set(id, Math.max(byInteraction.get(id) ?? 0, d))
          typing = {
            keys: t.keys.length,
            nextFrameMedianMs: round(median(t.keys)),
            nextFrameP95Ms: round(quantile(t.keys, 0.95)),
            nextFrameMaxMs: round(Math.max(0, ...t.keys)),
            eventTimingOver16: byInteraction.size,
            eventTimingMaxMs: byInteraction.size ? Math.max(...byInteraction.values()) : 0
          }
        }
      }
      // Done when the end marker is on screen (main may be idle a little before the renderer catches up).
      const deadline = Date.now() + 180_000
      let seen = false
      while (Date.now() < deadline) {
        seen = await page.evaluate((mark) => document.body.textContent.includes(mark), END_MARK)
        if (seen) break
        await sleep(200)
      }
      const tEnd = performance.now() - tStart
      await sleep(1000)
      const cpuProfile = profile ? await profStop(cdp, 40) : null
      const tr = profile ? null : analyseTrace(await traceStop(cdp))
      const m1 = await metrics(cdp)
      const B = await page.evaluate(() => ({ commits: window.__bench.commits, lt: window.__bench.lt, renders: window.__bench.renders }))
      const entries = await page.evaluate(() => document.querySelectorAll('.transcript .entry, .transcript [data-entry], .transcript li').length)
      r.stream = {
        endMarkerSeen: seen,
        wallMs: round(tEnd),
        scriptedMinMs: (opt.steps + 4) * opt.delay,
        commits: B.commits,
        longTasks: B.lt.length,
        longTaskMs: round(B.lt.reduce((s, x) => s + x[1], 0)),
        transcriptEntries: entries,
        metricsDelta: {
          scriptMs: round((m1.ScriptDuration - m0.ScriptDuration) * 1000),
          layoutMs: round((m1.LayoutDuration - m0.LayoutDuration) * 1000),
          styleMs: round((m1.RecalcStyleDuration - m0.RecalcStyleDuration) * 1000),
          taskMs: round((m1.TaskDuration - m0.TaskDuration) * 1000),
          layouts: m1.LayoutCount - m0.LayoutCount,
          styleRecalcs: m1.RecalcStyleCount - m0.RecalcStyleCount
        },
        trace: tr
      }
      if (profile) {
        r.stream.renders = B.renders
        r.stream.cpu = cpuProfile
      }
      if (typing) r.typing = typing
      log(`stream: ${r.stream.wallMs} ms wall (min ${r.stream.scriptedMinMs}), commits ${B.commits}, long tasks ${B.lt.length} (${r.stream.longTaskMs} ms), busy ${tr?.busyMs} ms; typing p95 ${typing?.nextFrameP95Ms ?? 'n/a'} ms`)

      if (want('scroll')) {
        r.scroll = await page.evaluate(async () => {
          const cands = [...document.querySelectorAll('main *, .run-body *')].filter((el) => {
            const cs = getComputedStyle(el)
            return /(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 200
          })
          const withT = cands.filter((el) => el.querySelector('.transcript') || el.closest('.transcript'))
          const sc = (withT.length ? withT : cands).sort((a, b) => b.scrollHeight - a.scrollHeight)[0]
          if (!sc) return null
          const lt0 = window.__bench.lt.length
          sc.scrollTop = sc.scrollHeight
          await new Promise((r) => setTimeout(r, 300))
          const ts = []
          const start = sc.scrollTop
          await new Promise((res) => {
            const loop = (t) => {
              ts.push(t)
              if (sc.scrollTop <= 0 || ts.length > 1200) return res()
              sc.scrollTop -= 120
              requestAnimationFrame(loop)
            }
            requestAnimationFrame(loop)
          })
          const iv = ts.slice(1).map((x, i) => x - ts[i])
          return { scrollPx: start, cls: String(sc.className).slice(0, 60), intervals: iv, longTasks: window.__bench.lt.length - lt0 }
        })
        if (r.scroll) {
          const iv = r.scroll.intervals
          delete r.scroll.intervals
          Object.assign(r.scroll, frameStats(iv, refresh))
          log(`scroll: ${r.scroll.scrollPx}px, ${r.scroll.frames} frames, p95 ${r.scroll.p95Ms} ms, janky ${r.scroll.janky}`)
        }
      }
    }

    if (want('views') && r.stream) {
      r.viewsAfterRun = await viewRounds('after')
      log('views after run:', Object.entries(r.viewsAfterRun).filter(([k]) => k !== 'renders').map(([k, v]) => `${k} ${v[0] ? round(median(v.map((x) => x?.settledMs))) : 'n/a'}`).join(', '))
    }

    // Heap and DOM after the steps above, on the Live run view.
    await switchView(page, 'project')
    await sleep(300)
    await switchView(page, 'live')
    await sleep(1500)
    if (want('heap')) {
      await cdp.send('HeapProfiler.enable').catch(() => {})
      await cdp.send('HeapProfiler.collectGarbage').catch(() => {})
      await sleep(500)
      const m = await metrics(cdp)
      r.heap = { heapMB: round(m.JSHeapUsedSize / 1048576), nodes: m.Nodes, listeners: m.JSEventListeners, domElements: await page.evaluate(() => document.querySelectorAll('*').length), blur: await blurLayers(page) }
      log(`heap: ${r.heap.heapMB} MB, ${r.heap.nodes} nodes, ${r.heap.domElements} elements, blur layers ${r.heap.blur.count}`)
    }

    // Idle: the window sits still on the Live run view (the run idle), then on Home. CPU per process over the window, then a
    // short traced sample to attribute what still runs.
    if (want('idle')) {
      r.idle = {}
      for (const where of ['live', 'home']) {
        if (where === 'home') await switchView(page, 'home')
        await page.mouse.move(2, H - 2)
        await sleep(3000)
        await cpuSample(app)
        if (profile) await page.evaluate(() => (window.__bench.renders = {}))
        const m0 = await metrics(cdp)
        await sleep(opt.idle * 1000)
        const cpu = await cpuSample(app)
        const m1 = await metrics(cdp)
        const idleRenders = profile ? await page.evaluate(() => window.__bench.renders) : undefined
        await traceStart(cdp)
        await sleep(5000)
        const tr = analyseTrace(await traceStop(cdp))
        const sum = (type) => round(cpu.filter((x) => x.type === type).reduce((s, x) => s + x.cpu, 0), 2)
        r.idle[where] = {
          rendererCpuPct: sum('Tab'),
          gpuCpuPct: sum('GPU'),
          mainCpuPct: sum('Browser'),
          rendererWakeups: cpu.filter((x) => x.type === 'Tab').reduce((s, x) => s + x.wakeups, 0),
          taskMsPerSec: round(((m1.TaskDuration - m0.TaskDuration) * 1000) / opt.idle, 2),
          scriptMsPerSec: round(((m1.ScriptDuration - m0.ScriptDuration) * 1000) / opt.idle, 2),
          styleRecalcsPerSec: round((m1.RecalcStyleCount - m0.RecalcStyleCount) / opt.idle, 2),
          layoutsPerSec: round((m1.LayoutCount - m0.LayoutCount) / opt.idle, 2),
          infiniteAnimations: await infiniteAnimations(page),
          trace5s: tr,
          ...(idleRenders ? { renders: idleRenders } : {})
        }
        log(`idle ${where}: renderer ${r.idle[where].rendererCpuPct}% gpu ${r.idle[where].gpuCpuPct}% main ${r.idle[where].mainCpuPct}%, ${r.idle[where].styleRecalcsPerSec} recalcs/s, ${r.idle[where].infiniteAnimations.count} infinite animations`)
      }
    }
  } finally {
    if (app) await closeApp(app)
    if (!opt.keep) {
      await sleep(500)
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
      } catch {
        /* the OS temp cleaner gets it */
      }
    }
  }
  return r
}

// ---------- Summary ----------
function summarize(runs) {
  const rows = {}
  const add = (k, v) => {
    if (typeof v === 'number' && Number.isFinite(v)) (rows[k] ??= []).push(v)
  }
  for (const r of runs) {
    for (const [k, v] of Object.entries(r.cold ?? {})) add(`cold.${k}`, v)
    if (r.reload) {
      add('reload.shellMs', r.reload.shellMs)
      add('reload.fcpMs', r.reload.fcpMs)
      add('reload.commits', r.reload.commits)
      for (const k of ['busyMs', 'scriptMs', 'styleMs', 'layoutMs', 'paintMs', 'gcMs', 'longTasks', 'longTaskMs', 'maxTaskMs']) add(`reload.trace.${k}`, r.reload.trace?.[k])
    }
    for (const tag of ['views', 'viewsAfterRun']) {
      for (const [v, xs] of Object.entries(r[tag] ?? {})) {
        if (v === 'renders') continue
        for (const x of xs) {
          add(`${tag}.${v}.settledMs`, x?.settledMs)
          add(`${tag}.${v}.syncMs`, x?.syncMs)
          add(`${tag}.${v}.commits`, x?.commits)
          add(`${tag}.${v}.longTaskMs`, x?.longTaskMs)
        }
      }
    }
    if (r.stream) {
      for (const k of ['wallMs', 'commits', 'longTasks', 'longTaskMs', 'transcriptEntries']) add(`stream.${k}`, r.stream[k])
      for (const [k, v] of Object.entries(r.stream.metricsDelta)) add(`stream.metrics.${k}`, v)
      for (const k of ['busyMs', 'scriptMs', 'styleMs', 'layoutMs', 'paintMs', 'gcMs', 'maxTaskMs', 'styleRecalcs', 'layouts']) add(`stream.trace.${k}`, r.stream.trace?.[k])
    }
    for (const [k, v] of Object.entries(r.typing ?? {})) add(`typing.${k}`, v)
    for (const [k, v] of Object.entries(r.scroll ?? {})) add(`scroll.${k}`, v)
    if (r.heap) {
      add('heap.heapMB', r.heap.heapMB)
      add('heap.nodes', r.heap.nodes)
      add('heap.domElements', r.heap.domElements)
      add('heap.listeners', r.heap.listeners)
      add('heap.blurLayers', r.heap.blur?.count)
      add('heap.blurViewportShare', r.heap.blur?.viewportShare)
    }
    for (const [w, x] of Object.entries(r.idle ?? {})) {
      for (const k of ['rendererCpuPct', 'gpuCpuPct', 'mainCpuPct', 'rendererWakeups', 'taskMsPerSec', 'scriptMsPerSec', 'styleRecalcsPerSec', 'layoutsPerSec']) add(`idle.${w}.${k}`, x[k])
      add(`idle.${w}.infiniteAnimations`, x.infiniteAnimations?.count)
      add(`idle.${w}.trace5s.mainFrames`, x.trace5s?.mainFrames)
      add(`idle.${w}.trace5s.busyMs`, x.trace5s?.busyMs)
    }
  }
  return Object.fromEntries(Object.entries(rows).map(([k, xs]) => [k, { n: xs.length, median: round(median(xs), 2), p95: round(quantile(xs, 0.95), 2), min: round(Math.min(...xs), 2), max: round(Math.max(...xs), 2) }]))
}

// ---------- Main ----------
const started = new Date()
log(`bench-renderer: ${label} (${opt.appDir}), Electron ${electronVersion}, ${opt.runs} run(s)${opt.profile ? ' + 1 profile run' : ''}`)
const bundle = bundleSizes(opt.appDir)
log(`bundle: entry JS ${(bundle.entryJsBytes / 1e6).toFixed(2)} MB, entry CSS ${(bundle.entryCssBytes / 1e6).toFixed(2)} MB, all JS ${(bundle.allJsBytes / 1e6).toFixed(2)} MB in ${bundle.jsChunks} chunks`)
const runs = []
for (let i = 0; i < opt.runs; i++) {
  log(`--- run ${i + 1}/${opt.runs}`)
  try {
    runs.push(await iteration(i + 1, { profile: false }))
  } catch (e) {
    log(`run ${i + 1} failed: ${String(e.stack ?? e).slice(0, 600)}`)
    runs.push({ iteration: i + 1, error: String(e.message ?? e) })
  }
}
let profileRun = null
if (opt.profile) {
  log('--- profile run (instrumented; timings excluded from the summary)')
  try {
    profileRun = await iteration(0, { profile: true })
  } catch (e) {
    log(`profile run failed: ${String(e.stack ?? e).slice(0, 600)}`)
  }
}
const summary = summarize(runs.filter((r) => !r.error))
const result = {
  label,
  appDir: opt.appDir,
  version: appPkg.version,
  sha: appSha,
  electron: electronVersion,
  machine: { platform: process.platform, release: os.release(), cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, memGB: round(os.totalmem() / 2 ** 30) },
  options: { runs: opt.runs, idle: opt.idle, steps: opt.steps, delay: opt.delay, rounds: opt.rounds, window: `${W}x${H}` },
  started: started.toISOString(),
  bundle,
  summary,
  runs,
  profile: profileRun
}
const outFile = opt.out ? path.resolve(opt.out) : path.join(REPO, 'bench-results', 'renderer', `${label.replace(/[^\w.-]+/g, '_')}-${started.toISOString().replace(/[:.]/g, '-')}.json`)
fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, JSON.stringify(result, null, 2))
console.log(`\n${label}: median / p95 over ${runs.filter((r) => !r.error).length} run(s)`)
for (const [k, v] of Object.entries(summary)) console.log(`  ${k.padEnd(44)} ${String(v.median).padStart(10)} ${String(v.p95).padStart(10)}  (n=${v.n})`)
console.log(`\nwritten ${outFile}`)
