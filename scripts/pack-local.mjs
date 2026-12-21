#!/usr/bin/env node
// Local unpacked build that keeps exactly two builds: the current one and the previous one.
//
//   npm run pack                              rotate, build, pack, record
//   npm run pack -- --setup                   Windows Setup and portable, rotate after success
//   npm run pack -- --setup --keep-existing   keep older builds, e.g. while one is in use
//   node scripts/pack-local.mjs --dry-run     print what it would do, change nothing
//
// --setup writes to the primary checkout's release/<revision>/, including BUILD.txt.
// Unpacked layout (all under <repo>/release/, gitignored):
//   release/<unpacked>/                       current build (win-unpacked on Windows)
//   release/BUILD.txt                         version, commit and time of the current build
//   release/previous/<unpacked>/ + BUILD.txt  the build before it
//
// Steps: electron-vite build (main, preload, renderer), then electron-builder --dir --publish never. The app ships no
// orgai CLI (cli-standalone-default.md 5.2: electron-builder.yml excludes out/cli), so no CLI bundle is built and no
// install.json is written. On macOS the children get CSC_IDENTITY_AUTO_DISCOVERY=false unless the caller set it, so a local pack never signs, never
// contacts a timestamp server and never notarizes. Check the result with `npm run pack:verify`.
//
// Never touches anything outside release/ (and out/, which the builds write). Spawns only node (the local
// electron-vite, vite and electron-builder CLI entries, so no .cmd shim and no shell on Windows) and git, with
// execFileSync. Token-free.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { unpackedLayout } from './lib/packLayout.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export { unpackedLayout }

/** The build steps in order: [package, bin name, args]. Pure. */
export function buildSteps() {
  return [
    ['electron-vite', 'electron-vite', ['build']],
    ['electron-builder', 'electron-builder', ['--dir', '--publish', 'never']]
  ]
}

/**
 * The children's environment and a sentence saying what was chosen. On darwin CSC_IDENTITY_AUTO_DISCOVERY is set to
 * false unless the caller set it (any value the caller set is kept). Pure.
 */
export function childEnv(platform, env) {
  const out = { ...env }
  if (platform !== 'darwin') return { env: out, note: undefined }
  if (env.CSC_IDENTITY_AUTO_DISCOVERY !== undefined) {
    return { env: out, note: `CSC_IDENTITY_AUTO_DISCOVERY=${env.CSC_IDENTITY_AUTO_DISCOVERY} (set by the caller, kept)` }
  }
  out.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
  return { env: out, note: 'CSC_IDENTITY_AUTO_DISCOVERY=false (no signing, no timestamp server, no notarization)' }
}

/** BUILD.txt contents. Pure; `builtAt` is a Date or an ISO string. */
export function formatBuildInfo({ version, commit, builtAt, note }) {
  const when = builtAt instanceof Date ? builtAt.toISOString() : String(builtAt)
  const lines = [`version: ${version || 'unknown'}`, `commit: ${commit || 'unknown'}`, `built: ${when}`]
  if (note) lines.push(`note: ${note}`)
  return lines.join('\n') + '\n'
}

/** Throws unless `p` is strictly inside `parent` (lexically). */
export function assertInside(parent, p) {
  const rel = path.relative(path.resolve(parent), path.resolve(p))
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Refusing to touch ${p}: it is not inside ${parent}`)
  }
}

/** Every path the script reads or writes. Pure. */
export function plan(root, platform = process.platform, arch = process.arch) {
  const release = path.join(root, 'release')
  const { dir, marker } = unpackedLayout(platform, arch)
  const current = path.join(release, dir)
  const previous = path.join(release, 'previous')
  return {
    release,
    current,
    marker: path.join(current, marker),
    buildTxt: path.join(release, 'BUILD.txt'),
    previous,
    previousDir: path.join(previous, dir),
    previousTxt: path.join(previous, 'BUILD.txt')
  }
}

function readVersion(root) {
  return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
}

function gitShortSha(root) {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return 'unknown'
  }
}

/** Absolute path of a local package's CLI entry, run with this node. */
function localBin(root, pkg, name) {
  const dir = path.join(root, 'node_modules', pkg)
  let meta
  try {
    meta = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  } catch {
    throw new Error(`${pkg} is not installed in node_modules; run npm install first`)
  }
  const rel = typeof meta.bin === 'string' ? meta.bin : meta.bin?.[name]
  if (!rel) throw new Error(`${pkg} has no "${name}" bin`)
  return path.join(dir, rel)
}

/** True for a real folder, false when missing; throws on a link or junction so we never delete through one. */
function isRealDir(p) {
  let st
  try {
    st = fs.lstatSync(p)
  } catch (e) {
    if (e.code === 'ENOENT') return false
    throw e
  }
  if (st.isSymbolicLink()) throw new Error(`${p} is a link; remove it by hand`)
  if (!st.isDirectory()) throw new Error(`${p} exists and is not a folder; remove it by hand`)
  return true
}

function indent(s) {
  return s
    .trimEnd()
    .split('\n')
    .map((l) => `    ${l}`)
    .join('\n')
}

function rotate(p, { dryRun, log, root }) {
  for (const t of [p.current, p.previous, p.previousDir, p.previousTxt, p.buildTxt]) assertInside(p.release, t)
  const rel = (x) => path.relative(root, x)
  if (!fs.existsSync(p.marker)) {
    log(`No current build at ${rel(p.marker)}; nothing to keep as previous.`)
    return
  }
  isRealDir(p.current)
  // The previous build's record: its own BUILD.txt when there is one, else what is known now.
  const info = fs.existsSync(p.buildTxt)
    ? fs.readFileSync(p.buildTxt, 'utf8')
    : formatBuildInfo({
        version: readVersion(root),
        commit: gitShortSha(root),
        builtAt: fs.statSync(p.marker).mtime,
        note: 'recorded when moved (no BUILD.txt): version and commit are the checkout at that time, built is the exe date'
      })
  const hadPrevious = isRealDir(p.previous)
  if (dryRun) {
    if (hadPrevious) log(`Would delete ${rel(p.previous)}`)
    log(`Would move ${rel(p.current)} -> ${rel(p.previousDir)}`)
    log(`Would write ${rel(p.previousTxt)}:\n${indent(info)}`)
    return
  }
  if (hadPrevious) fs.rmSync(p.previous, { recursive: true, force: true })
  fs.mkdirSync(p.previous, { recursive: true })
  try {
    fs.renameSync(p.current, p.previousDir)
  } catch (e) {
    throw new Error(
      `Could not move ${rel(p.current)} to ${rel(p.previousDir)} (${e.code || e.message}). ` +
        'Close OrgAI if it runs from that folder (and any window open in it), then try again. Nothing was built.'
    )
  }
  fs.writeFileSync(p.previousTxt, info)
  if (fs.existsSync(p.buildTxt)) fs.rmSync(p.buildTxt)
  log(`Kept the previous build in ${rel(p.previous)}`)
}

// Windows builds requested by the user share the main checkout's release folder.
// A linked worktree can build a clean revision without touching the user's edits.
function setupRelease(root) {
  const worktrees = setupGit(root, ['worktree', 'list', '--porcelain', '-z']).split('\0')
    .filter(line => line.startsWith('worktree ')).map(line => path.resolve(line.slice(9)))
  if (!worktrees.includes(path.resolve(root)) || !isRealDir(path.join(worktrees[0], '.git'))) {
    throw new Error('Expected a registered OrgAI worktree')
  }
  directoryId(root)
  directoryId(worktrees[0])
  return path.join(worktrees[0], 'release')
}

function setupGit(root, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)))
  return execFileSync('git', args, { cwd: root, env, windowsHide: true, encoding: 'utf8' })
}

// Check both the path and the directory itself after child processes have run.
function directoryId(dir) {
  const st = fs.lstatSync(dir, { bigint: true })
  if (!st.isDirectory() || path.relative(path.resolve(dir), fs.realpathSync.native(dir)) !== '') {
    throw new Error(`Refusing redirected folder: ${dir}`)
  }
  return `${st.dev}:${st.ino}`
}

function checkIdentity(dir, id) {
  if (directoryId(dir) !== id) throw new Error(`Directory changed during build: ${dir}`)
}

function regularFile(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  return stat?.isFile() && stat.size > 0
}

function checkPackage(dir, version) {
  if (!isRealDir(path.join(dir, 'win-unpacked')) ||
      !isRealDir(path.join(dir, 'win-unpacked', 'resources')) ||
      !regularFile(path.join(dir, 'win-unpacked', 'OrgAI.exe')) ||
      !regularFile(path.join(dir, 'win-unpacked', 'resources', 'app.asar')) ||
      !regularFile(path.join(dir, `OrgAI-Setup-${version}.exe`))) {
    throw new Error(`Incomplete Windows package in ${dir}`)
  }
}

// Only rotate builds we recorded. Never select unrelated folders by date or by name alone.
function recordedBuilds(release, log) {
  const builds = []
  for (const entry of fs.readdirSync(release, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[0-9a-f]{7,40}(-\d+)?$/.test(entry.name)) continue
    const dir = path.join(release, entry.name)
    const record = path.join(dir, 'BUILD.txt')
    if (!regularFile(record)) continue
    const info = fs.readFileSync(record, 'utf8')
    const match = /^version: ([\w.+-]+)\r?\ncommit: ([0-9a-f]{7,40})\r?\nbuilt: ([\dT:Z.-]+)\r?\nnote: OrgAI local Windows Setup\r?\n?$/.exec(info)
    if (!match || match[2] !== entry.name.split('-')[0] || !Number.isFinite(Date.parse(match[3]))) continue
    try {
      // Setup-only builds made before portable packaging also count toward retention.
      checkPackage(dir, match[1])
      builds.push({ dir, time: Date.parse(match[3]), id: directoryId(dir), info, version: match[1] })
    } catch (error) {
      log(`Keeping incomplete build untouched: ${error.message}`)
    }
  }
  return builds.sort((a, b) => b.time - a.time || b.dir.localeCompare(a.dir))
}

function packSetup(root, release, commit, exec, log, dryRun, keepExisting) {
  if (!/^[0-9a-f]{7,40}$/.test(commit)) throw new Error('Cannot identify the build revision')
  const version = readVersion(root)
  if (!/^[\w.+-]+$/.test(version)) throw new Error('Invalid package version')
  const exists = isRealDir(release)
  if (dryRun) {
    const retention = keepExisting ? 'keep all existing builds' : 'retain the newest two recorded builds'
    log(`Would build Windows Setup and portable with --publish never in ${release}, then ${retention}.`)
    return
  }
  directoryId(path.dirname(release))
  if (!exists) fs.mkdirSync(release)
  const releaseId = directoryId(release)
  const checkRelease = () => checkIdentity(release, releaseId)
  const lock = path.join(release, '.setup-lock')
  fs.mkdirSync(lock)
  const lockId = directoryId(lock)
  let stage, stageId
  try {
    const builds = recordedBuilds(release, log)
    checkRelease()
    stage = fs.mkdtempSync(path.join(release, '.setup-'))
    stageId = directoryId(stage)
    const run = (pkg, args) => exec(process.execPath, [localBin(root, pkg, pkg), ...args], {
      cwd: root, stdio: 'inherit', windowsHide: true
    })
    run('electron-vite', ['build'])
    checkRelease()
    checkIdentity(stage, stageId)
    run('electron-builder', ['--win', 'nsis', 'portable', '--publish', 'never', `--config.directories.output=${stage}`])
    checkRelease()
    checkIdentity(stage, stageId)
    checkPackage(stage, version)
    if (!regularFile(path.join(stage, `OrgAI-Portable-${version}.exe`))) throw new Error('Missing portable executable')
    const builtAt = new Date(Math.max(Date.now(), (builds[0]?.time ?? 0) + 1))
    const info = formatBuildInfo({ version, commit, builtAt, note: 'OrgAI local Windows Setup' })
    fs.writeFileSync(path.join(stage, 'BUILD.txt'), info, { flag: 'wx' })
    let target = path.join(release, commit)
    for (let n = 2; fs.existsSync(target); n++) target = path.join(release, `${commit}-${n}`)
    checkRelease()
    checkIdentity(stage, stageId)
    fs.renameSync(stage, target)
    stage = undefined
    log(`Built ${path.join(target, `OrgAI-Setup-${version}.exe`)}`)
    const verifyBuild = ({ dir, id, version: previousVersion, info: previousInfo }) => {
      assertInside(release, dir)
      checkRelease()
      checkIdentity(dir, id)
      const record = path.join(dir, 'BUILD.txt')
      if (!regularFile(record) || fs.readFileSync(record, 'utf8') !== previousInfo) {
        throw new Error(`Build record changed: ${record}`)
      }
      checkPackage(dir, previousVersion)
    }
    const current = { dir: target, id: stageId, info, version }
    verifyBuild(current)
    if (keepExisting) return
    if (builds.length) verifyBuild(builds[0])
    for (const candidate of builds.slice(1)) {
      verifyBuild(current)
      verifyBuild(builds[0])
      verifyBuild(candidate)
      checkRelease()
      checkIdentity(candidate.dir, candidate.id)
      fs.rmSync(candidate.dir, { recursive: true })
    }
  } finally {
    try {
      if (stage && stageId) {
        checkRelease()
        checkIdentity(stage, stageId)
        fs.rmSync(stage, { recursive: true })
      }
    } finally {
      checkRelease()
      checkIdentity(lock, lockId)
      fs.rmdirSync(lock)
    }
  }
}

/**
 * `options.platform` / `options.env` are for tests (default: this process); `options.exec` replaces execFileSync.
 */
export function main(argv = process.argv.slice(2), root = ROOT, log = console.log, options = {}) {
  const { platform = process.platform, env = process.env, exec = execFileSync } = options
  const unknown = argv.filter((a) => !['--dry-run', '--setup', '--keep-existing'].includes(a))
  if (unknown.length) throw new Error(`Unknown argument(s): ${unknown.join(' ')}. Use --dry-run or --setup [--keep-existing].`)
  const keepExisting = argv.includes('--keep-existing')
  if (keepExisting && !argv.includes('--setup')) throw new Error('--keep-existing requires --setup')
  const dryRun = argv.includes('--dry-run')
  if (argv.includes('--setup')) {
    if (platform !== 'win32') throw new Error('--setup requires Windows')
    const commit = options.commit ?? setupGit(root, ['rev-parse', '--short', 'HEAD']).trim()
    return packSetup(root, options.release ?? setupRelease(root), commit, exec, log, dryRun, keepExisting)
  }
  const p = plan(root, platform)
  const rel = (x) => path.relative(root, x)
  if (dryRun) log('Dry run: nothing is changed.')

  const steps = buildSteps()
  const child = childEnv(platform, env)
  // Check the tools are installed before moving anything, so a broken install keeps the current build in place.
  if (!dryRun) for (const [pkg, bin] of steps) localBin(root, pkg, bin)

  rotate(p, { dryRun, log, root })

  if (child.note) log(`${dryRun ? 'Would set' : 'Setting'} for every step: ${child.note}`)
  {
    for (const [pkg, bin, args] of steps) {
      if (dryRun) {
        let shown
        try {
          shown = rel(localBin(root, pkg, bin))
        } catch (e) {
          shown = `node_modules/${pkg} (${e.message})`
        }
        log(`Would run: node ${shown} ${args.join(' ')}`)
        continue
      }
      exec(process.execPath, [localBin(root, pkg, bin), ...args], { cwd: root, stdio: 'inherit', windowsHide: true, env: child.env })
    }
  }

  const info = formatBuildInfo({ version: readVersion(root), commit: gitShortSha(root), builtAt: new Date() })
  if (dryRun) {
    log(`Would write ${rel(p.buildTxt)} (time taken when the pack finishes):\n${indent(info)}`)
    log('Then check it with npm run pack:verify')
    return
  }
  if (!fs.existsSync(p.marker)) throw new Error(`The pack finished but ${rel(p.marker)} is missing`)
  fs.writeFileSync(p.buildTxt, info)
  log(`Current build: ${rel(p.current)} (${rel(p.buildTxt)})`)
  log('Check it with npm run pack:verify')
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main()
  } catch (e) {
    console.error(`pack-local: ${e.message}`)
    process.exit(1)
  }
}
