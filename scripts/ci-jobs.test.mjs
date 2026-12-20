// The pack / npm job decision (scripts/ci-jobs.mjs). The decision is pure, so these tests feed it file lists; one test walks
// the real import graph to check the path lists against what the two jobs build. Nothing here runs git (except the
// sha-validation case through the selector) and nothing runs an e2e script, a build or a workflow.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { CLI_FILES_IN_APP, JOB_RULES, decide, decideJobs, jobRuleFor, outputLines, parseCliArgs } from './ci-jobs.mjs'
import { globToRegExp } from './e2e-select.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const d = (...files) => decideJobs(files)
const flags = (r) => `${r.pack ? 'pack' : '-'} ${r.npm ? 'npm' : '-'}`

test('a renderer-only change (CSS, a component, the renderer html) runs neither job', () => {
  assert.equal(flags(d('src/renderer/src/styles/home.css')), '- -')
  assert.equal(flags(d('src/renderer/src/components/home/CodeHome.tsx', 'src/renderer/index.html', 'src/renderer/src/lib/x.test.ts')), '- -')
})

test('a src/cli change runs npm; only the files the desktop app imports also run pack', () => {
  assert.equal(flags(d('src/cli/commands/exec.ts')), '- npm')
  assert.equal(flags(d('src/cli/tui/panes/wrap.ts', 'src/cli/render.ts')), '- npm')
  assert.equal(flags(d('src/cli/commands/exec.test.ts')), '- -')
  for (const p of ['src/cli/installInfo.ts', 'src/cli/commandTable.ts', 'src/cli/client/locate.ts', 'src/cli/entries/org.ts']) assert.equal(flags(d(p)), 'pack npm', p)
})

test('package files, the workflows and the deciding scripts run both jobs', () => {
  for (const p of ['package-lock.json', 'package.json', '.github/workflows/ci.yml', '.github/workflows/release.yml', 'scripts/ci-jobs.mjs', 'scripts/e2e-select.mjs', 'tsconfig.node.json']) {
    assert.equal(flags(d('src/renderer/src/styles/home.css', p)), 'pack npm', p)
  }
})

test('any change under scripts/ runs npm (test:scripts); only the pack scripts run pack too', () => {
  for (const p of ['scripts/audit-gate.mjs', 'scripts/audit-gate.test.mjs', 'scripts/lib/org-bench/score.test.mjs', 'scripts/lib/npmPackage.mjs', 'scripts/verify-npm.mjs', 'scripts/build-npm-package.mjs', 'scripts/smoke-sdk.mjs', 'scripts/ci-jobs.test.mjs', 'scripts/some-new-file.md']) {
    assert.equal(flags(d(p)), '- npm', p)
  }
  for (const p of ['scripts/pack-local.mjs', 'scripts/verify-pack.mjs', 'scripts/lib/packLayout.mjs', 'scripts/bundle-voice.cjs', 'scripts/stage-voice.ts', 'scripts/voice-notices.txt']) assert.equal(flags(d(p)), 'pack npm', p)
  assert.equal(flags(d('vitest.config.ts')), 'pack -')
  assert.equal(flags(d('scripts/pack-local.test.mjs')), '- npm')
})

test('packaging inputs run pack; the CLI bundle config and the e2e helpers run npm', () => {
  for (const p of ['electron-builder.yml', 'electron.vite.config.ts', 'build/icon.ico', 'build/entitlements.mac.plist', 'src/preload/index.ts']) assert.equal(flags(d(p)), 'pack -', p)
  for (const p of ['vite.cli.config.ts', 'LICENSE', 'e2e/lib.mjs', 'e2e/cliLib.mjs', 'e2e/privateDir.mjs']) assert.equal(flags(d(p)), '- npm', p)
  for (const p of ['src/main/runtime/runManager.ts', 'src/shared/types.ts']) assert.equal(flags(d(p)), 'pack npm', p)
})

test('docs, tests, agent files, GitHub metadata and e2e scripts run neither job', () => {
  for (const p of ['README.md', 'CLAUDE.md', 'docs/design/x.md', 'docs/anything.png', '.orgai/ARCHITECTURE.md', '.claude/settings.json', 'src/main/runtime/runManager.test.ts', 'src/shared/x.test.ts', '.github/dependabot.yml', '.github/CODEOWNERS', '.github/ISSUE_TEMPLATE/bug.yml', 'e2e/team.mjs', 'e2e/outputs-pane.mjs', 'e2e/README.md', '.gitignore']) {
    assert.equal(flags(d(p)), '- -', p)
  }
})

test('the result is the union over the changed files', () => {
  assert.equal(flags(d('src/renderer/src/styles/home.css', 'src/cli/commands/exec.ts')), '- npm')
  assert.equal(flags(d('src/cli/commands/exec.ts', 'src/preload/index.ts')), 'pack npm')
  assert.equal(flags(d('docs/x.md', 'electron-builder.yml')), 'pack -')
})

test('FAIL OPEN: an empty, missing or unreadable diff, or any unmapped path, runs both jobs', () => {
  for (const files of [[], null, undefined, 'not-an-array']) assert.equal(flags(decideJobs(files)), 'pack npm', String(files))
  for (const p of ['.gitattributes', '.npmrc', 'brand-new-top-level-file', 'src/brandnew/x.ts', 'src/renderer-two/x.ts', '.github/actions/setup/action.yml', 'weird/unknown.bin']) {
    const r = decideJobs(['src/renderer/src/styles/home.css', p])
    assert.equal(flags(r), 'pack npm', p)
    assert.match(r.reasons[0], /no rule maps it/, p)
  }
})

test('file names with control characters cannot forge log lines', () => {
  const r = decideJobs(['src/renderer/src/a\nb::error::x.ts', 'weird\n::set-output name=pack::false'])
  for (const line of r.reasons) assert.ok(!/[\r\n]/.test(line), JSON.stringify(line))
})

test('backslash paths and a leading ./ are matched like the plain ones', () => {
  assert.equal(flags(d('src\\renderer\\src\\styles\\home.css')), '- -')
  assert.equal(flags(d('./src/cli/commands/exec.ts')), '- npm')
})

test('a long diff keeps the reasons short', () => {
  const r = decideJobs(Array.from({ length: 500 }, (_, i) => `src/renderer/src/lib/f${i}.ts`))
  assert.equal(flags(r), '- -')
  assert.ok(r.reasons.length <= 61)
  assert.match(r.reasons.at(-1), /440 more files/)
})

test('decide(): E2E_FULL, a bad sha, a missing base and an error all run both jobs; --files is a dry run', () => {
  assert.equal(flags(decide(parseCliArgs(['--ci'], { E2E_FULL: 'true' }))), 'pack npm')
  // base or head missing or not a sha: the selector's changedFilesBetween returns null
  assert.equal(flags(decide(parseCliArgs(['--ci'], { E2E_EVENT: 'push', E2E_LAST_GREEN: '', E2E_HEAD: 'abcdef1234567' }))), 'pack npm')
  assert.equal(flags(decide(parseCliArgs(['--ci'], { E2E_EVENT: 'pull_request', E2E_BASE: 'main; rm -rf', E2E_HEAD: 'abcdef1234567' }))), 'pack npm')
  assert.equal(flags(decide(parseCliArgs(['--ci'], { E2E_EVENT: 'push', E2E_LAST_GREEN: '0000000', E2E_HEAD: 'abcdef1234567' }))), 'pack npm')
  const boom = decide({ base: 'a', head: 'b' }, () => {
    throw new Error('git exploded')
  })
  assert.equal(flags(boom), 'pack npm')
  assert.match(boom.reasons[0], /git exploded/)
  assert.equal(flags(decide({ base: 'a', head: 'b' }, () => [])), 'pack npm')
  assert.equal(flags(decide({ base: 'a', head: 'b' }, () => ['src/renderer/src/styles/home.css'])), '- -')
  assert.equal(flags(decide(parseCliArgs(['--files', 'src/cli/commands/exec.ts,docs/x.md']))), '- npm')
})

test('--ci follows the selector: a push is diffed two-dot from the last green sha, a pull request three-dot from its base', () => {
  const push = parseCliArgs(['--ci'], { E2E_EVENT: 'push', E2E_LAST_GREEN: 'aaaaaaa', E2E_BASE: 'ignored', E2E_HEAD: 'bbbbbbb' })
  assert.deepEqual([push.range, push.base, push.head, push.full], ['two', 'aaaaaaa', 'bbbbbbb', false])
  const pr = parseCliArgs(['--ci'], { E2E_EVENT: 'pull_request', E2E_LAST_GREEN: 'ignored', E2E_BASE: 'aaaaaaa', E2E_HEAD: 'bbbbbbb' })
  assert.deepEqual([pr.range, pr.base, pr.head, pr.full], ['three', 'aaaaaaa', 'bbbbbbb', false])
  assert.throws(() => parseCliArgs(['--range', 'four']), /two|three/)
  assert.throws(() => parseCliArgs(['--nope']), /unknown argument/)
})

test('the outputs are the strings the workflow compares with', () => {
  assert.equal(outputLines({ pack: false, npm: true }), 'pack=false\nnpm=true\n')
})

test('the CLI writes GITHUB_OUTPUT and exits 0 on a dry run, and exits 2 on a bad argument', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-jobs-'))
  try {
    const out = join(dir, 'out.txt')
    appendFileSync(out, '')
    const env = { ...process.env, GITHUB_OUTPUT: out }
    delete env.GITHUB_STEP_SUMMARY
    const ok = spawnSync(process.execPath, [join(ROOT, 'scripts', 'ci-jobs.mjs'), '--files', 'src/renderer/src/styles/home.css'], { env, encoding: 'utf8' })
    assert.equal(ok.status, 0, ok.stderr)
    assert.equal(readFileSync(out, 'utf8'), 'pack=false\nnpm=false\n')
    assert.match(ok.stdout, /pack skipped, npm skipped/)
    const bad = spawnSync(process.execPath, [join(ROOT, 'scripts', 'ci-jobs.mjs'), '--wat'], { env, encoding: 'utf8' })
    assert.equal(bad.status, 2)
    assert.equal(readFileSync(out, 'utf8'), 'pack=false\nnpm=false\n', 'a bad argument writes no output (the jobs then run)')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('every rule has globs, a reason and boolean flags', () => {
  for (const r of JOB_RULES) {
    assert.ok(r.match.length > 0 && r.why.length > 10, r.why)
    assert.equal(typeof r.pack, 'boolean')
    assert.equal(typeof r.npm, 'boolean')
  }
})

// ---------------------------------------------------------------- the path lists against the real import graph

const EXTENSIONS = ['', '.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx']
function resolveImport(from, spec) {
  let base
  if (spec.startsWith('@shared/')) base = join(ROOT, 'src', 'shared', spec.slice('@shared/'.length))
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec)
  else return null // a package or a node builtin
  // TypeScript sources import siblings as './x.js'
  const bases = base.endsWith('.js') ? [base, base.replace(/\.js$/, '')] : [base]
  for (const b of bases) {
    for (const e of EXTENSIONS) {
      const p = b + e
      if (existsSync(p) && statSync(p).isFile()) return p
    }
  }
  return null
}
/** Every repo file reachable from the entry files through static and dynamic relative imports (a regex over the source: it can only over-approximate). */
function closure(entries) {
  const seen = new Set()
  const queue = entries.map((e) => join(ROOT, e))
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file)) continue
    seen.add(file)
    if (!/\.(ts|tsx|mjs|js)$/.test(file)) continue
    const src = readFileSync(file, 'utf8')
    for (const m of src.matchAll(/(?:\bfrom|\bimport\s*\(|\bimport)\s*['"]([^'"]+)['"]/g)) {
      const r = resolveImport(file, m[1])
      if (r && !seen.has(r)) queue.push(r)
    }
  }
  return [...seen].map((f) => relative(ROOT, f).replace(/\\/g, '/')).sort()
}

test('everything the desktop main process and preload bundle reach is a pack input, and CLI_FILES_IN_APP is complete', () => {
  const files = closure(['src/main/index.ts', 'src/preload/index.ts'])
  assert.ok(files.length > 100, `walked only ${files.length} files`)
  const stray = files.filter((f) => !f.startsWith('src/') && f !== 'package.json')
  assert.deepEqual(stray, [], 'the app bundle reaches a file outside src/ (add a rule, then review the path lists)')
  assert.deepEqual(files.filter((f) => f.startsWith('src/renderer/')), [], 'the main process must not import the renderer')
  const noPack = files.filter((f) => !/\.test\.tsx?$/.test(f) && f !== 'package.json' && !jobRuleFor(f)?.pack)
  assert.deepEqual(noPack, [], 'a file the app bundle imports is not marked as a pack input: extend CLI_FILES_IN_APP or the src rules in scripts/ci-jobs.mjs')
  // and every src/cli file in CLI_FILES_IN_APP is really imported (so the list does not keep stale globs)
  const cliInApp = files.filter((f) => f.startsWith('src/cli/'))
  assert.ok(cliInApp.length > 0)
  for (const glob of CLI_FILES_IN_APP) {
    const re = globToRegExp(glob)
    assert.ok(cliInApp.some((f) => re.test(f)), `${glob} is not imported by the desktop main process any more: remove it from CLI_FILES_IN_APP`)
  }
})

test('everything the CLI bundle reaches is an npm input and stays inside src/cli, src/main and src/shared', () => {
  const files = closure(['src/cli/bin.ts', 'src/cli/index.ts', 'src/cli/tui/index.ts'])
  assert.ok(files.length > 100, `walked only ${files.length} files`)
  const stray = files.filter((f) => !/^src\/(cli|main|shared)\//.test(f) && f !== 'package.json')
  assert.deepEqual(stray, [], 'the CLI bundle reaches a file outside src/cli, src/main and src/shared: the npm path list in scripts/ci-jobs.mjs must grow')
  const noNpm = files.filter((f) => !/\.test\.tsx?$/.test(f) && f !== 'package.json' && !jobRuleFor(f)?.npm)
  assert.deepEqual(noNpm, [], 'a file the CLI bundle imports is not marked as an npm input')
})

test('the vite config and the pack and npm scripts only import what the rules cover', () => {
  // vite.cli.config.ts imports src/cli/packaging.js; the scripts import only scripts/**
  for (const entry of ['vite.cli.config.ts', 'scripts/pack-local.mjs', 'scripts/verify-pack.mjs', 'scripts/build-npm-package.mjs', 'scripts/verify-npm.mjs']) {
    for (const f of closure([entry])) {
      if (f === entry || f === 'package.json') continue
      const rule = jobRuleFor(f)
      assert.ok(rule, `${entry} imports ${f}, which has no rule`)
      if (entry === 'scripts/pack-local.mjs' || entry === 'scripts/verify-pack.mjs') assert.ok(rule.pack, `${entry} imports ${f}, which is not a pack input`)
      else assert.ok(rule.npm, `${entry} imports ${f}, which is not an npm input`)
    }
  }
})

test('every file test:scripts runs is an npm input', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const files = String(pkg.scripts['test:scripts']).split(/\s+/).filter((s) => s.endsWith('.mjs'))
  assert.ok(files.length > 5)
  assert.ok(files.includes('scripts/ci-jobs.test.mjs'), 'scripts/ci-jobs.test.mjs must be listed in test:scripts')
  for (const f of files) {
    assert.ok(jobRuleFor(f)?.npm, `${f} runs in test:scripts but is not an npm input`)
    // what those tests import from outside scripts/ (the e2e helpers) is an npm input as well
    for (const dep of closure([f])) if (dep.startsWith('e2e/')) assert.ok(jobRuleFor(dep)?.npm, `${f} imports ${dep}, which is not an npm input`)
  }
})

// ---------------------------------------------------------------- the workflow wiring (text checks, no YAML parser in the repo)

const CI = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8').replace(/\r\n/g, '\n')
/** The text of one top-level job of ci.yml. */
function jobText(name) {
  const m = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:\\n|$(?![\\s\\S]))`, 'm').exec(CI)
  assert.ok(m, `job ${name} not found in ci.yml`)
  return m[1]
}
/** The step blocks of a job text (each starts with "      - "). */
function stepsOf(job) {
  const body = job.slice(job.indexOf('    steps:\n') + '    steps:\n'.length)
  return body.split(/^(?=      - )/m).filter((s) => s.startsWith('      - '))
}

test('ci.yml: pack and npm keep their names and matrix legs, and every step of both is gated by the plan job', () => {
  assert.match(jobText('pack'), /name: pack \(\$\{\{ matrix\.os \}\}\)/)
  assert.match(jobText('pack'), /os: \[windows-latest, macos-15\]/)
  assert.match(jobText('npm'), /name: npm \(\$\{\{ matrix\.os \}\}\)/)
  assert.match(jobText('npm'), /os: \[macos-15, windows-latest, ubuntu-latest\]/)
  assert.match(jobText('check'), /os: \[windows-latest, macos-15\]/)
  for (const [job, out] of [['pack', 'pack'], ['npm', 'npm']]) {
    const text = jobText(job)
    assert.match(text, /needs: plan/, job)
    assert.ok(text.includes("    if: ${{ !cancelled() && (github.event_name != 'push' || github.ref != 'refs/heads/dev') }}\n"), job)
    const steps = stepsOf(text)
    assert.ok(steps.length >= 4, job)
    for (const s of steps) assert.ok(s.includes(`if: needs.plan.outputs.${out} != 'false'`), `${job}: a step is not gated by the plan job:\n${s}`)
  }
})

test('ci.yml: dev pushes only run install-free smoke tests and all nightly jobs target dev', () => {
  const quick = jobText('quick')
  assert.ok(quick.includes("    if: github.event_name == 'push' && github.ref == 'refs/heads/dev'\n"))
  assert.match(quick, /runs-on: ubuntu-latest/)
  assert.equal(stepsOf(quick).length, 2)
  assert.ok(quick.includes('      - run: node --test scripts/ci-jobs.test.mjs scripts/e2e-select.test.mjs\n'))
  for (const name of ['audit', 'check', 'pack', 'npm']) {
    const job = jobText(name)
    if (name === 'audit' || name === 'check') assert.ok(job.includes("    if: github.event_name != 'push' || github.ref != 'refs/heads/dev'\n"), name)
    assert.ok(job.includes("          ref: ${{ github.event_name == 'schedule' && 'dev' || '' }}\n"), name)
  }
})

test('ci.yml: the plan job is cheap, runs only for dev and decides with this script', () => {
  const text = jobText('plan')
  assert.match(text, /runs-on: ubuntu-latest/)
  assert.doesNotMatch(text, /npm ci/)
  assert.match(text, /fetch-depth: 0/)
  assert.match(text, /node scripts\/ci-jobs\.mjs --ci/)
  assert.ok(text.includes("    if: github.event_name == 'pull_request' && github.base_ref == 'dev'\n"))
  assert.match(text, /pack: \$\{\{ steps\.decide\.outputs\.pack \}\}/)
  assert.match(text, /npm: \$\{\{ steps\.decide\.outputs\.npm \}\}/)
})

test('ci.yml: e2e (and the steps that exist only for it) run only when the full chain applies, never for dev (owner decision 2026-12-10)', () => {
  const check = jobText('check')
  const steps = stepsOf(check)
  const e2e = steps.find((x) => x.includes('e2e (free, full chain)'))
  assert.ok(e2e, 'e2e step')
  assert.match(e2e, /if: env\.E2E_FULL == 'true'\n/)
  assert.match(e2e, /node scripts\/e2e-select\.mjs --full --run/)
  const upload = steps.find((x) => x.includes('Upload e2e screenshots'))
  assert.ok(upload, 'screenshot upload')
  assert.match(upload, /if: failure\(\) && env\.E2E_FULL == 'true'\n/)
  // No last-green lookup or platform-specific e2e gate.
  assert.doesNotMatch(check, /lastgreen|gh run list|E2E_LAST_GREEN/)
  for (const s of steps) assert.doesNotMatch(s, /matrix\.os ==/, s)
  // every step that mentions e2e carries the E2E_FULL gate
  for (const s of steps) if (/e2e/i.test(s.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n'))) assert.match(s, /E2E_FULL == 'true'/, s)
  // E2E_FULL is defined once, at the job level, and is true only for schedule, dispatch, a PR into main, a push to main
  assert.equal((CI.match(/E2E_FULL:/g) ?? []).length, 1)
  const def = /E2E_FULL: \$\{\{ (.*) \}\}/.exec(check)[1]
  const evaluate = (ctx) => {
    const github = ctx
    return Function('github', `return ${def.replace(/\band\b/g, '&&')}`)(github)
  }
  const cases = [
    [{ event_name: 'push', ref: 'refs/heads/dev' }, false],
    [{ event_name: 'pull_request', base_ref: 'dev' }, false],
    [{ event_name: 'pull_request', base_ref: 'main' }, true],
    [{ event_name: 'push', ref: 'refs/heads/main' }, true],
    [{ event_name: 'schedule' }, true],
    [{ event_name: 'workflow_dispatch' }, true]
  ]
  for (const [ctx, want] of cases) assert.equal(evaluate(ctx), want, JSON.stringify(ctx))
})

test('ci.yml: permissions stay least privilege', () => {
  const m = /^permissions:\n((?:  .*\n)+)/m.exec(CI)
  assert.ok(m)
  assert.deepEqual(m[1].split('\n').filter((l) => /^  [a-z-]+:/.test(l)).map((l) => l.replace(/\s*#.*$/, '').trim()), ['contents: read'])
  assert.doesNotMatch(jobText('plan'), /permissions:/)
})

// keep the helper used by the directory walk honest on every platform
test('the repo root is where the tests think it is', () => {
  assert.ok(readdirSync(ROOT).includes('package.json'))
})
