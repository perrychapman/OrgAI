// App redesign F5 A1: model, effort and permission mode chosen before the first message of a Chat run and of the MCP /
// Skill assistants. The dispatcher rebuilds the fields (args.ts startChoiceArgs), refuses them from a socket client and
// from an in-process client without 'configure' (checkStartChoiceSurface), and hands them to RunManager as userChoice,
// which checks the values (runManager.effortChoice.test.ts). A permission mode is refused for the helpers.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/types'
import type { HostScope, Project, RunSummary } from '@shared/types'
import { DEFAULT_APP_SETTINGS } from '@shared/defaults'

vi.mock('electron', () => {
  throw new Error('electron must not be imported by the host dispatcher')
})
vi.mock('../log', () => ({ log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }, logPath: () => '/logs/main.log', logsDir: () => '/logs' }))

const { HostDispatcher, checkStartChoiceSurface } = await import('./dispatcher')
const { HostRpcFailure } = await import('./registry')
const { startChoiceArgs, quickArgs, mcpAssistArgs, skillAssistArgs } = await import('./args')
const { project: makeProject } = await import('../runtime/testHelpers')
type HostServices = import('./types').HostServices
type RpcInvokeContext = import('./types').RpcInvokeContext
type InvokeContext = import('./types').InvokeContext

const DESKTOP: InvokeContext = { surface: 'desktop', senderId: 1 }
const socket = (scopes: HostScope[]): RpcInvokeContext => ({ surface: 'socket', grantedScopes: scopes })
const inproc = (scopes: HostScope[]): RpcInvokeContext => ({ surface: 'inproc', grantedScopes: scopes })
const ALL: HostScope[] = ['read', 'operate', 'decide', 'configure']
const OPERATE: HostScope[] = ['read', 'operate']

const SEL = { model: 'claude-opus-4-5', connection: 'anthropic' }

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orgai-startchoice-dispatch-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function setup() {
  const stored: Project[] = [makeProject({ id: 'proj_a' })]
  const settings = { get: () => DEFAULT_APP_SETTINGS, dataDir: dir, set: vi.fn() }
  const runs = {
    list: vi.fn(() => [] as RunSummary[]),
    summary: vi.fn(() => undefined),
    start: vi.fn(async (_input: Record<string, unknown>) => ({ id: 'run_new' }) as RunSummary)
  }
  const quick = {
    displayProject: () => makeProject({ id: 'quick', roles: [] }),
    start: vi.fn(async (_input: Record<string, unknown>, _opts?: unknown) => ({ id: 'run_quick' }) as RunSummary),
    removeScratch: vi.fn()
  }
  const services: HostServices = {
    projects: { get: (id: string) => stored.find((p) => p.id === id) ?? null, list: () => stored } as never,
    runs: runs as never,
    setup: {} as never,
    maintenance: {} as never,
    settings: settings as never,
    connections: { effectiveSettings: () => settings.get(), effectiveDefault: () => 'anthropic' } as never,
    mcp: {} as never,
    adapterIds: ['mock'],
    harnessProject: () => makeProject({ id: 'harness', roles: [] }),
    importer: {} as never,
    skills: {} as never,
    skillEvaluation: {} as never,
    capabilities: {} as never,
    quick: quick as never,
    templates: { list: () => [] } as never
  }
  return { d: new HostDispatcher(services), runs, quick }
}

async function failure(p: Promise<unknown>): Promise<InstanceType<typeof HostRpcFailure>> {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(HostRpcFailure)
    return e as InstanceType<typeof HostRpcFailure>
  }
  throw new Error('expected a HostRpcFailure')
}

describe('startChoiceArgs and the start parsers (pure)', () => {
  it('keeps the three known fields, drops absent and null ones', () => {
    expect(startChoiceArgs({ modelSelection: SEL, effort: 'high', permissionMode: 'plan', extra: 1 }, true)).toEqual({ modelSelection: SEL, effort: 'high', permissionMode: 'plan' })
    expect(startChoiceArgs({ modelSelection: null, effort: null, permissionMode: null }, true)).toEqual({})
    expect(startChoiceArgs({}, false)).toEqual({})
  })

  it('refuses bad values rather than dropping them', () => {
    expect(() => startChoiceArgs({ effort: 'huge' }, true)).toThrow('effort is not a known reasoning effort.')
    expect(() => startChoiceArgs({ permissionMode: 'yolo' }, true)).toThrow('permissionMode is not a known permission mode.')
    expect(() => startChoiceArgs({ modelSelection: 'opus' }, true)).toThrow('modelSelection must be an object')
    expect(() => startChoiceArgs({ modelSelection: { model: 'a\nb', connection: 'anthropic' } }, true)).toThrow('The model must be text')
    expect(() => startChoiceArgs({ modelSelection: { model: 'x', connection: 'nowhere' } }, true)).toThrow('Unknown connection.')
  })

  it('refuses any permission mode for the helpers, even a narrowing one', () => {
    for (const mode of ['plan', 'default', 'dontAsk', 'bypassPermissions']) {
      expect(() => startChoiceArgs({ permissionMode: mode }, false)).toThrow('The MCP and Skill assistants keep their own permission mode.')
    }
    expect(() => mcpAssistArgs({ scope: 'library', permissionMode: 'plan' })).toThrow('keep their own permission mode')
    expect(() => skillAssistArgs({ permissionMode: 'plan' }, () => true)).toThrow('keep their own permission mode')
  })

  it('quickArgs.start carries the choices; the helper parsers carry model and effort under `choice` only when sent', () => {
    expect(quickArgs.start({ prompt: 'hi', modelSelection: SEL, effort: 'low', permissionMode: 'dontAsk' })).toEqual({ prompt: 'hi', team: 'single', allowEdits: false, modelSelection: SEL, effort: 'low', permissionMode: 'dontAsk' })
    expect(mcpAssistArgs({ scope: 'library', modelSelection: SEL, effort: 'max' }).choice).toEqual({ modelSelection: SEL, effort: 'max' })
    expect(mcpAssistArgs({ scope: 'library' })).not.toHaveProperty('choice')
    expect(skillAssistArgs({ effort: 'medium' }, () => true)).toEqual({ library: true, choice: { effort: 'medium' } })
    expect(skillAssistArgs({}, () => true)).toEqual({ library: true })
  })
})

describe('checkStartChoiceSurface', () => {
  it('passes the desktop and an in-process client with configure; nothing chosen always passes', () => {
    expect(() => checkStartChoiceSurface({ surface: 'desktop' }, ['effort'])).not.toThrow()
    expect(() => checkStartChoiceSurface({ surface: 'inproc', grantedScopes: ALL }, ['effort'])).not.toThrow()
    expect(() => checkStartChoiceSurface({ surface: 'socket', grantedScopes: ALL }, [])).not.toThrow()
  })

  it('refuses a socket client with bad_request whatever its scopes, and in-process without configure with scope_denied', () => {
    try {
      checkStartChoiceSurface({ surface: 'socket', grantedScopes: ALL }, ['modelSelection', 'effort'])
      throw new Error('not refused')
    } catch (e) {
      expect(e).toBeInstanceOf(HostRpcFailure)
      expect((e as InstanceType<typeof HostRpcFailure>).code).toBe('bad_request')
      expect((e as Error).message).toBe('These run options are available in the desktop app and the terminal UI only: modelSelection, effort.')
    }
    try {
      checkStartChoiceSurface({ surface: 'inproc', grantedScopes: OPERATE }, ['permissionMode'])
      throw new Error('not refused')
    } catch (e) {
      expect((e as InstanceType<typeof HostRpcFailure>).code).toBe('scope_denied')
    }
  })
})

describe('runs:startQuick with start choices', () => {
  it('the desktop passes them to QuickRunService', async () => {
    const { d, quick } = setup()
    await d.invoke(IPC.runsStartQuick, [{ prompt: 'hi', modelSelection: SEL, effort: 'high', permissionMode: 'plan' }], DESKTOP)
    expect(quick.start).toHaveBeenCalledWith({ prompt: 'hi', team: 'single', allowEdits: false, modelSelection: SEL, effort: 'high', permissionMode: 'plan' })
  })

  it('a socket client is refused before anything starts, even with every scope; without choices it starts as before', async () => {
    const { d, quick } = setup()
    for (const field of [{ modelSelection: SEL }, { effort: 'low' }, { permissionMode: 'plan' }]) {
      const err = await failure(d.invokeRpc(IPC.runsStartQuick, [{ prompt: 'hi', ...field }], socket(ALL)))
      expect(err.code).toBe('bad_request')
      expect(err.message).toContain(Object.keys(field)[0])
    }
    expect(quick.start).not.toHaveBeenCalled()
    await d.invokeRpc(IPC.runsStartQuick, [{ prompt: 'hi' }], socket(OPERATE))
    expect(quick.start).toHaveBeenCalledTimes(1)
  })

  it('an in-process client needs configure', async () => {
    const { d, quick } = setup()
    const err = await failure(d.invokeRpc(IPC.runsStartQuick, [{ prompt: 'hi', effort: 'max' }], inproc(OPERATE)))
    expect(err.code).toBe('scope_denied')
    expect(quick.start).not.toHaveBeenCalled()
    await d.invokeRpc(IPC.runsStartQuick, [{ prompt: 'hi', effort: 'max' }], inproc(ALL))
    expect(quick.start.mock.calls[0][0]).toMatchObject({ effort: 'max' })
  })

  it('a bad value is bad_request and starts nothing', async () => {
    const { d, quick } = setup()
    await expect(Promise.resolve().then(() => d.invoke(IPC.runsStartQuick, [{ prompt: 'hi', effort: 'huge' }], DESKTOP))).rejects.toMatchObject({ code: 'bad_request', message: 'effort is not a known reasoning effort.' })
    expect(quick.start).not.toHaveBeenCalled()
  })
})

describe('mcp:startAssist and skills:startAssist with start choices', () => {
  it('the desktop passes model and effort to RunManager as userChoice', async () => {
    const { d, runs } = setup()
    await d.invoke(IPC.mcpStartAssist, [{ scope: 'library', modelSelection: SEL, effort: 'high' }], DESKTOP)
    expect(runs.start.mock.calls[0][0]).toMatchObject({ kind: 'mcp-assist', userChoice: { modelSelection: SEL, effort: 'high' } })
    await d.invoke(IPC.skillsStartAssist, [{ projectId: 'proj_a', effort: 'low' }], DESKTOP)
    expect(runs.start.mock.calls[1][0]).toMatchObject({ kind: 'skill-assist', userChoice: { effort: 'low' } })
    // Without choices the call shape is unchanged.
    await d.invoke(IPC.skillsStartAssist, [{ scope: 'library' }], DESKTOP)
    expect(runs.start.mock.calls[2][0]).not.toHaveProperty('userChoice')
  })

  it('refuses a permission mode, a socket client and an in-process client without configure, before anything starts', async () => {
    const { d, runs, quick } = setup()
    await expect(d.invoke(IPC.mcpStartAssist, [{ scope: 'library', permissionMode: 'plan' }], DESKTOP)).rejects.toThrow('keep their own permission mode')
    await expect(d.invoke(IPC.skillsStartAssist, [{ scope: 'library', permissionMode: 'dontAsk' }], DESKTOP)).rejects.toThrow('keep their own permission mode')
    expect((await failure(d.invokeRpc(IPC.mcpStartAssist, [{ scope: 'library', effort: 'max' }], socket(ALL)))).code).toBe('bad_request')
    expect((await failure(d.invokeRpc(IPC.skillsStartAssist, [{ scope: 'library', modelSelection: SEL }], socket(ALL)))).code).toBe('bad_request')
    expect((await failure(d.invokeRpc(IPC.mcpStartAssist, [{ scope: 'library', effort: 'max' }], inproc(OPERATE)))).code).toBe('scope_denied')
    // A build session's choice is refused before its scratch dir is made.
    expect((await failure(d.invokeRpc(IPC.mcpStartAssist, [{ scope: 'library', allowBuild: true, effort: 'max' }], socket(ALL)))).code).toBe('bad_request')
    expect(runs.start).not.toHaveBeenCalled()
    expect(quick.removeScratch).not.toHaveBeenCalled()
  })
})
