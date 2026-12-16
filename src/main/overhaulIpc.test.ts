// Every OVERHAUL_IPC channel is classified in DESKTOP_CHANNEL_MUTATES and registered through the helper that matches it,
// so a new channel that is not classified fails here instead of throwing at app startup.
import { describe, expect, it, vi } from 'vitest'
import { OVERHAUL_IPC } from '@shared/types'

const handlers = new Map<string, unknown>()
vi.mock('electron', () => ({
  app: { getPath: () => '', getVersion: () => '1.2.3', isPackaged: false, on: () => {} },
  // A sender is an OrgAI window only when it says so (`isWindow`); anything else (a webview, a frame) is refused.
  BrowserWindow: { fromWebContents: (wc: { isWindow?: boolean } | undefined) => (wc?.isWindow ? { isDestroyed: () => false } : null), getAllWindows: () => [] },
  dialog: {},
  ipcMain: { handle: (channel: string, fn: unknown) => void handlers.set(channel, fn), on: () => {} },
  shell: {},
  safeStorage: { isEncryptionAvailable: () => false },
  nativeTheme: { on: () => {} },
  Notification: class {}
}))
vi.mock('./log', () => ({ log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }, logPath: () => '', logsDir: () => '/logs' }))

const { DESKTOP_CHANNEL_MUTATES, handleMutating, handleReadOnly } = await import('./ipc')
const { registerOverhaulIpc } = await import('./overhaulIpc')
const { HostActivityTracker } = await import('./host/activity')

const CHANNELS = Object.values(OVERHAUL_IPC)

describe('OVERHAUL_IPC classification', () => {
  it('lists every channel in DESKTOP_CHANNEL_MUTATES with a boolean', () => {
    const missing = CHANNELS.filter((c) => typeof DESKTOP_CHANNEL_MUTATES[c] !== 'boolean')
    expect(missing).toEqual([])
  })

  it('registers each channel with the helper that matches its value, without throwing', () => {
    handlers.clear()
    const viaMutating: string[] = []
    const viaReadOnly: string[] = []
    const activity = new HostActivityTracker()
    registerOverhaulIpc(
      (channel, fn) => {
        handleMutating(activity, channel, fn)
        viaMutating.push(channel)
      },
      (channel, fn) => {
        handleReadOnly(channel, fn)
        viaReadOnly.push(channel)
      },
      {} as never
    )
    expect([...viaMutating, ...viaReadOnly].sort()).toEqual([...CHANNELS].sort())
    for (const c of viaMutating) expect(DESKTOP_CHANNEL_MUTATES[c], c).toBe(true)
    for (const c of viaReadOnly) expect(DESKTOP_CHANNEL_MUTATES[c], c).toBe(false)
    for (const c of CHANNELS) expect(handlers.has(c), c).toBe(true)
  })
})

// ---- App redesign F5 A3 / A5 / A7: drafts and team suggestions ----

const { scheduleDraftArgs, todoBreakDownArgs, suggestionArgs } = await import('./overhaulIpc')
const { DRAFT_TIMEOUT_MS } = await import('@shared/types')

const WINDOW = { sender: { isWindow: true } }
const OUTSIDER = { sender: { isWindow: false } }
const SIX = [
  OVERHAUL_IPC.draftsSchedule,
  OVERHAUL_IPC.draftsTodos,
  OVERHAUL_IPC.draftsCancel,
  OVERHAUL_IPC.todoSuggestionsList,
  OVERHAUL_IPC.todoSuggestionsAccept,
  OVERHAUL_IPC.todoSuggestionsDismiss
]

/** Registers through the real ipc.ts helpers; `call` runs a registered handler like ipcMain would. */
function register(services: Record<string, unknown>) {
  handlers.clear()
  const activity = new HostActivityTracker()
  registerOverhaulIpc(
    (channel, fn) => handleMutating(activity, channel, fn),
    (channel, fn) => handleReadOnly(channel, fn),
    services as never
  )
  return (channel: string, arg?: unknown, event: unknown = WINDOW): Promise<unknown> =>
    Promise.resolve().then(() => (handlers.get(channel) as (e: unknown, a?: unknown) => unknown)(event, arg))
}

describe('drafts and suggestions channels', () => {
  it('classifies the six as designed and refuses a sender that is not an OrgAI window', async () => {
    expect(SIX.map((c) => DESKTOP_CHANNEL_MUTATES[c])).toEqual([true, true, false, false, true, true])
    const call = register({})
    for (const c of SIX) await expect(call(c, {}, OUTSIDER), c).rejects.toThrow('Refused: not an OrgAI window.')
  })

  it('draftsSchedule hands the schedules service a rebuilt input and a signal, and returns its result', async () => {
    const draft = vi.fn(async () => ({ summary: 'ok' }))
    const call = register({ schedules: { draft } })
    const out = await call(OVERHAUL_IPC.draftsSchedule, { text: 'every monday', target: { kind: 'ask' }, requestId: 'r1', sneaky: 'dropped', modelSelection: { model: 'x' } })
    expect(out).toEqual({ summary: 'ok' })
    expect(draft).toHaveBeenCalledOnce()
    const [input, signal] = draft.mock.calls[0] as unknown as [Record<string, unknown>, AbortSignal]
    expect(input).toEqual({ text: 'every monday', target: { kind: 'ask' }, requestId: 'r1' })
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal.aborted).toBe(false)
  })

  it('draftsSchedule refuses without a schedules service and on an invalid request id (the service is never called)', async () => {
    await expect(register({})(OVERHAUL_IPC.draftsSchedule, { text: 'x', target: { kind: 'ask' } })).rejects.toThrow('Schedules are not available here.')
    const draft = vi.fn(async () => ({}))
    const call = register({ schedules: { draft } })
    await expect(call(OVERHAUL_IPC.draftsSchedule, { text: 'x', target: { kind: 'ask' }, requestId: 'bad id' })).rejects.toThrow('Invalid request id')
    await expect(call(OVERHAUL_IPC.draftsSchedule, 'nope')).rejects.toThrow('Invalid input')
    expect(draft).not.toHaveBeenCalled()
  })

  it('draftsTodos hands the todos service a rebuilt input, and refuses without the service', async () => {
    const breakDown = vi.fn(async () => ({ items: [], notes: [], costUsd: null }))
    const call = register({ todos: { breakDown, suggestions: vi.fn(), acceptSuggestion: vi.fn(), dismissSuggestion: vi.fn() } })
    await expect(call(OVERHAUL_IPC.draftsTodos, { scope: { kind: 'chat' }, goal: 'ship it', requestId: 'g1', extra: 1 })).resolves.toEqual({ items: [], notes: [], costUsd: null })
    expect((breakDown.mock.calls as unknown as unknown[][])[0]![0]).toEqual({ scope: { kind: 'chat' }, goal: 'ship it', requestId: 'g1' })
    await expect(register({})(OVERHAUL_IPC.draftsTodos, { scope: { kind: 'chat' }, goal: 'x' })).rejects.toThrow('To-dos are not available here.')
  })

  it('allows one draft per kind, stops one by drafts:cancel ("Stopped.") and frees the slot', async () => {
    let signal: AbortSignal | undefined
    const draft = vi.fn((_i: unknown, s: AbortSignal) => {
      signal = s
      return new Promise((_res, rej) => s.addEventListener('abort', () => rej(new Error('raw provider text'))))
    })
    const call = register({ schedules: { draft } })
    const first = call(OVERHAUL_IPC.draftsSchedule, { text: 'a', target: { kind: 'ask' }, requestId: 'stop-1' })
    const seen = first.catch((e: Error) => e)
    await vi.waitFor(() => expect(draft).toHaveBeenCalledOnce())
    await expect(call(OVERHAUL_IPC.draftsSchedule, { text: 'b', target: { kind: 'ask' } })).rejects.toThrow('A draft is already being made. Wait for it, or stop it.')
    await expect(call(OVERHAUL_IPC.draftsCancel, 'unknown-id')).resolves.toBe(false)
    await expect(call(OVERHAUL_IPC.draftsCancel, 'stop-1')).resolves.toBe(true)
    expect(signal!.aborted).toBe(true)
    expect(((await seen) as Error).message).toBe('Stopped.')
    draft.mockImplementationOnce(async () => ({ ok: true }))
    await expect(call(OVERHAUL_IPC.draftsSchedule, { text: 'c', target: { kind: 'ask' } })).resolves.toEqual({ ok: true })
  })

  it('stops a draft that has not answered after DRAFT_TIMEOUT_MS', async () => {
    vi.useFakeTimers()
    try {
      const call = register({ schedules: { draft: () => new Promise(() => {}) } })
      const seen = call(OVERHAUL_IPC.draftsSchedule, { text: 'a', target: { kind: 'ask' } }).catch((e: Error) => e)
      await vi.advanceTimersByTimeAsync(DRAFT_TIMEOUT_MS)
      expect(((await seen) as Error).message).toBe('The draft took too long. Try again.')
    } finally {
      vi.useRealTimers()
    }
  })

  it('lists, accepts and dismisses suggestions through the todos service with a rebuilt input', async () => {
    const todos = {
      breakDown: vi.fn(),
      suggestions: vi.fn(() => [{ id: 'tsg_1' }]),
      acceptSuggestion: vi.fn(() => ({ id: 'todo_1' })),
      dismissSuggestion: vi.fn()
    }
    const call = register({ todos })
    await expect(call(OVERHAUL_IPC.todoSuggestionsList, { kind: 'chat' })).resolves.toEqual([{ id: 'tsg_1' }])
    expect(todos.suggestions).toHaveBeenCalledWith({ kind: 'chat' })
    await expect(call(OVERHAUL_IPC.todoSuggestionsAccept, { scope: { kind: 'chat' }, id: 'tsg_1', extra: true })).resolves.toEqual({ id: 'todo_1' })
    expect(todos.acceptSuggestion).toHaveBeenCalledWith({ scope: { kind: 'chat' }, id: 'tsg_1' })
    await call(OVERHAUL_IPC.todoSuggestionsDismiss, { scope: { kind: 'project', projectId: 'p1' }, id: 'tsg_1' })
    expect(todos.dismissSuggestion).toHaveBeenCalledWith({ scope: { kind: 'project', projectId: 'p1' }, id: 'tsg_1' })
    await expect(call(OVERHAUL_IPC.todoSuggestionsAccept, { scope: { kind: 'chat' }, id: '' })).rejects.toThrow('Invalid suggestion id')
    await expect(call(OVERHAUL_IPC.todoSuggestionsDismiss, null)).rejects.toThrow('Invalid input')
  })

  it('refuses the todo channels in words when the todos service is missing', async () => {
    const call = register({})
    for (const c of [OVERHAUL_IPC.todoSuggestionsList, OVERHAUL_IPC.todoSuggestionsAccept, OVERHAUL_IPC.todoSuggestionsDismiss]) {
      await expect(call(c, { scope: { kind: 'chat' }, id: 'tsg_1' }), c).rejects.toThrow('To-dos are not available here.')
    }
  })

  it('rebuilds inputs field by field', () => {
    expect(scheduleDraftArgs({ text: 't', target: { kind: 'ask' }, other: 1 })).toEqual({ text: 't', target: { kind: 'ask' } })
    expect(scheduleDraftArgs({ text: 't', target: 1, requestId: null })).toEqual({ text: 't', target: 1 })
    expect(todoBreakDownArgs({ scope: 1, goal: 2, requestId: 'x', other: 1 })).toEqual({ scope: 1, goal: 2, requestId: 'x' })
    expect(suggestionArgs({ scope: 's', id: 'tsg_1', other: 1 })).toEqual({ scope: 's', id: 'tsg_1' })
    for (const bad of [undefined, null, 'x', [], 3]) {
      expect(() => scheduleDraftArgs(bad)).toThrow('Invalid input')
      expect(() => todoBreakDownArgs(bad)).toThrow('Invalid input')
      expect(() => suggestionArgs(bad)).toThrow('Invalid input')
    }
  })
})
