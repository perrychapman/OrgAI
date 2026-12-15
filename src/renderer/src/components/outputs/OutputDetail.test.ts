import { afterEach, describe, expect, it, vi } from 'vitest'
import { isMarkDraftSaving, keepDraft } from './OutputDetail'
import type { MarkDraftValue } from './outputDetailContext'

const output = { id: 'file-1', projectId: 'project-1' }

function mark(): MarkDraftValue {
  return {
    anchor: { type: 'text', start: 0, end: 5, quote: 'First' },
    text: 'Keep this comment',
    description: 'First',
    via: 'keyboard',
    originVersion: 2
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('keeping a retained file mark', () => {
  it('shares the navigation save when reopened, including after the first save succeeds', async () => {
    let accept!: (value: { id: string }) => void
    const noteAdd = vi.fn(() => new Promise<{ id: string }>((resolve) => { accept = resolve }))
    vi.stubGlobal('window', { orgai: { outputs: { noteAdd } } })
    const draft = mark()
    const navigation = keepDraft(output, 4, draft)
    expect(isMarkDraftSaving(draft)).toBe(true)
    expect(keepDraft(output, 4, draft)).toBe(navigation)
    await Promise.resolve()
    accept({ id: 'saved' })
    await expect(navigation).resolves.toEqual({ id: 'saved' })
    expect(isMarkDraftSaving(draft)).toBe(false)
    expect(keepDraft(output, 4, draft)).toBe(navigation)
    expect(noteAdd).toHaveBeenCalledExactlyOnceWith({ projectId: 'project-1', outputId: 'file-1', version: 2, anchor: draft.anchor, text: draft.text })
  })

  it('allows a recovered draft to retry after a refusal', async () => {
    const noteAdd = vi.fn().mockRejectedValueOnce(new Error('Refused')).mockResolvedValueOnce({ id: 'saved' })
    vi.stubGlobal('window', { orgai: { outputs: { noteAdd } } })
    const draft = mark()
    await expect(keepDraft(output, 2, draft)).rejects.toThrow('Refused')
    expect(isMarkDraftSaving(draft)).toBe(false)
    await expect(keepDraft(output, 2, draft)).resolves.toEqual({ id: 'saved' })
    expect(noteAdd).toHaveBeenCalledTimes(2)
  })
})
