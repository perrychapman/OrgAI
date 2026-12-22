// Decides whether the `pack` and `npm` jobs of ci.yml have anything to check for a push to dev or a pull request into dev
// (owner decision 2026-12-10: both jobs always run for main and manual dispatch; for dev they run only when an input of
// theirs changed). Same diff as the e2e selector (scripts/e2e-select.mjs): a push is diffed two-dot from the last green push
// run's head, a pull request three-dot from its base.
//
//   node scripts/ci-jobs.mjs --ci                          plan from the E2E_* variables (ciPlan), writes pack= / npm= to GITHUB_OUTPUT
//   node scripts/ci-jobs.mjs --base <sha> --head <sha> [--range two|three]
//   node scripts/ci-jobs.mjs --files a,b,c                 dry run on a list of repo-relative paths (nothing is read from git)
//
// Prints the decision and one line per changed file. FAIL OPEN: an empty, unreadable or missing diff, a base that is not
// an ancestor of head, a path no rule maps, an unknown argument value or any error means BOTH jobs run. A crash of this
// script (the `plan` job fails) leaves the outputs empty, and ci.yml treats anything but the string 'false' as "run".
//
// What each job executes, and so what counts as its input (rules below, first match wins):
//   pack = `npm ci`, `npm run pack` (scripts/pack-local.mjs: electron-vite build of src/main, src/preload and src/renderer,
//          then electron-builder --dir with electron-builder.yml and build/), `npm run pack:verify` (scripts/verify-pack.mjs,
//          scripts/lib/packLayout.mjs; it boots the packed app on the mock adapter).
//     Inputs: package.json and package-lock.json (dependencies, asarUnpack targets), electron-builder.yml, build/**,
//     electron.vite.config.ts, tsconfig*.json, the three pack scripts, src/main, src/preload, src/shared (the main bundle and
//     the preload) and the few src/cli files the main process imports (cli/installInfo.ts, cli/commandTable.ts, cli/client/**,
//     cli/entries/**: scripts/ci-jobs.test.mjs walks the import graph and fails when this list goes stale).
//     Not inputs: src/renderer (`npm run build` in the check job builds it and the Windows e2e drives it; no packaging file
//     reads it), the rest of src/cli (the packaged app ships no CLI: electron-builder.yml excludes out/cli), tests, docs.
//   npm  = `npm ci`, `npm run test:scripts` (node:test files under scripts/, which import scripts/** and e2e/lib.mjs,
//          e2e/cliLib.mjs, e2e/privateDir.mjs), `vite build -c vite.cli.config.ts` (src/cli/bin.ts and src/cli/tui/index.ts and
//          everything they import: src/cli, src/main, src/shared), build-npm-package.mjs (scripts/**, LICENSE, package.json,
//          package-lock.json), verify-npm.mjs (scripts/**).
//     Inputs: package.json, package-lock.json, vite.cli.config.ts, tsconfig*.json, every file under scripts/ (test:scripts
//     must still run for any script change), the three e2e helpers above, LICENSE, src/cli, src/main, src/shared.
//     Not inputs: src/renderer and src/preload (the CLI bundle never imports them; the test checks that), electron-builder.yml,
//     electron.vite.config.ts, build/**, e2e scripts, tests under src/, docs.
//   Both always: package.json, package-lock.json, .github/workflows/**, this script and the selector it imports.
//   Test files (src/**/*.test.ts(x)) are in no bundle, and docs and Markdown do not change what is built (the bundled docs
//   are inlined by content only; a missing file would fail `npm run build` in the check job).
// No dependencies.
import { appendFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { changedFilesBetween, ciPlan, globToRegExp, printable } from './e2e-select.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The src/cli files the desktop main process imports (reached from src/main/index.ts): packaged into the app, so a change can break the pack. */
export const CLI_FILES_IN_APP = ['src/cli/installInfo.ts', 'src/cli/commandTable.ts', 'src/cli/client/**', 'src/cli/entries/**']

const BOTH = { pack: true, npm: true }
const PACK = { pack: true, npm: false }
const NPM = { pack: false, npm: true }
const NEITHER = { pack: false, npm: false }

/**
 * Each rule: `match` (globs as in the selector), `pack` and `npm` (does that job have an input here), `why`. First match
 * wins, so narrow rules come before broad ones. A path no rule matches runs both jobs.
 */
export const JOB_RULES = [
  { match: ['scripts/bundle-voice.cjs', 'scripts/stage-voice.ts', 'scripts/voice-studio/metal/**', 'scripts/voice-notices.txt'], ...BOTH, why: 'desktop voice packaging inputs' },
  { match: ['vitest.config.ts'], ...PACK, why: 'shared alias resolution for the desktop voice hook' },
  { match: ['package.json', 'package-lock.json', 'tsconfig*.json'], ...BOTH, why: 'dependencies, scripts or compiler settings' },
  { match: ['.github/workflows/**', 'scripts/ci-jobs.mjs', 'scripts/e2e-select.mjs'], ...BOTH, why: 'the workflow or the script that decides' },
  { match: ['scripts/pack-local.mjs', 'scripts/verify-pack.mjs', 'scripts/lib/packLayout.mjs'], ...BOTH, why: 'run by the pack job (its node:test files run in the npm job)' },
  { match: ['scripts/**'], ...NPM, why: 'node:test files run by test:scripts, or an npm package build / verify script' },
  { match: ['electron-builder*', 'electron.vite.config.ts', 'build/**'], ...PACK, why: 'electron-builder / electron-vite input of the pack job' },
  { match: ['vite.cli.config.ts', 'LICENSE', 'e2e/lib.mjs', 'e2e/cliLib.mjs', 'e2e/privateDir.mjs'], ...NPM, why: 'CLI bundle config, the packaged LICENSE or an e2e helper test:scripts imports' },
  { match: ['**/*.test.ts', '**/*.test.tsx', '**/*.test.mjs'], ...NEITHER, why: 'unit test file (in no bundle)' },
  { match: ['**/*.md', 'docs/**', '.orgai/**', '.claude/**', '.gitignore', '.github/CODEOWNERS', '.github/dependabot.yml', '.github/ISSUE_TEMPLATE/**', 'e2e/**'], ...NEITHER, why: 'docs, agent files, GitHub metadata, or e2e scripts: neither job reads them' },
  { match: ['src/renderer/**'], ...NEITHER, why: 'renderer: built by the check job and exercised by its e2e; the pack job adds no check for it and the CLI never imports it' },
  { match: ['src/preload/**'], ...PACK, why: 'preload bundle of the desktop app (the CLI never imports it)' },
  { match: ['src/main/**', 'src/shared/**', ...CLI_FILES_IN_APP], ...BOTH, why: 'main process, shared contracts or CLI files the app and the CLI bundle both import' },
  { match: ['src/cli/**'], ...NPM, why: 'CLI bundle only (the packaged app ships no CLI)' },
]

const COMPILED = JOB_RULES.map((r) => ({ rule: r, res: r.match.map(globToRegExp) }))

/** The first rule matching a repo-relative path (any slash style), or null. */
export function jobRuleFor(path) {
  const p = String(path).replace(/\\/g, '/').replace(/^\.\//, '')
  for (const { rule, res } of COMPILED) if (res.some((re) => re.test(p))) return rule
  return null
}

const MAX_REASONS = 60

/**
 * @param {string[] | null | undefined} changedFiles
 * @returns {{ pack: boolean, npm: boolean, reasons: string[] }}
 */
export function decideJobs(changedFiles) {
  const both = (reason) => ({ pack: true, npm: true, reasons: [reason] })
  if (!Array.isArray(changedFiles) || changedFiles.length === 0) return both('no changed files known (empty or unreadable diff, or no base): both jobs run')
  let pack = false
  let npm = false
  const lines = []
  for (const raw of changedFiles) {
    const file = String(raw).replace(/\\/g, '/')
    const rule = jobRuleFor(file)
    if (!rule) return both(`${printable(file)}: no rule maps it, so both jobs run`)
    pack ||= rule.pack
    npm ||= rule.npm
    lines.push(`${printable(file)}: ${rule.why} -> pack ${rule.pack ? 'yes' : 'no'}, npm ${rule.npm ? 'yes' : 'no'}`)
  }
  const reasons = lines.length > MAX_REASONS ? [...lines.slice(0, MAX_REASONS), `... and ${lines.length - MAX_REASONS} more files`] : lines
  return { pack, npm, reasons }
}

/** Arguments of this script. `--ci` takes the plan from the environment exactly as the selector does (ciPlan). Throws on anything unknown. */
export function parseCliArgs(argv, env = {}) {
  const o = { full: false, range: 'three', base: undefined, head: undefined, files: undefined }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--ci') Object.assign(o, ciPlan(env))
    else if (a === '--base') o.base = argv[++i]
    else if (a === '--head') o.head = argv[++i]
    else if (a === '--range') {
      o.range = argv[++i]
      if (o.range !== 'two' && o.range !== 'three') throw new Error('--range takes "two" or "three"')
    } else if (a === '--files') o.files = String(argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    else if (a === '--print') continue
    else throw new Error(`unknown argument: ${printable(a)}`)
  }
  return o
}

/** The decision for parsed arguments. Never throws: any error is a "run both". */
export function decide(args, changedFilesFor = changedFilesBetween) {
  try {
    if (args.full) return { pack: true, npm: true, reasons: ['the full chain applies (E2E_FULL): both jobs run'] }
    if (args.files) return decideJobs(args.files)
    return decideJobs(changedFilesFor(args.base, args.head, ROOT, args.range))
  } catch (e) {
    return { pack: true, npm: true, reasons: [`error while deciding (${printable(e instanceof Error ? e.message : e)}): both jobs run`] }
  }
}

/** The text appended to GITHUB_OUTPUT. */
export function outputLines(decision) {
  return `pack=${decision.pack}\nnpm=${decision.npm}\n`
}

function main(argv, env) {
  let args
  try {
    args = parseCliArgs(argv, env)
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e))
    return 2
  }
  const decision = decide(args)
  const head = `CI jobs: pack ${decision.pack ? 'runs' : 'skipped'}, npm ${decision.npm ? 'runs' : 'skipped'}`
  console.log([head, ...decision.reasons.map((r) => `  - ${r}`)].join('\n'))
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, outputLines(decision))
  if (env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${head}\n\n${decision.reasons.map((r) => `- ${r}`).join('\n')}\n\n`)
    } catch {
      // the log above is enough
    }
  }
  return 0
}

/** True when this file is the entry point (real paths on both sides, as in the selector). */
function isEntry() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href
  }
}

if (isEntry()) process.exitCode = main(process.argv.slice(2), process.env)
