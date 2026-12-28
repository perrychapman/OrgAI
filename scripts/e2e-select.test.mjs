// The e2e selector (scripts/e2e-select.mjs): the decision is pure, so these tests feed it file lists. Nothing here runs
// git except the sha validation case, and nothing runs an e2e script.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { LOCAL_SMOKE, RULES, SMOKE, onlyScriptsDiffer, resolveMode, ciPlan, changedFilesBetween, globToRegExp, loadChain, parseArgs, parseChain, runScripts, scriptTimeoutMs, SCRIPT_TIMEOUT_MS, selectE2e } from './e2e-select.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const all = loadChain()
const sel = (...changedFiles) => selectE2e({ changedFiles, allScripts: all })

test('project learning and navigation select the multi-run desktop check', () => {
  for (const path of ['src/main/projectMap/service.ts','src/main/runtime/projectMemory.ts','src/main/store/learningStore.ts',
    'src/renderer/src/components/history/HistoryLearning.tsx','src/shared/projectMemory.ts','scripts/lib/map-bench/evolution.mjs']) {
    const plan = sel(path)
    assert.equal(plan.mode,'selected')
    assert.ok(plan.scripts.includes('project-memory'),path)
    assert.ok(plan.scripts.includes('engagement'),path)
  }
})

test('session specialist changes select the offline team and engagement walks', () => {
  for (const file of ['src/main/runtime/sessionLoop.ts', 'src/main/runtime/sessionLoopTranscript.ts', 'src/main/store/runSessionLoop.ts',
    'src/renderer/src/components/live/SessionSpecialists.tsx', 'src/renderer/src/lib/sessionSpecialists.ts',
    'scripts/bench-session-loops.mjs', 'scripts/lib/loop-bench/scenarios.mjs',
    'src/main/runtime/workAssessment.ts', 'src/shared/workOrder.ts','src/shared/adaptiveWork.ts',
    'scripts/lib/adaptive-bench/live-trial.mjs','scripts/bench-adaptive-work.mjs','scripts/bench-adaptive-report.mjs']) {
    const chosen = sel(file)
    assert.equal(chosen.mode, 'selected')
    assert.ok(chosen.scripts.includes('session-loops'), file)
    assert.ok(chosen.scripts.includes('adaptive-work'), file)
    assert.ok(chosen.scripts.includes('engagement'), file)
  }
  assert.equal(sel('scripts/smoke-session-loops.mjs').scripts.length, 0)
})

test('a voice canvas change exercises both hands-free and dictation walks', () => {
  const result = sel('src/renderer/src/styles/voice-canvas.css')
  assert.ok(result.scripts.includes('voice'))
  assert.ok(result.scripts.includes('voice-canvas'))
  assert.ok(result.scripts.includes('voice-orchestrator'))
  assert.ok(result.scripts.includes('voice-startup'))
  assert.ok(sel('src/main/voice/studioClient.ts').scripts.includes('voice-startup'))
  for (const file of ['src/main/runtime/voiceDelivery.ts', 'e2e/voice-loopback.mjs']) {
    assert.deepEqual(sel(file).scripts, result.scripts, file)
  }
  for (const file of ['src/renderer/src/styles/voice-network.css', 'src/renderer/src/components/NewRunPage.tsx']) {
    assert.ok(sel(file).scripts.includes('voice-orchestrator'))
  }
  assert.ok(result.scripts.length < all.length)
})

test('the chain is parsed from package.json e2e:free, in order', () => {
  assert.deepEqual(parseChain({ scripts: { 'e2e:free': 'node e2e/a.mjs && node e2e/b-c.mjs' } }), ['a', 'b-c'])
  assert.deepEqual(parseChain({}), [])
  assert.ok(all.length > 40)
  assert.equal(all[0], 'layout')
})

test('an unmapped file fails open to the full chain', () => {
  const r = sel('src/renderer/src/lib/someBrandNewThing.ts')
  assert.equal(r.mode, 'full')
  assert.deepEqual(r.scripts, all)
  assert.match(r.reasons[0], /someBrandNewThing/)
  assert.equal(sel('src/renderer/src/components/dashboard/ActivityStrip.tsx', 'weird/unknown.bin').mode, 'full')
})

test('an empty or missing diff means full', () => {
  assert.equal(selectE2e({ changedFiles: [], allScripts: all }).mode, 'full')
  assert.equal(selectE2e({ changedFiles: null, allScripts: all }).mode, 'full')
  assert.equal(selectE2e({ changedFiles: undefined, allScripts: all }).mode, 'full')
})

test('shared and hot paths force full, even next to a narrow change', () => {
  for (const p of [
    'src/shared/types.ts',
    'src/shared/view/cost.ts',
    'src/preload/index.ts',
    'e2e/lib.mjs',
    'e2e/cliLib.mjs',
    'package.json',
    'package-lock.json',
    'electron.vite.config.ts',
    'vite.cli.config.ts',
    'tsconfig.web.json',
    '.github/workflows/ci.yml',
    'scripts/e2e-select.mjs',
    'src/main/runtime/runManager.ts',
    'src/main/runtime/mock.ts',
    'src/main/ipc.ts',
    'src/main/store/runs.ts',
    'src/renderer/src/App.tsx',
    'src/renderer/src/components/ui/Dialog.tsx',
  ]) {
    const r = sel('src/renderer/src/components/knowledge/KnowledgeRow.tsx', p)
    assert.equal(r.mode, 'full', p)
    assert.deepEqual(r.scripts, all, p)
  }
})

test('a narrow renderer change selects its scripts plus the smoke set, in chain order', () => {
  const r = sel('src/renderer/src/components/knowledge/KnowledgeDetail.tsx')
  assert.equal(r.mode, 'selected')
  assert.deepEqual(r.scripts, all.filter((s) => ['knowledge', 'knowledge-graph', 'knowledge-run', ...SMOKE].includes(s)))
  assert.equal(r.scripts.length, 6)
})

test('a narrow main change selects its scripts plus the smoke set', () => {
  const r = sel('src/main/repoClone.ts')
  assert.equal(r.mode, 'selected')
  assert.deepEqual(r.scripts, all.filter((s) => ['clone-start', ...SMOKE].includes(s)))
  const cli = sel('src/cli/commands/exec.ts')
  assert.deepEqual(cli.scripts, all.filter((s) => ['cli-exec', 'cli-org-evolve', ...SMOKE].includes(s)))
  const evolve = sel('src/main/evolve/ratchet.ts')
  assert.deepEqual(evolve.scripts, all.filter((s) => ['cli-org-evolve', ...SMOKE].includes(s)))
  // The desktop updater: the menu and updates scripts plus the smoke set; its test files alone select nothing.
  for (const f of ['src/main/updater.ts', 'src/main/updaterRuntime.ts', 'src/main/updaterMock.ts']) {
    assert.deepEqual(sel(f).scripts, all.filter((s) => ['menu', 'updates', ...SMOKE].includes(s)), f)
  }
  assert.deepEqual(sel('src/main/updater.test.ts').scripts, [])
  // Its renderer side: updates.mjs plus the smoke set.
  for (const f of ['src/renderer/src/components/updates/UpdatesSection.tsx', 'src/renderer/src/components/updates/UpdateNotice.tsx', 'src/renderer/src/lib/updates.ts', 'src/renderer/src/store/updatesStore.ts', 'src/renderer/src/styles/updates.css']) {
    assert.deepEqual(sel(f).scripts, all.filter((s) => ['updates', ...SMOKE].includes(s)), f)
  }
  assert.deepEqual(sel('src/renderer/src/lib/updates.test.ts').scripts, [])
  assert.ok(sel('src/renderer/src/views/AppSettingsView.tsx').scripts.includes('updates'))
  assert.ok(sel('src/renderer/src/lib/menuActions.ts').scripts.includes('updates'))
  // The release-only metadata merge script selects nothing (not even the smoke set).
  assert.deepEqual(sel('scripts/merge-latest-mac.mjs').scripts, [])
})

test('brace globs and first-match order work', () => {
  assert.ok(globToRegExp('src/cli/commands/{org,team}.ts').test('src/cli/commands/team.ts'))
  assert.ok(!globToRegExp('src/cli/commands/{org,team}.ts').test('src/cli/commands/teams.ts'))
  assert.ok(globToRegExp('a/**/b.ts').test('a/b.ts'))
  assert.ok(!globToRegExp('a/*.ts').test('a/x/b.ts'))
  // the specific CliCommandRow rule beats the settings group
  assert.deepEqual(sel('src/renderer/src/components/settings/CliCommandRow.tsx').scripts, all.filter((s) => ['install-row', ...SMOKE].includes(s)))
})

test('a changed e2e script selects itself plus the smoke set', () => {
  const r = sel('e2e/team.mjs')
  assert.equal(r.mode, 'selected')
  assert.deepEqual(r.scripts, all.filter((s) => ['team', ...SMOKE].includes(s)))
  // an e2e file that is not in the chain and has no rule is an unknown helper: full
  assert.equal(sel('e2e/brandNewHelper.mjs').mode, 'full')
  // spend-tokens scripts never run in CI
  assert.deepEqual(sel('e2e/setup.mjs').scripts, [])
})

test('manual e2e scripts and the CI job-decision script do not force the full chain, and an unknown helper still does', () => {
  // outputs-pane.mjs is run by hand (npm run e2e:outputs-pane) and is not in e2e:free: touching it selects nothing.
  assert.ok(!all.includes('outputs-pane'))
  for (const p of ['e2e/outputs-pane.mjs', 'scripts/ci-jobs.mjs']) {
    const r = sel(p)
    assert.equal(r.mode, 'selected', p)
    assert.deepEqual(r.scripts, [], p)
  }
  // next to a real change it adds nothing (not even a second smoke set): only the other file's scripts
  assert.deepEqual(sel('e2e/outputs-pane.mjs', 'e2e/team.mjs').scripts, sel('e2e/team.mjs').scripts)
  // the fail-open rule is unchanged: an unmapped e2e file or a path next to it still runs everything
  for (const p of ['e2e/outputs-pane2.mjs', 'e2e/brandNewHelper.mjs', 'e2e/outputs-pane.part.mjs']) assert.equal(sel(p).mode, 'full', p)
  assert.equal(sel('e2e/outputs-pane.mjs', 'weird/unknown.bin').mode, 'full')
})

test('Schedules files select schedules.mjs; the broad shared rule still forces full for other shared files', () => {
  for (const p of ['src/shared/schedule.ts', 'src/shared/view/schedules.ts', 'src/main/schedules/scheduler.ts', 'src/renderer/src/components/schedules/ScheduleRow.tsx', 'src/renderer/src/views/SchedulesView.tsx', 'src/renderer/src/components/proposals/SchedulesProposalBody.tsx', 'e2e/schedules.mjs']) {
    const r = sel(p)
    assert.equal(r.mode, 'selected', p)
    assert.ok(r.scripts.includes('schedules'), p)
  }
  assert.equal(sel('src/shared/types.ts', 'src/shared/schedule.ts').mode, 'full')
})

test('e2e helper parts map to the script that calls them', () => {
  assert.deepEqual(sel('e2e/outputs-revise.part.mjs').scripts.filter((s) => !SMOKE.includes(s)), ['outputs-notes'])
  assert.deepEqual(sel('e2e/pocket-office.mjs').scripts.filter((s) => !SMOKE.includes(s)), ['canvas'])
})

test('Factory Floor paths select factory-floor and canvas, ahead of the broad canvas rule', () => {
  // The chain is read from package.json; give it the new script even before e2e:free lists it.
  const chain = all.includes('factory-floor') ? all : [...all, 'factory-floor']
  const pick = (...changedFiles) => selectE2e({ changedFiles, allScripts: chain })
  for (const p of [
    'src/renderer/src/components/canvas/factory/FactoryScene.tsx',
    'src/renderer/src/lib/factory/layout.ts',
    'src/renderer/src/styles/factory.css',
    'src/renderer/src/assets/factory/sample-dark.png',
    'e2e/factory-floor.mjs',
  ]) {
    const r = pick(p)
    assert.equal(r.mode, 'selected', p)
    assert.deepEqual(r.scripts.filter((s) => !SMOKE.includes(s)), ['canvas', 'factory-floor'], p)
  }
  // The broad canvas rule alone still selects only canvas.
  assert.deepEqual(pick('src/renderer/src/components/canvas/CanvasPreview.tsx').scripts.filter((s) => !SMOKE.includes(s)), ['canvas'])
})

test('docs and unit tests alone select nothing (not even the smoke set)', () => {
  for (const files of [
    ['CLAUDE.md'],
    ['docs/agent-notes/platform-ci.md', 'e2e/README.md'],
    ['src/main/runtime/runManager.test.ts'],
    ['src/renderer/src/lib/foo.test.tsx', 'scripts/pack-local.test.mjs'],
  ]) {
    const r = sel(...files)
    assert.equal(r.mode, 'selected', files.join())
    assert.deepEqual(r.scripts, [], files.join())
  }
})

test('bundled reference docs select self-help, other docs do not', () => {
  assert.deepEqual(sel('docs/design/pocket-office.md').scripts.filter((s) => !SMOKE.includes(s)), ['self-help'])
  assert.deepEqual(sel('README.md').scripts.filter((s) => !SMOKE.includes(s)), ['self-help'])
  assert.deepEqual(sel('docs/agent-notes/cli-host.md').scripts, [])
})

test('the org chart benchmark and the ignore list select no e2e, not even the smoke set', () => {
  for (const files of [
    ['scripts/bench-org-chart.mjs'],
    ['scripts/lib/org-bench/score.mjs', 'scripts/lib/org-bench/scenarios.mjs', 'scripts/lib/org-bench/fixtures/sample-results.json', 'scripts/lib/org-bench/score.test.mjs'],
    ['.gitignore'],
  ]) {
    const r = sel(...files)
    assert.equal(r.mode, 'selected', files.join())
    assert.deepEqual(r.scripts, [], files.join())
  }
  // package.json (the bench:org script) is still a shared file, and the benchmark's design doc is a bundled doc: self-help only.
  assert.equal(sel('package.json', 'scripts/bench-org-chart.mjs').mode, 'full')
  assert.deepEqual(sel('docs/design/org-chart-benchmark.md').scripts.filter((s) => !SMOKE.includes(s)), ['self-help'])
})

test('docs plus code still gets the smoke set', () => {
  const r = sel('CLAUDE.md', 'src/main/repoClone.ts')
  assert.ok(SMOKE.every((s) => r.scripts.includes(s)))
})

test('a code file whose rule lists no script still runs the smoke set', () => {
  const r = sel('src/main/runtime/codexAppServer.ts')
  assert.equal(r.mode, 'selected')
  assert.deepEqual(r.scripts, all.filter((s) => SMOKE.includes(s)))
})

const loc = (changedFiles, extra = {}) => selectE2e({ changedFiles, allScripts: all, mode: 'local', ...extra })
const NOTE = /local mode: smoke set instead of the full chain; the full chain runs in CI on the PR into main/

test('local mode: a shared file next to an area file gives the area scripts plus the smoke sets, not the chain', () => {
  const r = loc(['src/shared/types.ts', 'src/main/repoClone.ts'])
  assert.equal(r.mode, 'selected')
  assert.deepEqual(r.scripts, all.filter((s) => ['clone-start', ...SMOKE, ...LOCAL_SMOKE].includes(s)))
  assert.ok(r.scripts.length < 12)
  assert.match(r.reasons.join('\n'), NOTE)
  assert.match(r.reasons.find((l) => l.startsWith('src/shared/types.ts')), NOTE)
  // CI mode (the default argument) is unchanged for the same input
  assert.equal(sel('src/shared/types.ts', 'src/main/repoClone.ts').mode, 'full')
})

test('local mode: package.json alone is the smoke set; a scripts-only change says so', () => {
  assert.deepEqual(loc(['package.json']).scripts, all.filter((s) => LOCAL_SMOKE.includes(s)))
  const r = loc(['package.json', 'e2e/team.mjs'], { packageScriptsOnly: true })
  assert.deepEqual(r.scripts, all.filter((s) => ['team', ...SMOKE, ...LOCAL_SMOKE].includes(s)))
  assert.match(r.reasons[0], /only the "scripts" block changed/)
  assert.match(r.reasons[0], NOTE)
  // package-lock.json is never narrowed by the flag
  assert.match(loc(['package-lock.json'], { packageScriptsOnly: true }).reasons[0], /dependencies or scripts changed/)
})

test('local mode: an unmapped path names the missing rule and runs the smoke set', () => {
  const r = loc(['src/renderer/src/lib/someBrandNewThing.ts'])
  assert.equal(r.mode, 'selected')
  assert.deepEqual(r.scripts, all.filter((s) => [...SMOKE, ...LOCAL_SMOKE].includes(s)))
  const text = r.reasons.join('\n')
  assert.match(text, NOTE)
  assert.match(text, /no rule maps src\/renderer\/src\/lib\/someBrandNewThing\.ts: add one to RULES/)
  assert.equal(loc(['e2e/brandNewHelper.mjs']).mode, 'selected')
})

test('local mode: an empty or unreadable diff is the smoke set with a warning', () => {
  for (const files of [[], null, undefined]) {
    const r = loc(files)
    assert.equal(r.mode, 'selected')
    assert.deepEqual(r.scripts, all.filter((s) => LOCAL_SMOKE.includes(s)))
    assert.match(r.reasons[0], /WARNING: the diff could not be read/)
  }
})

test('--full is the whole chain in both modes, and docs-only stays empty in local mode', () => {
  assert.deepEqual(parseArgs(['--full', '--local']).full, true)
  assert.equal(parseArgs(['--local']).mode, 'local')
  assert.equal(parseArgs(['--ci'], {}).mode, 'ci')
  assert.deepEqual(loc(['CLAUDE.md']).scripts, [])
})

test('mode resolution: CI environments and --ci stay strict, a plain shell is local', () => {
  assert.equal(resolveMode(undefined, {}), 'local')
  assert.equal(resolveMode(undefined, { CI: 'true' }), 'ci')
  assert.equal(resolveMode(undefined, { GITHUB_ACTIONS: 'true' }), 'ci')
  assert.equal(resolveMode(undefined, { E2E_EVENT: 'push' }), 'ci')
  assert.equal(resolveMode(undefined, { E2E_SCRIPT_TIMEOUT_MS: '5' }), 'local')
  assert.equal(resolveMode('local', { CI: 'true' }), 'local')
  assert.equal(resolveMode('ci', {}), 'ci')
})

test('CI path pinned: the ci environment plan with strict selection still returns the full chain for shared, unmapped and empty input', () => {
  const o = parseArgs(['--ci'], { E2E_EVENT: 'pull_request', E2E_BASE: 'b', E2E_HEAD: 'h' })
  const mode = resolveMode(o.mode, { E2E_EVENT: 'pull_request' })
  assert.equal(mode, 'ci')
  for (const files of [['src/shared/types.ts'], ['package.json'], ['weird/unknown.bin'], []]) {
    const r = selectE2e({ changedFiles: files, allScripts: all, mode })
    assert.equal(r.mode, 'full', files.join())
    assert.deepEqual(r.scripts, all)
  }
  assert.deepEqual(selectE2e({ changedFiles: ['src/main/repoClone.ts'], allScripts: all, mode }), sel('src/main/repoClone.ts'))
})

test('onlyScriptsDiffer compares package.json without its scripts block', () => {
  const a = JSON.stringify({ name: 'x', scripts: { a: '1' }, dependencies: { d: '1' } })
  assert.equal(onlyScriptsDiffer(a, JSON.stringify({ name: 'x', scripts: { a: '1', b: '2' }, dependencies: { d: '1' } })), true)
  assert.equal(onlyScriptsDiffer(a, JSON.stringify({ name: 'x', scripts: { a: '1' }, dependencies: { d: '2' } })), false)
  assert.equal(onlyScriptsDiffer(a, 'not json'), false)
})

test('the smoke set is in the chain', () => {
  for (const s of LOCAL_SMOKE) assert.ok(all.includes(s), s)
  for (const s of SMOKE) assert.ok(all.includes(s), s)
})

test('every script named in the table is in the chain and on disk', () => {
  for (const rule of RULES) {
    for (const s of rule.scripts) {
      assert.ok(all.includes(s), `${s} (${rule.why}) is not in e2e:free`)
      assert.ok(existsSync(join(ROOT, 'e2e', `${s}.mjs`)), `e2e/${s}.mjs does not exist`)
    }
  }
})

test('every script of the chain is reachable by at least one rule', () => {
  const reachable = new Set([...SMOKE, ...RULES.flatMap((r) => r.scripts)])
  const missing = all.filter((s) => !reachable.has(s))
  assert.deepEqual(missing, [], `no rule selects: ${missing.join(', ')}`)
})

test('every rule is well formed', () => {
  for (const r of RULES) {
    assert.ok(r.match.length > 0 && typeof r.why === 'string' && r.why.length > 0)
    if (r.kind === 'full' || r.kind === 'none') assert.deepEqual(r.scripts, [], r.why)
    else assert.ok(r.kind === undefined, r.why)
  }
})

test('git refs are validated before they reach git', () => {
  assert.equal(changedFilesBetween('--output=x', 'abc1234'), null)
  assert.equal(changedFilesBetween('abc1234; rm -rf /', 'abc1234'), null)
  assert.equal(changedFilesBetween('0'.repeat(40), 'abc1234'), null)
  assert.equal(changedFilesBetween(undefined, undefined), null)
  assert.equal(changedFilesBetween('deadbeefdeadbeefdeadbeefdeadbeefdeadbeef', 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef0'), null)
})

test('--ci maps the E2E_* environment to a plan', () => {
  const sha = 'abcdef1234567890abcdef1234567890abcdef12'
  assert.deepEqual(ciPlan({ E2E_FULL: 'true', E2E_EVENT: 'push', E2E_LAST_GREEN: sha }), { full: true })
  assert.deepEqual(ciPlan({ E2E_FULL: 'false', E2E_EVENT: 'push', E2E_LAST_GREEN: 'g', E2E_BASE: 'b', E2E_HEAD: 'h' }), { full: false, range: 'two', base: 'g', head: 'h' })
  assert.deepEqual(ciPlan({ E2E_FULL: 'false', E2E_EVENT: 'pull_request', E2E_LAST_GREEN: 'g', E2E_BASE: 'b', E2E_HEAD: 'h' }), { full: false, range: 'three', base: 'b', head: 'h' })
  // missing values stay undefined; changedFilesBetween then returns null, which is the full chain
  const o = parseArgs(['--ci', '--run'], { E2E_EVENT: 'push' })
  assert.equal(o.range, 'two')
  assert.equal(o.run, true)
  assert.equal(changedFilesBetween(o.base, o.head), null)
  assert.equal(parseArgs(['--ci'], { E2E_FULL: 'true' }).full, true)
  // anything but the exact string "true" is not full
  assert.equal(ciPlan({ E2E_FULL: 'TRUE' }).full, false)
})

test('arguments', () => {
  assert.deepEqual(parseArgs(['--base', 'a', '--head', 'b', '--run']), { base: 'a', head: 'b', range: 'three', full: false, run: true, print: false })
  assert.equal(parseArgs(['--range', 'two']).range, 'two')
  assert.throws(() => parseArgs(['--range', 'four']))
  assert.equal(parseArgs(['--full']).full, true)
  assert.throws(() => parseArgs(['--bogus']))
})

test('a push base that is not an ancestor, or not fetched, gives null (full)', () => {
  // a sha that is not in this repository at all
  assert.equal(changedFilesBetween('1234567890abcdef1234567890abcdef12345678', 'abcdef1234567890abcdef1234567890abcdef12', ROOT, 'two'), null)
})

test('two-dot range: ancestor base works, swapped (non-ancestor) order gives null (full)', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { execFileSync } = await import('node:child_process')
  const dir = mkdtempSync(join(tmpdir(), 'e2e-select-git-'))
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  const git = (...a) => execFileSync('git', a, { cwd: dir, env, encoding: 'utf8' }).trim()
  git('init', '-q')
  writeFileSync(join(dir, 'a.txt'), '1')
  git('add', '.')
  git('commit', '-q', '-m', 'one')
  const first = git('rev-parse', 'HEAD')
  writeFileSync(join(dir, 'b.txt'), '2')
  git('add', '.')
  git('commit', '-q', '-m', 'two')
  const second = git('rev-parse', 'HEAD')
  assert.deepEqual(changedFilesBetween(first, second, dir, 'two'), ['b.txt'])
  assert.equal(changedFilesBetween(second, first, dir, 'two'), null)
})

test('the selector still runs when started through a symlinked directory', async () => {
  const { mkdtempSync, symlinkSync, writeFileSync, mkdirSync, copyFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { spawnSync } = await import('node:child_process')
  const real = mkdtempSync(join(tmpdir(), 'e2e-select-real-'))
  mkdirSync(join(real, 'scripts'))
  copyFileSync(join(ROOT, 'scripts', 'e2e-select.mjs'), join(real, 'scripts', 'e2e-select.mjs'))
  writeFileSync(join(real, 'package.json'), JSON.stringify({ scripts: { 'e2e:free': 'node e2e/a.mjs && node e2e/b.mjs' } }))
  const link = join(mkdtempSync(join(tmpdir(), 'e2e-select-link-')), 'linked')
  try {
    symlinkSync(real, link, 'junction')
  } catch {
    return // symlink creation refused on this platform (Windows without rights)
  }
  const r = spawnSync(process.execPath, [join(link, 'scripts', 'e2e-select.mjs'), '--full', '--print'], { encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /e2e selection: full, 2 of 2 scripts/)
})

test('the chain parser is strict and the real chain parses', () => {
  assert.throws(() => parseChain({ scripts: { 'e2e:free': 'node e2e/a.mjs && FOO=1 node e2e/b.mjs' } }), /not "node e2e/)
  assert.throws(() => parseChain({ scripts: { 'e2e:free': 'node e2e/a.mjs && npm test' } }))
  assert.throws(() => parseChain({ scripts: { 'e2e:free': 'node e2e/a.mjs || node e2e/b.mjs' } }))
  assert.throws(() => parseChain({ scripts: { 'e2e:free': 'node e2e/a.mjs && node e2e/b.mjs --flag' } }))
  assert.deepEqual(parseChain({ scripts: { 'e2e:free': 'node e2e/a.mjs&&node e2e/b.mjs' } }), ['a', 'b'])
  assert.deepEqual(parseChain({ scripts: {} }), [])
})

test('the CLI exits non-zero on an empty chain', async () => {
  const { mkdtempSync, writeFileSync, mkdirSync, copyFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { spawnSync } = await import('node:child_process')
  const dir = mkdtempSync(join(tmpdir(), 'e2e-select-'))
  mkdirSync(join(dir, 'scripts'))
  copyFileSync(join(ROOT, 'scripts', 'e2e-select.mjs'), join(dir, 'scripts', 'e2e-select.mjs'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { 'e2e:free': '' } }))
  const r = spawnSync(process.execPath, [join(dir, 'scripts', 'e2e-select.mjs'), '--full'], { encoding: 'utf8' })
  assert.equal(r.status, 2)
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { 'e2e:free': 'node e2e/a.mjs && echo hi' } }))
  assert.equal(spawnSync(process.execPath, [join(dir, 'scripts', 'e2e-select.mjs'), '--full'], { encoding: 'utf8' }).status, 2)
})

test('scriptTimeoutMs gives factory-floor more room, keeps the default elsewhere and honours the override', () => {
  assert.equal(scriptTimeoutMs('layout', {}), SCRIPT_TIMEOUT_MS)
  assert.ok(scriptTimeoutMs('factory-floor', {}) > SCRIPT_TIMEOUT_MS)
  assert.equal(scriptTimeoutMs('factory-floor', { E2E_SCRIPT_TIMEOUT_MS: '2000' }), 2000)
  assert.equal(scriptTimeoutMs('layout', { E2E_SCRIPT_TIMEOUT_MS: '2000' }), 2000)
  assert.equal(scriptTimeoutMs('layout', { E2E_SCRIPT_TIMEOUT_MS: 'x' }), SCRIPT_TIMEOUT_MS)
})

test('runScripts keeps going after a failure and lists every failed script', async () => {
  const lines = []
  const out = { log: (m) => lines.push(m), error: (m) => lines.push(m) }
  const ran = []
  const codes = { a: { code: 0 }, b: { code: 3 }, c: { code: 0 }, d: { code: 1, timedOut: true }, e: { code: 0 } }
  const failed = await runScripts(['a', 'b', 'c', 'd', 'e'], async (name) => (ran.push(name), codes[name]), out)
  assert.deepEqual(ran, ['a', 'b', 'c', 'd', 'e'], 'a failing script does not stop the chain')
  assert.deepEqual(failed, [{ name: 'b', code: 3, timedOut: false }, { name: 'd', code: 1, timedOut: true }])
  const text = lines.join('\n')
  assert.match(text, /e2e\/b\.mjs failed with exit code 3/)
  assert.match(text, /e2e summary: 2 of 5 scripts failed/)
  assert.match(text, /FAILED b: exit code 3/)
  assert.match(text, /FAILED d: timed out/)
  assert.doesNotMatch(text, /FAILED (a|c|e)\b/)
  // A runner that throws is a failure of that script, not of the chain.
  const thrown = await runScripts(['x', 'y'], async (name) => { if (name === 'x') throw new Error('spawn failed'); return { code: 0 } }, out)
  assert.deepEqual(thrown, [{ name: 'x', code: 1, timedOut: false }])
  assert.deepEqual(await runScripts(['p'], async () => ({ code: 0 }), out), [])
})

test('--run runs every script, ends a hung one at its limit, and exits 1 when any failed', async () => {
  const { mkdtempSync, writeFileSync, mkdirSync, copyFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { spawnSync } = await import('node:child_process')
  const dir = mkdtempSync(join(tmpdir(), 'e2e-select-run-'))
  try {
    mkdirSync(join(dir, 'scripts'))
    mkdirSync(join(dir, 'e2e'))
    copyFileSync(join(ROOT, 'scripts', 'e2e-select.mjs'), join(dir, 'scripts', 'e2e-select.mjs'))
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { 'e2e:free': 'node e2e/ok1.mjs && node e2e/bad.mjs && node e2e/hang.mjs && node e2e/ok2.mjs' } }))
    writeFileSync(join(dir, 'e2e', 'ok1.mjs'), "console.log('RAN ok1')\n")
    writeFileSync(join(dir, 'e2e', 'bad.mjs'), "console.log('RAN bad')\nprocess.exit(3)\n")
    writeFileSync(join(dir, 'e2e', 'hang.mjs'), "console.log('RAN hang')\nsetInterval(() => {}, 1000)\n")
    writeFileSync(join(dir, 'e2e', 'ok2.mjs'), "console.log('RAN ok2')\n")
    const r = spawnSync(process.execPath, [join(dir, 'scripts', 'e2e-select.mjs'), '--full', '--run'], { encoding: 'utf8', env: { ...process.env, E2E_SCRIPT_TIMEOUT_MS: '2000' }, timeout: 60_000 })
    assert.equal(r.status, 1)
    for (const name of ['ok1', 'bad', 'hang', 'ok2']) assert.match(r.stdout, new RegExp(`RAN ${name}`), `${name} ran`)
    assert.match(r.stderr, /e2e\/bad\.mjs failed with exit code 3/)
    assert.match(r.stderr, /e2e\/hang\.mjs timed out/)
    assert.match(r.stderr, /e2e summary: 2 of 4 scripts failed/)
    assert.match(r.stderr, /FAILED bad: exit code 3/)
    assert.match(r.stderr, /FAILED hang: timed out/)
    // All passing: exit 0.
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { 'e2e:free': 'node e2e/ok1.mjs && node e2e/ok2.mjs' } }))
    const ok = spawnSync(process.execPath, [join(dir, 'scripts', 'e2e-select.mjs'), '--full', '--run'], { encoding: 'utf8', timeout: 60_000 })
    assert.equal(ok.status, 0)
    assert.match(ok.stdout, /e2e summary: all 2 scripts passed/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('file names cannot forge log lines', () => {
  const evil = 'src/x\n::warning::pwned\u001b[31m.ts'
  const r = sel(evil)
  const text = r.reasons.join('\n')
  assert.equal(text.split('\n').length, r.reasons.length)
  assert.ok(!/[\u0000-\u0009\u000b-\u001f]/.test(text))
  assert.match(text, /\\n::warning::pwned\\u001b/)
  assert.ok(!r.reasons.some((l) => l.startsWith('::')))
})

test('dropped and split narrow rules now fall through to full', () => {
  assert.equal(sel('src/renderer/src/lib/roleConnection.ts').mode, 'full')
  assert.equal(sel('src/renderer/src/lib/assistantModels.ts').mode, 'full')
  assert.equal(sel('src/renderer/src/lib/connectionLabel.ts').mode, 'full')
  assert.equal(sel('src/renderer/src/lib/roleNewThing.ts').mode, 'full')
  assert.ok(sel('src/renderer/src/lib/roleOps.ts').scripts.includes('team'))
  assert.ok(sel('src/main/runtime/codexBinary.ts').scripts.includes('connections'))
})

test('the rows and panel that mount the device sign-in control select connectors-device too', () => {
  for (const f of ['McpLibrarySection.tsx', 'McpSection.tsx', 'TestResultPanel.tsx', 'McpAuth.tsx', 'DeviceSignIn.tsx']) {
    const r = sel(`src/renderer/src/components/mcp/${f}`)
    assert.equal(r.mode, 'selected', f)
    assert.ok(r.scripts.includes('connectors-device') && r.scripts.includes('connectors'), f)
  }
  assert.ok(sel('src/renderer/src/components/ui/ExtLink.tsx').scripts.includes('connectors-device'))
})

test('no literal path in the table is shadowed by an earlier rule', () => {
  const isGlob = (p) => /[*{]/.test(p)
  for (const [i, rule] of RULES.entries()) {
    for (const p of rule.match.filter((m) => !isGlob(m))) {
      const first = RULES.findIndex((r) => r.match.some((m) => globToRegExp(m).test(p)))
      assert.equal(first, i, `${p} (${rule.why}) is matched first by rule ${first}: ${RULES[first]?.why}`)
    }
  }
})
