import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { EDIT_DOCUMENT_TOOL, type TranscriptBlock } from '@shared/types'

const seen = vi.hoisted(() => ({ calls: [] as { args: unknown; caller: unknown }[], offered: true }))
// The real edit_document definition lands separately in harnessTools; the mock is given a recording stand-in.
vi.mock('./harnessTools', async (importOriginal) => {
  const orig = await importOriginal<typeof import('./harnessTools')>()
  return {
    ...orig,
    harnessToolsFor: (...args: Parameters<typeof orig.harnessToolsFor>) => {
      const tools = orig.harnessToolsFor(...args).filter((t) => t.name !== EDIT_DOCUMENT_TOOL)
      if (!seen.offered) return tools
      return [
        ...tools,
        {
          name: EDIT_DOCUMENT_TOOL,
          description: 'stub',
          audience: 'all' as const,
          inputSchema: z.object({ path: z.string(), operations: z.array(z.unknown()) }),
          call: async (args: unknown, caller: unknown) => {
            seen.calls.push({ args, caller })
            return 'Edited notes/plan.docx: 1 operation applied.'
          }
        }
      ]
    }
  }
})

import { EDIT_TOKEN_PREFIX, MOCK_EDIT_NONE, MockAdapter, editMarkerSteps, mockEditOperations, type MockSession } from './mock'
import { ROOT_AGENT_ID, type RuntimeContext } from './types'
import { fakeCtx, project, runSummary } from './testHelpers'

const quick = { folder: '/some/folder', team: 'single' as const, allowEdits: false, gitRepo: false }
const blocks = (ctx: ReturnType<typeof fakeCtx>): TranscriptBlock[] => ctx.events.flatMap((e) => (e.type === 'transcript' ? [e.entry.block] : []))
const texts = (ctx: ReturnType<typeof fakeCtx>) => blocks(ctx).flatMap((b) => (b.kind === 'text' ? [b.text] : []))
async function runToIdle(ctx: ReturnType<typeof fakeCtx>): Promise<MockSession> {
  const session = (await new MockAdapter({ script: { delayMs: 0 } }).start(ctx)) as MockSession
  await vi.waitFor(() => expect(ctx.events.some((e) => e.type === 'run.status' && e.status === 'idle')).toBe(true), { timeout: 3000 })
  return session
}
const stopAll = async (s: MockSession): Promise<void> => {
  await s.stop()
  await s.finished
}
const make = (prompt: string, chat: boolean, over: Partial<RuntimeContext> = {}) =>
  fakeCtx({ run: chat ? runSummary({ projectId: 'quick', quick, prompt }) : runSummary({ prompt }), project: project({ path: '/the/project' }), prompt, autoContinue: false, ...over } as Partial<RuntimeContext>)

const DOCX = [{ op: 'append_markdown', markdown: 'Edited by the mock.' }]
const PPTX = [{ op: 'append_slides', slides: [{ layout: 'content', title: 'Mock slide', bullets: [{ text: 'Edited by the mock' }] }] }]
const XLSX = [
  { op: 'add_sheet', name: 'Mock edit' },
  { op: 'set_cells', sheet: 'Mock edit', start: 'A1', values: [['Edited by the mock', 1]] }
]

describe('editMarkerSteps', () => {
  it('has the documented prefix', () => {
    expect(EDIT_TOKEN_PREFIX).toBe('[mock:edit ')
  })

  it('parses a path with spaces between the marker and the closing bracket, and ignores other prompts', () => {
    expect(editMarkerSteps('please [mock:edit docs/budget 2026.xlsx] now')).toMatchObject([
      { type: 'harnessAnswer', name: EDIT_DOCUMENT_TOOL, args: { path: 'docs/budget 2026.xlsx', operations: XLSX }, otherwise: MOCK_EDIT_NONE, echoAll: true }
    ])
    expect(editMarkerSteps('no marker')).toBeNull()
    expect(editMarkerSteps('[mock:edit ]')).toBeNull()
    expect(editMarkerSteps('[mock:edit-nothing]')).toBeNull()
    expect(editMarkerSteps('[mock:read a.docx]')).toBeNull()
  })

  it('picks the operation list by extension (case-insensitive); any other extension gets the .docx list', () => {
    expect(mockEditOperations('a/b c.docx')).toEqual(DOCX)
    expect(mockEditOperations('Deck.PPTX')).toEqual(PPTX)
    expect(mockEditOperations('sheet.xlsx')).toEqual(XLSX)
    expect(mockEditOperations('notes.md')).toEqual(DOCX)
    expect(mockEditOperations('no-extension')).toEqual(DOCX)
  })
})

describe('mock [mock:edit <path>]', () => {
  it.each([[true], [false]])('chat=%s: calls edit_document with { path, operations } as the root with the project folder, and says the tool text', async (chat) => {
    seen.offered = true
    seen.calls.length = 0
    const ctx = make('[mock:edit notes/plan.docx]', chat)
    const session = await runToIdle(ctx)
    expect(seen.calls).toHaveLength(1)
    expect(seen.calls[0]!.args).toEqual({ path: 'notes/plan.docx', operations: DOCX })
    expect(seen.calls[0]!.caller).toMatchObject({ agentId: ROOT_AGENT_ID, cwd: '/the/project' })
    expect(blocks(ctx).find((b) => b.kind === 'tool_use' && b.name === EDIT_DOCUMENT_TOOL)).toMatchObject({ input: { path: 'notes/plan.docx', operations: DOCX } })
    expect(texts(ctx)).toEqual(['Edited notes/plan.docx: 1 operation applied.'])
    await stopAll(session)
  })

  it('sends the .pptx list for a deck', async () => {
    seen.offered = true
    seen.calls.length = 0
    const ctx = make('[mock:edit Decks/Q1 review.pptx]', true)
    const session = await runToIdle(ctx)
    expect(seen.calls[0]!.args).toEqual({ path: 'Decks/Q1 review.pptx', operations: PPTX })
    await stopAll(session)
  })

  it('without the tool the root says it is not available', async () => {
    seen.offered = false
    const ctx = make('[mock:edit a.xlsx]', true)
    const session = await runToIdle(ctx)
    expect(texts(ctx)).toEqual([MOCK_EDIT_NONE])
    await stopAll(session)
    seen.offered = true
  })
})
