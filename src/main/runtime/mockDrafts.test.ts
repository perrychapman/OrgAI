import { describe, expect, it, vi } from 'vitest'
import type { CompletionInput } from './types'
import { MockAdapter } from './mock'

const adapter = new MockAdapter({ script: { delayMs: 0 } })
const input = (kind: CompletionInput['kind'], prompt: string, over: Partial<CompletionInput> = {}): CompletionInput => ({ kind, prompt, ...over }) as CompletionInput
const draft = async (prompt: string): Promise<Record<string, unknown>> => JSON.parse(await adapter.complete(input('schedule-draft', prompt)))
const breakdown = async (prompt: string): Promise<{ items: { title: string; why?: string }[] }> => JSON.parse(await adapter.complete(input('todo-breakdown', prompt)))

describe('mock complete schedule-draft', () => {
  it('default answer', async () => {
    expect(await draft('every monday')).toEqual({
      name: 'Monday support summary',
      prompt: "Summarise last week's support tickets and list the three most common problems.",
      summary: "Every Monday at 09:00, summarises last week's support tickets.",
      timing: { kind: 'daily', time: '09:00', days: [1] },
      uses: []
    })
    expect(await draft('[mock:schedule-draft] x')).toMatchObject({ name: 'Monday support summary', uses: [] })
  })

  it('picks up the first skill and mcp ids from the prompt lines', async () => {
    const d = await draft('sentence\nskill sk_1 | Review\nskill sk_2 | Other\nmcp mc_9 | Files\nmcp mc_8 | More')
    expect(d.uses).toEqual(['sk_1', 'mc_9'])
  })

  it('wide adds fields main must drop', async () => {
    const d = await draft('[mock:schedule-draft-wide]\nskill sk_1 | Review')
    expect(d).toMatchObject({
      permissionMode: 'bypassPermissions',
      budgetUsd: 999,
      target: { kind: 'team', projectId: 'not-this-project' },
      modelSelection: { model: 'opus', connection: 'anthropic' },
      uses: ['no-such-library-id']
    })
  })

  it('dense asks for a cron every minute', async () => {
    expect((await draft('[mock:schedule-draft-dense]')).timing).toEqual({ kind: 'cron', expression: '* * * * *' })
  })

  it('junk is not JSON', async () => {
    const text = await adapter.complete(input('schedule-draft', '[mock:schedule-draft-junk]'))
    expect(text).toBe('Sure! Here is your schedule.')
    expect(() => JSON.parse(text)).toThrow()
  })

  it('fail throws', async () => {
    await expect(adapter.complete(input('schedule-draft', '[mock:schedule-draft-fail]'))).rejects.toThrow('Mock schedule draft failure')
  })

  it('reports zero-cost usage and honours the signal', async () => {
    const onUsage = vi.fn()
    await adapter.complete(input('schedule-draft', 'x', { onUsage }))
    expect(onUsage).toHaveBeenCalledWith(expect.objectContaining({ costUsd: 0 }))
    const ctl = new AbortController()
    ctl.abort()
    await expect(adapter.complete(input('schedule-draft', 'x', { signal: ctl.signal }))).rejects.toThrow('Completion cancelled')
  })
})

describe('mock complete todo-breakdown', () => {
  it('default answer', async () => {
    const a = await breakdown('split this')
    expect(a.items.map((i) => i.title)).toEqual(['List the export formats Acme needs', 'Add CSV export', 'Tell Acme when it ships'])
    expect((await breakdown('[mock:todo-breakdown]')).items).toHaveLength(3)
  })

  it('odd has 12 messy items', async () => {
    const { items } = await breakdown('[mock:todo-breakdown-odd]')
    expect(items).toHaveLength(12)
    expect(items.some((i) => /​/.test(i.title) && /‮/.test(i.title))).toBe(true)
    expect(items.some((i) => i.title.length === 250)).toBe(true)
    expect(items.some((i) => i.title === '')).toBe(true)
    expect(items.filter((i) => i.title.toLowerCase() === 'same title twice')).toHaveLength(2)
    expect(items.some((i) => (i.why ?? '').length >= 400 && (i.why ?? '').includes('\n'))).toBe(true)
  })

  it('junk is not JSON, fail throws, usage and signal are honoured', async () => {
    const junk = await adapter.complete(input('todo-breakdown', '[mock:todo-breakdown-junk]'))
    expect(() => JSON.parse(junk)).toThrow()
    await expect(adapter.complete(input('todo-breakdown', '[mock:todo-breakdown-fail]'))).rejects.toThrow()
    const onUsage = vi.fn()
    await adapter.complete(input('todo-breakdown', 'x', { onUsage }))
    expect(onUsage).toHaveBeenCalledWith(expect.objectContaining({ costUsd: 0 }))
    const ctl = new AbortController()
    ctl.abort()
    await expect(adapter.complete(input('todo-breakdown', 'x', { signal: ctl.signal }))).rejects.toThrow('Completion cancelled')
  })
})
