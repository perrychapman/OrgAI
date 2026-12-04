// Main-process probe for scripts/bench-main.mjs. Loaded with NODE_OPTIONS=--require into the Electron main process of the
// app under test (any version: it touches no app code, only Node and Electron APIs), so the same numbers are taken the same
// way on the dev build and on a release checkout. It records startup milestones (relative to the process start,
// performance.timeOrigin), wraps ipcMain.handle to time every handler, wraps webContents.send to count pushes to windows,
// counts fs calls and timer callbacks per phase, keeps an event-loop delay histogram and can take CPU profiles through an
// in-process inspector session. The bench reads and drives it through Playwright's app.evaluate on globalThis.__orgaiBench.
// It does nothing outside an Electron main process (an agent child that inherits NODE_OPTIONS is left alone).
'use strict'
if (process.env.ORGAI_BENCH_DEBUG) require('node:fs').appendFileSync(process.env.ORGAI_BENCH_DEBUG, JSON.stringify({ type: process.type, electron: process.versions.electron, pid: process.pid }) + '\n')
if (process.type === 'browser' && process.versions.electron && !globalThis.__orgaiBench) install()

function install() {
  const { performance, monitorEventLoopDelay } = require('node:perf_hooks')
  const fs = require('node:fs')
  const path = require('node:path')
  const inspector = require('node:inspector')
  const mod = require('node:module')

  const now = () => performance.now()
  const marks = { probeLoaded: now() }
  const phase = { name: 'startup', started: now() }
  /** Per phase: fs calls by name, fs writes by path class, timer fires by site, ipc handler times, sends. */
  const phases = {}
  const cur = () => (phases[phase.name] ??= { fs: {}, fsWrites: {}, fsWriteBytes: 0, timers: {}, timerFires: 0, ipc: {}, sends: {}, sendCount: 0, sendBytes: 0, cpuStart: process.cpuUsage(), t0: now() })
  cur()

  // ---------- fs ----------
  const WRITE_FNS = new Set(['writeFileSync', 'appendFileSync', 'renameSync', 'openSync', 'writeSync', 'fsyncSync', 'copyFileSync', 'mkdirSync', 'rmSync', 'unlinkSync', 'writeFile', 'appendFile', 'rename', 'open', 'write', 'fsync', 'mkdir', 'rm', 'unlink', 'copyFile'])
  const classify = (p) => {
    if (typeof p !== 'string') return 'fd'
    const s = p.replace(/\\/g, '/')
    const m = /\/(runs|projects|logs|run|staffing|knowledge|evolution|skills|todos|schedules|outputs|codex|images)(\/|$)/.exec(s)
    const base = path.basename(s).replace(/\.tmp.*$|\.[0-9a-f-]{6,}.*$/i, '')
    return (m ? m[1] + '/' : '') + (/^[0-9a-f-]{8,}|^run-|^r-/.test(base) ? '<id>' + path.extname(base) : base)
  }
  const wrapFs = (obj, name, isPromise) => {
    const orig = obj[name]
    if (typeof orig !== 'function') return
    const wrapped = function (...args) {
      const c = cur()
      const key = (isPromise ? 'promises.' : '') + name
      c.fs[key] = (c.fs[key] ?? 0) + 1
      // Module loading shows as reads under node_modules: count them by package (which dependency loads at startup).
      if ((name === 'readFileSync' || name === 'realpathSync') && typeof args[0] === 'string') {
        const m = /node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/.exec(args[0])
        const pkg = m ? m[1].replace(/\\/g, '/') : /[\\/]out[\\/]/.test(args[0]) ? '(app out/)' : '(other)'
        c.pkgs ??= {}
        c.pkgs[pkg] = (c.pkgs[pkg] ?? 0) + 1
      }
      if (WRITE_FNS.has(name) && name !== 'open' && name !== 'openSync') {
        const k = classify(args[0])
        c.fsWrites[k] = (c.fsWrites[k] ?? 0) + 1
        if ((name === 'writeFileSync' || name === 'writeFile' || name === 'appendFileSync') && args[1] != null) c.fsWriteBytes += typeof args[1] === 'string' ? args[1].length : args[1].byteLength ?? 0
      } else if ((name === 'openSync' || name === 'open') && typeof args[1] === 'string' && /[wa+]/.test(args[1])) {
        const k = 'open(' + args[1] + ') ' + classify(args[0])
        c.fsWrites[k] = (c.fsWrites[k] ?? 0) + 1
      }
      return orig.apply(this, args)
    }
    Object.defineProperty(wrapped, 'name', { value: name })
    for (const k of Object.keys(orig)) wrapped[k] = orig[k]
    obj[name] = wrapped
  }
  for (const name of Object.keys(fs)) {
    if (/Sync$/.test(name)) wrapFs(fs, name, false)
  }
  for (const name of ['writeFile', 'appendFile', 'rename', 'open', 'readFile', 'stat', 'lstat', 'readdir', 'mkdir', 'rm', 'unlink', 'copyFile', 'realpath', 'access']) wrapFs(fs.promises, name, true)
  for (const name of ['writeFile', 'appendFile', 'rename', 'readFile', 'stat', 'lstat', 'readdir', 'mkdir', 'rm', 'unlink', 'watch', 'watchFile']) wrapFs(fs, name, false)
  try {
    mod.syncBuiltinESMExports()
  } catch {
    /* older Node */
  }

  // ---------- timers ----------
  const siteOf = () => {
    const stack = new Error().stack?.split('\n') ?? []
    for (let i = 3; i < stack.length; i++) {
      const line = stack[i]
      if (/probe\.cjs|node:internal|^\s*at (new )?Promise|timers/.test(line)) continue
      return line.trim().replace(/^at /, '').replace(/\(?(file:\/\/\/)?[A-Za-z]:[^()]*[\\/](out|node_modules)[\\/]/, '$2/').slice(0, 160)
    }
    return '?'
  }
  const wrapTimer = (name) => {
    const orig = globalThis[name]
    globalThis[name] = function (cb, ms, ...rest) {
      if (typeof cb !== 'function') return orig.call(this, cb, ms, ...rest)
      const site = phase.name === 'idle' || phase.trackSites ? `${name}(${ms ?? 0}) ${siteOf()}` : name
      const fn = function (...a) {
        const c = cur()
        c.timerFires++
        c.timers[site] = (c.timers[site] ?? 0) + 1
        return cb.apply(this, a)
      }
      return orig.call(this, fn, ms, ...rest)
    }
    Object.assign(globalThis[name], orig)
  }
  wrapTimer('setTimeout')
  wrapTimer('setInterval')
  try {
    const timers = require('node:timers')
    timers.setTimeout = globalThis.setTimeout
    timers.setInterval = globalThis.setInterval
    mod.syncBuiltinESMExports()
  } catch {
    /* ignore */
  }

  // ---------- event loop ----------
  let eld = monitorEventLoopDelay({ resolution: 10 })
  eld.enable()

  // ---------- CPU profiles ----------
  const session = new inspector.Session()
  session.connect()
  const post = (method, params) => new Promise((resolve, reject) => session.post(method, params ?? {}, (err, res) => (err ? reject(err) : resolve(res))))
  let profiling = false
  if (process.env.ORGAI_BENCH_PROFILE_STARTUP === '1') {
    session.post('Profiler.enable')
    session.post('Profiler.setSamplingInterval', { interval: 200 })
    session.post('Profiler.start')
    profiling = true
  }

  // ---------- Electron ----------
  const electron = require('electron')
  const { app, ipcMain } = electron
  app.on('ready', () => (marks.appReady = now()))
  app.on('browser-window-created', (_e, win) => {
    marks.windowCreated ??= now()
    const wc = win.webContents
    wc.once('did-finish-load', () => (marks.firstLoad ??= now()))
    const origSend = wc.send.bind(wc)
    wc.send = (channel, ...args) => {
      const c = cur()
      c.sendCount++
      c.sends[channel] = (c.sends[channel] ?? 0) + 1
      if (state.measureBytes) {
        try {
          c.sendBytes += JSON.stringify(args).length
        } catch {
          /* not JSON-able */
        }
      }
      return origSend(channel, ...args)
    }
  })
  const state = { measureBytes: true }
  const origHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, handler) =>
    origHandle(channel, async (...args) => {
      const t0 = now()
      try {
        return await handler(...args)
      } finally {
        const t1 = now()
        marks.firstIpcAnswered ??= t1
        marks.firstIpcChannel ??= channel
        const c = cur()
        const s = (c.ipc[channel] ??= { n: 0, totalMs: 0, maxMs: 0, ms: [] })
        s.n++
        s.totalMs += t1 - t0
        s.maxMs = Math.max(s.maxMs, t1 - t0)
        if (s.ms.length < 200) s.ms.push(+(t1 - t0).toFixed(3))
      }
    })

  const snapshotPhase = (name) => {
    const c = phases[name]
    if (!c) return null
    const cpu = process.cpuUsage(c.cpuStart)
    return { ...c, cpuUserMs: cpu.user / 1000, cpuSystemMs: cpu.system / 1000, wallMs: (c.t1 ?? now()) - c.t0, cpuStart: undefined }
  }

  globalThis.__orgaiBench = {
    marks,
    state,
    phase: (name, opts = {}) => {
      const prev = phases[phase.name]
      if (prev && prev.t1 === undefined) {
        prev.t1 = now()
        const cpu = process.cpuUsage(prev.cpuStart)
        prev.cpuEnd = cpu
      }
      phase.name = name
      phase.trackSites = !!opts.trackSites
      delete phases[name]
      cur()
      eld.disable()
      eld = monitorEventLoopDelay({ resolution: 10 })
      eld.enable()
      return true
    },
    read: (name) => {
      const c = phases[name ?? phase.name]
      if (!c) return null
      const end = c.t1 ?? now()
      const cpu = c.cpuEnd ?? process.cpuUsage(c.cpuStart)
      const out = { pkgs: c.pkgs ?? {}, fs: c.fs, fsWrites: c.fsWrites, fsWriteBytes: c.fsWriteBytes, timers: c.timers, timerFires: c.timerFires, ipc: c.ipc, sends: c.sends, sendCount: c.sendCount, sendBytes: c.sendBytes, wallMs: end - c.t0, cpuUserMs: cpu.user / 1000, cpuSystemMs: cpu.system / 1000 }
      if ((name ?? phase.name) === phase.name) out.eventLoop = { minMs: eld.min / 1e6, meanMs: eld.mean / 1e6, p50Ms: eld.percentile(50) / 1e6, p99Ms: eld.percentile(99) / 1e6, maxMs: eld.max / 1e6 }
      return out
    },
    memory: () => {
      const m = process.memoryUsage()
      return { rssMB: m.rss / 1048576, heapUsedMB: m.heapUsed / 1048576, heapTotalMB: m.heapTotal / 1048576, externalMB: m.external / 1048576 }
    },
    gc: () => {
      try {
        session.post('HeapProfiler.collectGarbage')
        return true
      } catch {
        return false
      }
    },
    startProfile: async () => {
      if (profiling) return false
      await post('Profiler.enable')
      await post('Profiler.setSamplingInterval', { interval: 200 })
      await post('Profiler.start')
      profiling = true
      return true
    },
    stopProfile: async (file) => {
      if (!profiling) return null
      const { profile } = await post('Profiler.stop')
      profiling = false
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify(profile))
      return file
    }
  }
  // An ESM main loaded after this probe sees the wrapped fs functions (syncBuiltinESMExports above).
  void phases
  void snapshotPhase
}
