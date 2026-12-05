import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PermissionMode, RunEvent } from '@shared/types'
import { MockAdapter, type MockSession } from './mock'
import {
  SELF_CONTROL_CLI_DENIAL_MESSAGE,
  SELF_CONTROL_CLI_READS_DENIAL_MESSAGE,
  SELF_CONTROL_DENIAL_MESSAGE,
  SELF_CONTROL_REFUSAL_TEXT,
  SELF_CONTROL_UNCHECKED_MESSAGE,
  controlProtectedPaths
} from './selfControlGate'
import { fakeCtx, project, runSummary } from './testHelpers'
import { selfControlText } from './prompts'
import type { RuntimeContext } from './types'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const waitFor = async (cond: () => boolean): Promise<void> => {
  for (let i = 0; i < 300 && !cond(); i++) await new Promise((r) => setTimeout(r, 10))
}

const results = (events: RunEvent[]) => events.flatMap((e) => (e.type === 'transcript' && e.entry.block.kind === 'tool_result' ? [e.entry.block] : []))
const rows = (events: RunEvent[]) =>
  events.filter((e) => e.type === 'transcript' && e.entry.block.kind === 'system' && e.entry.block.text === SELF_CONTROL_REFUSAL_TEXT && e.entry.source === 'harness')

describe('MockSession self-control gate', () => {
  for (const mode of ['bypassPermissions', 'acceptEdits'] as const satisfies readonly PermissionMode[]) {
    it(`refuses the orgai command and control files through the tool path under ${mode}`, async () => {
      const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-mock-self-')))
      dirs.push(base)
      const repo = join(base, 'repo')
      const data = join(base, 'data')
      mkdirSync(repo)
      mkdirSync(join(data, 'run'), { recursive: true })
      const ctx = fakeCtx({
        project: project({ path: repo, permissionMode: mode }),
        autoContinue: false,
        allowedRules: () => ['Bash(*)', 'Read', 'Edit'],
        controlProtectedPaths: () => controlProtectedPaths(data)
      })
      const session = (await new MockAdapter({
        script: {
          delayMs: 0,
          work: [
            { type: 'tool', name: 'Bash', input: { command: 'orgai daemon stop' }, ask: true, result: 'stopped' },
            { type: 'tool', name: 'Read', input: { file_path: join(data, 'run', 'daemon.secret') }, result: 'secret' },
            { type: 'tool', name: 'Write', input: { file_path: join(data, 'secrets.json'), content: '{}' }, ask: true, result: 'written' },
            { type: 'tool', name: 'Bash', input: { command: 'npm test' }, result: 'tests ok' },
            { type: 'text', text: 'All done.' }
          ]
        }
      }).start(ctx)) as MockSession
      await waitFor(() => results(ctx.events).some((r) => r.content === 'tests ok'))
      await session.stop()
      await session.finished
      const out = results(ctx.events)
      // fakeCtx's run is a stored code project's work run: the orgai read allowance is on, so `orgai daemon stop` gets
      // the allowance's refusal text.
      const denied = out.filter((r) => r.content === SELF_CONTROL_DENIAL_MESSAGE || r.content === SELF_CONTROL_CLI_READS_DENIAL_MESSAGE)
      expect(denied).toHaveLength(3)
      expect(denied.every((r) => r.isError)).toBe(true)
      expect(out.some((r) => r.content === 'stopped' || r.content === 'secret' || r.content === 'written')).toBe(false)
      expect(out.find((r) => r.content === 'tests ok')?.isError).toBe(false)
      expect(rows(ctx.events)).toHaveLength(3)
      expect(ctx.requestPermission).not.toHaveBeenCalledWith(expect.objectContaining({ toolName: 'Write' }))
      expect(ctx.requestPermission).not.toHaveBeenCalledWith(expect.objectContaining({ input: { command: 'orgai daemon stop' } }))
      expect(ctx.events.filter((e) => e.type === 'log' && e.level === 'warn' && e.message.includes('OrgAI control files or the orgai command'))).toHaveLength(3)
    })
  }

  it('refuses shell commands unchecked when the protected paths are unavailable; file tools go on (review M2)', async () => {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-mock-self-')))
    dirs.push(base)
    const repo = join(base, 'repo')
    mkdirSync(repo)
    const ctx = fakeCtx({
      project: project({ path: repo, permissionMode: 'bypassPermissions' }),
      autoContinue: false,
      allowedRules: () => ['Bash(*)', 'Read'],
      controlProtectedPaths: () => []
    })
    const session = (await new MockAdapter({
      script: {
        delayMs: 0,
        work: [
          { type: 'tool', name: 'Bash', input: { command: 'ls' }, result: 'listing' },
          { type: 'tool', name: 'Read', input: { file_path: join(repo, 'README.md') }, result: 'readme' },
          { type: 'text', text: 'All done.' }
        ]
      }
    }).start(ctx)) as MockSession
    await waitFor(() => results(ctx.events).some((r) => r.content === 'readme'))
    await session.stop()
    await session.finished
    const out = results(ctx.events)
    expect(out.find((r) => r.content === SELF_CONTROL_UNCHECKED_MESSAGE)?.isError).toBe(true)
    expect(out.some((r) => r.content === 'listing')).toBe(false)
    expect(out.find((r) => r.content === 'readme')?.isError).toBe(false)
    expect(ctx.events.filter((e) => e.type === 'log' && e.message.includes('control paths are unavailable'))).toHaveLength(1)
  })
})

describe('MockSession orgai read allowance opt-in (cliReadsAllowedForRun)', () => {
  const reads = ['orgai runs list', 'orgai --version']
  const denied = ['orgai runs stop R1', 'orgai status', 'orgai runs list --all-projects', 'if true; then orgai runs stop R1; fi', 'npx orgai runs list']

  /** Runs each command as a tool step (result `ran: <command>`) under `allowedRules` covering them, then stops. */
  async function play(over: Partial<RuntimeContext> = {}, projectOver: Parameters<typeof project>[0] = {}) {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-mock-self-')))
    dirs.push(base)
    const repo = join(base, 'repo')
    const data = join(base, 'data')
    mkdirSync(repo)
    mkdirSync(join(data, 'run'), { recursive: true })
    const ctx = fakeCtx({
      project: project({ path: repo, permissionMode: 'default', ...projectOver }),
      autoContinue: false,
      allowedRules: () => ['Bash(orgai:*)'],
      controlProtectedPaths: () => controlProtectedPaths(data),
      ...over
    })
    const session = (await new MockAdapter({
      script: {
        delayMs: 0,
        work: [...reads, ...denied].map((command) => ({ type: 'tool' as const, name: 'Bash', input: { command }, result: `ran: ${command}` })).concat([{ type: 'tool', name: 'Bash', input: { command: 'npm test' }, result: 'tests ok' }])
      }
    }).start(ctx)) as MockSession
    await waitFor(() => results(ctx.events).some((r) => r.content === 'tests ok'))
    const prompt = session.rolePromptFor(ctx.roles.find((r) => r.reportsTo === null)!)
    await session.stop()
    await session.finished
    return { out: results(ctx.events), prompt }
  }

  it('a stored code project run: the plain read forms are not denied by the gate (the step runs), the rest are, and the prompt names the reads', async () => {
    const { out, prompt } = await play()
    for (const command of reads) expect(out.find((r) => r.content === `ran: ${command}`)?.isError, command).toBe(false)
    for (const command of denied) expect(out.some((r) => r.content === `ran: ${command}`), command).toBe(false)
    expect(out.filter((r) => r.content === SELF_CONTROL_CLI_READS_DENIAL_MESSAGE || r.content === SELF_CONTROL_CLI_DENIAL_MESSAGE)).toHaveLength(denied.length)
    expect(prompt).toContain(selfControlText(true))
  })

  for (const [label, over, projectOver] of [
    ['a quick (Chat) run', { run: runSummary({ quick: { folder: '/x', team: 'single', allowEdits: false, gitRepo: false } }) }, {}],
    ['an engagement project', {}, { kind: 'engagement' as const }],
    ['a project whose folder config is untrusted', {}, { folderConfigTrust: { state: 'untrusted' as const } }]
  ] as const) {
    it(`${label}: every orgai command is denied and the prompt carries the no-reads sentence`, async () => {
      const { out, prompt } = await play(over, projectOver)
      for (const command of [...reads, ...denied]) expect(out.some((r) => r.content === `ran: ${command}`), command).toBe(false)
      expect(out.filter((r) => r.content === SELF_CONTROL_CLI_DENIAL_MESSAGE)).toHaveLength(reads.length + denied.length)
      expect(prompt).toContain(selfControlText(false))
    })
  }

  it('a setup-like run (setup, MCP or Skill assistant) on a stored code project never gets the allowance', async () => {
    for (const kind of ['work', 'setup', 'mcp-assist', 'skill-assist'] as const) {
      const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-mock-self-')))
      dirs.push(base)
      const repo = join(base, 'repo')
      mkdirSync(repo)
      const ctx = fakeCtx({ project: project({ path: repo }), autoContinue: false, run: runSummary({ kind }) })
      const session = (await new MockAdapter({ script: { delayMs: 0, work: [{ type: 'text', text: 'hi' }], setup: [{ type: 'text', text: 'hi' }] } }).start(ctx)) as MockSession
      expect((session as unknown as { cliReads: boolean }).cliReads, kind).toBe(kind === 'work')
      await session.stop()
      await session.finished
    }
  })
})
