/**
 * The read-only commands beside another orgai (cli-standalone-default.md 4.3): each one answers from the saved files
 * with the snapshot line, and none of them connects, starts a host or writes anything (no socket hello, no store
 * construction, no migration). Run through the command functions with a context whose connect and startInproc fail.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PRODUCT_MARKER_FILE, writeProductMarker } from '../main/store/productMarker'
import type { Project, RunRecord, RunSummary } from '../shared/types'
import { withSeedHost } from './testing/seedHost'
import { CLI_READ_ALLOWLIST, CLI_READ_GLOBAL_OPTIONS, CLI_VERSION_HELP_WORDS, cliReadArgsAllowed, type CliReadCommand } from '../main/runtime/selfControlGate'
import { GLOBAL_FLAGS, findCommand } from './commandTable'
import { splitGlobalFlags } from './flags'
import { main, ROUTES } from './index'
import { SNAPSHOT_NOTE } from './ownedMessage'
import { runCompletions } from './commands/completions'
import { runDoctor } from './commands/doctor'
import { runProjects } from './commands/projects'
import { runRuns } from './commands/runs'
import { runSecrets } from './commands/secrets'
import { runStatus } from './commands/status'
import { runUsage } from './commands/usage'
import { fakeContext, project, record, summary } from './testing/fakeContext'
import { CliError, EXIT } from './types'

const p1 = project('p1', '/work/app', { name: 'App' })
const runs = [summary('run_one111', { startedAt: 1000, title: 'First', projectId: 'p1' })]
const records = { run_one111: record(runs[0]) }

/** Every file under a folder with its size and mtime: a write, a new file or a migration changes it. */
function listing(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      const path = join(d, name)
      const st = statSync(path)
      out.push(`${path}:${st.isDirectory() ? 'dir' : `${st.size}:${st.mtimeMs}`}`)
      if (st.isDirectory()) walk(path)
    }
  }
  walk(dir)
  return out
}

describe('read-only commands beside a live owner', () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'orgai-matrix-'))
  const dataDir = join(userDataDir, 'data')
  mkdirSync(dataDir, { recursive: true })
  writeProductMarker(dataDir, 'orgai-cli')
  writeFileSync(join(dataDir, 'projects.json'), '{}')

  const cases: [string, (c: ReturnType<typeof fakeContext>['ctx']) => Promise<number>, boolean][] = [
    ['status', (c) => runStatus(c, []), true],
    ['runs list', (c) => runRuns(c, ['list']), true],
    ['runs show', (c) => runRuns(c, ['show', 'R1']), true],
    ['projects list', (c) => runProjects(c, ['list']), true],
    ['projects show', (c) => runProjects(c, ['show']), true],
    ['usage show', (c) => runUsage(c, ['show']), true],
    ['secrets status', (c) => runSecrets(c, ['status']), true],
    ['doctor', (c) => runDoctor(c, []), false],
    ['completions', (c) => runCompletions(c, ['bash']), false]
  ]

  for (const [name, call, notes] of cases) {
    it(`${name}: no connect, no host, no write${notes ? ', and the snapshot line' : ''}`, async () => {
      const f = fakeContext({
        cwd: '/work/app',
        // Real folders: doctor's run-dir check reads POSIX mode bits unless the platform is win32.
        platform: process.platform,
        paths: { userDataDir, dataDir },
        store: { projects: [p1], runs, records, hostState: 'ready', daemon: { pid: 4242, ownerCwd: '/work/other', state: 'ready', startedAt: 1, appVersion: '9.9' } as never }
      })
      const before = listing(userDataDir)
      const code = await call(f.ctx)
      expect(code).toBe(EXIT.ok)
      expect(f.connectCalls).toEqual([])
      expect(f.inprocCalls).toEqual([])
      expect(listing(userDataDir)).toEqual(before)
      if (notes) expect(f.err()).toContain(SNAPSHOT_NOTE)
    })
  }

  it('usage show counts the saved runs of the project', async () => {
    const f = fakeContext({ cwd: '/work/app', globals: { outputFormat: 'json' }, paths: { userDataDir, dataDir }, store: { projects: [p1], runs, hostState: 'ready' } })
    await runUsage(f.ctx, ['show'])
    expect(JSON.parse(f.out())).toMatchObject({ project: { id: 'p1' }, runs: 1 })
  })

  it('secrets status reads vault.json metadata only', async () => {
    const f = fakeContext({ globals: { outputFormat: 'json' }, paths: { userDataDir, dataDir }, store: { hostState: 'ready' } })
    await runSecrets(f.ctx, ['status'])
    const j = JSON.parse(f.out())
    expect(j.snapshot).toBe(true)
    expect(j.checks.map((c: { id: string }) => c.id)).toContain('vault')
  })

  describe('another orgai takes the folder between the owner check and the host start', () => {
    /** First readStore says stopped, later ones ready; starting a host fails like a lost race (exit 6). */
    const racing = (args: Parameters<typeof fakeContext>[0] = {}) => {
      const f = fakeContext({
        cwd: '/work/app',
        globals: { outputFormat: 'json' },
        paths: { userDataDir, dataDir },
        store: { projects: [p1], runs, records, hostState: 'ready' },
        inproc: () => {
          throw new CliError('orgai is already running. Use that one, or quit it first.', EXIT.hostBusy)
        },
        ...args
      })
      const read = f.ctx.readStore
      let n = 0
      f.ctx.readStore = async () => ({ ...(await read()), hostState: n++ === 0 ? 'stopped' : 'ready' })
      return f
    }

    it('usage show falls back to the saved files instead of exit 6', async () => {
      const f = racing()
      expect(await runUsage(f.ctx, ['show'])).toBe(EXIT.ok)
      expect(JSON.parse(f.out())).toMatchObject({ project: { id: 'p1' }, runs: 1 })
    })

    it('secrets status falls back to the saved files with a stable JSON shape', async () => {
      const f = racing()
      expect(await runSecrets(f.ctx, ['status'])).toBe(EXIT.ok)
      const j = JSON.parse(f.out())
      expect(j).toMatchObject({ secrets: null, snapshot: true })
      expect(j.checks.find((c: { id: string }) => c.id === 'vault').detail).not.toContain('no host is running')
    })
  })
})

/**
 * The agents' read allowlist (selfControlGate.ts CLI_READ_ALLOWLIST, owner decision 2026-12-03) must stay read-only:
 * every listed command and option, run through its real command function, answers from the saved files with no connect,
 * no in-process host and no write, beside a live owner and with none. A listed command that starts a host or writes, or
 * an option that the command table drops or turns into a value flag, fails here (the unsafe direction of drift).
 */
describe('the agent read allowlist stays read-only (selfControlGate CLI_READ_ALLOWLIST)', () => {
  const userDataDir = mkdtempSync(join(tmpdir(), 'orgai-allow-'))
  const dataDir = join(userDataDir, 'data')
  mkdirSync(dataDir, { recursive: true })
  writeProductMarker(dataDir, 'orgai-cli')
  writeFileSync(join(dataDir, 'projects.json'), '{}')

  // A sample per value kind; a new kind without one fails the variants below.
  const SAMPLE: Record<string, string> = { count: '2', word: 'idle', tail: '2', tag: 'R1' }
  const POSITIONAL: Record<string, string[]> = { 'runs show': ['R1'] }

  /** Each command alone, with each of its options, with all of them and with the global options. */
  function variants(c: CliReadCommand): string[][] {
    const pos = POSITIONAL[c.path.join(' ')] ?? []
    const optionWords = (table: Readonly<Record<string, string>>, name: string): string[] => {
      const kind = table[name]
      if (kind === 'flag') return [name]
      expect(SAMPLE[kind], `sample for ${kind}`).toBeDefined()
      return [name, SAMPLE[kind]]
    }
    const opts = Object.keys(c.options)
    const out: string[][] = [[...c.path, ...pos]]
    for (const o of opts) out.push([...c.path, ...pos, ...optionWords(c.options, o)])
    // `-n` and `--limit` are one flag: the CLI refuses it twice, so "all" keeps only the first of an alias pair.
    const seen = new Set<string>()
    const all: string[] = []
    for (const o of opts) {
      const entry = findCommand(c.path[0])!
      const flag = o.startsWith('--') ? o.slice(2) : entry.flags.find((f) => f.short === o.slice(1))?.name
      if (!flag || seen.has(flag)) continue
      seen.add(flag)
      all.push(...optionWords(c.options, o))
    }
    out.push([...c.path, ...pos, ...all])
    const globals = Object.keys(CLI_READ_GLOBAL_OPTIONS).flatMap((g) => optionWords(CLI_READ_GLOBAL_OPTIONS, g))
    out.push([...globals, ...c.path, ...pos])
    return out
  }

  it('names only available commands and existing options of the same shape', () => {
    for (const c of CLI_READ_ALLOWLIST) {
      // Every positional kind has a sample, and the sample is one the allowlist accepts.
      if (c.maxPositionals > 0) expect(cliReadArgsAllowed([...c.path, SAMPLE[c.positional!]]), c.path.join(' ')).toBe(true)
      const entry = findCommand(c.path[0])
      expect(entry?.available, c.path.join(' ')).toBe(true)
      if (c.path.length > 1) expect(entry!.subcommands).toContain(c.path[1])
      expect(c.path.length).toBeLessThanOrEqual(2)
      for (const [opt, kind] of Object.entries(c.options)) {
        const flag = opt.startsWith('--') ? entry!.flags.find((f) => f.name === opt.slice(2)) : entry!.flags.find((f) => f.short === opt.slice(1))
        expect(flag, `${c.path.join(' ')} ${opt}`).toBeDefined()
        expect(flag!.takesValue, `${c.path.join(' ')} ${opt}`).toBe(kind !== 'flag')
      }
    }
    for (const [opt, kind] of Object.entries(CLI_READ_GLOBAL_OPTIONS)) {
      const flag = GLOBAL_FLAGS.find((f) => f.name === opt.slice(2))
      expect(flag, opt).toBeDefined()
      expect(flag!.takesValue, opt).toBe(kind !== 'flag')
      // Never a data folder, socket, host, config file or secret source.
      expect(['data-dir', 'secret-env', 'output-format', 'host']).not.toContain(flag!.name)
    }
  })

  for (const hostState of ['ready', 'stopped'] as const) {
    for (const c of CLI_READ_ALLOWLIST) {
      for (const argv of variants(c)) {
        it(`orgai ${argv.join(' ')} (${hostState === 'ready' ? 'beside a live owner' : 'no orgai running'}): no connect, no host, no write`, async () => {
          expect(cliReadArgsAllowed(argv)).toBe(true)
          const { globals, rest } = splitGlobalFlags(argv)
          const f = fakeContext({
            cwd: '/work/app',
            globals,
            platform: process.platform,
            paths: { userDataDir, dataDir },
            store: {
              projects: [p1],
              runs,
              records,
              hostState,
              ...(hostState === 'ready' ? { daemon: { pid: 4242, ownerCwd: '/work/other', state: 'ready', startedAt: 1, appVersion: '9.9' } as never } : {})
            },
            inproc: () => {
              throw new Error('a read command started a host')
            }
          })
          const before = listing(userDataDir)
          const code = await ROUTES[rest[0]](f.ctx, rest.slice(1))
          expect(code).toBe(EXIT.ok)
          expect(f.connectCalls).toEqual([])
          expect(f.inprocCalls).toEqual([])
          expect(listing(userDataDir)).toEqual(before)
        })
      }
    }
  }

  /**
   * Review L2 (2026-12): every allowed form through the real entry (main(): global flags, context, folder check, the
   * command), on a real data folder a mock in-process host seeded and left (no tokens, no Electron), from inside the
   * project folder. A listing of the whole data root (sizes and times) before and after each command must match: the
   * commands write nothing. On a data root that does not exist yet, the only thing that may appear is the product marker
   * (checkCliFolder) and the folder holding it.
   */
  describe('through main() on a real data folder (review L2)', () => {
    const allowedArgv = (): string[][] => {
      const out: string[][] = [...CLI_VERSION_HELP_WORDS.filter((w) => w !== '-v').map((w) => [w]), ['help', 'runs'], ['help', 'runs', 'show']]
      for (const c of CLI_READ_ALLOWLIST) out.push(...variants(c))
      return out
    }
    const run = async (argv: string[], env: NodeJS.ProcessEnv, cwd: string): Promise<{ code: number; out: string; err: string }> => {
      let out = ''
      let err = ''
      const code = await main(argv, {
        env,
        cwd,
        platform: process.platform,
        io: { stdout: { write: (s: string) => ((out += s), true), isTTY: false }, stderr: { write: (s: string) => ((err += s), true) }, stdinIsTTY: false }
      })
      return { code, out, err }
    }

    it('reads a seeded folder and changes nothing in it', { timeout: 120_000 }, async () => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'orgai-allow-main-')))
      const projectDir = join(root, 'project')
      mkdirSync(projectDir)
      writeProductMarker(root, 'orgai-cli')
      await withSeedHost(root, async (seed) => {
        const p = await seed.call<Project>('projects:create', [{ name: 'Allow project', path: projectDir, brief: '', mock: true }])
        const r = await seed.call<RunSummary>('runs:start', [{ projectId: p.id, prompt: 'Seeded for the allowlist', team: 'single' }])
        const deadline = Date.now() + 30_000
        while ((await seed.call<RunRecord | null>('runs:get', [r.id]))?.summary.status !== 'idle' && Date.now() < deadline) await new Promise((res) => setTimeout(res, 100))
        await seed.call('runs:stop', [r.id])
        while ((await seed.call<RunRecord | null>('runs:get', [r.id]))?.summary.status !== 'finished' && Date.now() < deadline) await new Promise((res) => setTimeout(res, 100))
      })
      const env: NodeJS.ProcessEnv = { ...process.env, ORGAI_CLI_DATA_DIR: root }
      delete env.ORGAI_MOCK
      const seen: string[] = []
      for (const argv of allowedArgv()) {
        const before = listing(root)
        const res = await run(argv, env, projectDir)
        expect(res.code, `${argv.join(' ')}: ${res.err}`).toBe(EXIT.ok)
        expect(listing(root), argv.join(' ')).toEqual(before)
        seen.push(res.out)
      }
      // It read the seeded data (not an empty folder): the run and the project are in the answers.
      expect(seen.join('\n')).toContain('Seeded for the allowlist')
      expect(seen.join('\n')).toContain('Allow project')
      rmSync(root, { recursive: true, force: true })
    })

    it('on a data root that does not exist yet adds only the product marker', async () => {
      let marked = 0
      for (const argv of allowedArgv()) {
        const parent = realpathSync(mkdtempSync(join(tmpdir(), 'orgai-allow-fresh-')))
        const root = join(parent, 'cli-data')
        const cwd = mkdtempSync(join(tmpdir(), 'orgai-allow-cwd-'))
        const res = await run(argv, { ...process.env, ORGAI_CLI_DATA_DIR: root }, cwd)
        // Reads of a project fail as usage errors (no project here); version and help succeed.
        expect([EXIT.ok, EXIT.usage], `${argv.join(' ')}: ${res.err}`).toContain(res.code)
        const added = existsSync(root) ? listing(parent).map((l) => l.replace(/:(?:dir|\d+:[\d.]+)$/, '').slice(parent.length + 1)) : []
        for (const entry of added) expect(['cli-data', join('cli-data', PRODUCT_MARKER_FILE)], `${argv.join(' ')} added ${entry}`).toContain(entry)
        if (added.length) marked++
        rmSync(parent, { recursive: true, force: true })
        rmSync(cwd, { recursive: true, force: true })
      }
      // The folder check ran for the project reads (the marker appeared), so the listing above saw a real start.
      expect(marked).toBeGreaterThan(0)
    })
  })

  it('answers version and help before any data folder is opened', async () => {
    const missing = join(mkdtempSync(join(tmpdir(), 'orgai-allow-none-')), 'never')
    const argvs = [
      ...CLI_VERSION_HELP_WORDS.map((w) => [w]),
      ['help', 'runs'],
      ['help', 'runs', 'show'],
      ...CLI_READ_ALLOWLIST.map((c) => [...c.path, '--help'])
    ]
    for (const argv of argvs) {
      expect(cliReadArgsAllowed(argv), argv.join(' ')).toBe(true)
      let out = ''
      const code = await main(argv, {
        env: { ORGAI_CLI_DATA_DIR: missing },
        cwd: tmpdir(),
        platform: process.platform,
        io: { stdout: { write: (s: string) => ((out += s), true), isTTY: false }, stderr: { write: () => true }, stdinIsTTY: false }
      })
      // `-v` is no version flag: a usage error, still before any folder.
      expect(code, argv.join(' ')).toBe(argv[0] === '-v' ? EXIT.usage : EXIT.ok)
      if (argv[0] !== '-v') expect(out.length, argv.join(' ')).toBeGreaterThan(0)
      expect(existsSync(missing), argv.join(' ')).toBe(false)
    }
  })
})
