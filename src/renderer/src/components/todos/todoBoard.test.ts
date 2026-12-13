import { describe, expect, it } from 'vitest'
import { addCountLabel, doneThisWeek, draftCostText, finishedText, isBreakDownKey, isHeldActivation, suggestionMeta, todoSummary, todoWho, WEEK_MS } from './todoBoard'

const tags = new Map([['run_1', 'R16']])
const tagOf = (id: string): string | undefined => tags.get(id)

describe('todoWho', () => {
  it('names each origin', () => {
    expect(todoWho({ createdBy: 'user' }, tagOf)).toEqual({ text: 'You', spokenPrefix: 'Added by ' })
    expect(todoWho({ createdBy: 'user', origin: 'assistant-draft' }, tagOf)).toEqual({ text: 'Drafted by the assistant', spokenPrefix: '' })
    expect(todoWho({ createdBy: 'agent', source: { runId: 'run_1', roleName: 'Orchestrator' } }, tagOf)).toEqual({ text: 'Orchestrator', spokenPrefix: 'Added by ', fromRunId: 'run_1', fromTag: 'R16' })
    expect(todoWho({ createdBy: 'agent', origin: 'team-suggestion', source: { runId: 'run_1', roleName: 'Reviewer' } }, tagOf).text).toBe('Reviewer')
  })
  it('falls back to "Assistant" and drops an unknown run', () => {
    expect(todoWho({ createdBy: 'agent', source: { runId: 'gone' } }, tagOf)).toEqual({ text: 'Assistant', spokenPrefix: 'Added by ' })
    expect(todoWho({ createdBy: 'agent' }, tagOf).text).toBe('Assistant')
  })
  it('never leaves the who blank and clamps hidden characters out of a role', () => {
    const w = todoWho({ createdBy: 'agent', source: { runId: 'x', roleName: 'Rev‮iewer' } }, tagOf)
    expect(w.text).not.toContain('‮')
    expect(w.text.length).toBeGreaterThan(0)
  })
})

describe('finishedText', () => {
  const now = new Date(2026, 11, 13, 12).getTime()
  it('says a relative day', () => {
    expect(finishedText(now - 1000, now)).toBe('finished today')
    expect(finishedText(new Date(2026, 11, 12, 23).getTime(), now)).toBe('finished yesterday')
    expect(finishedText(new Date(2026, 11, 10, 1).getTime(), now)).toBe('finished 3 days ago')
    expect(finishedText(new Date(2026, 10, 1).getTime(), now)).toMatch(/^finished on /)
    expect(finishedText(undefined, now)).toBe('finished')
  })
})

describe('doneThisWeek and the summary', () => {
  const now = 10 * WEEK_MS
  it('counts done items inside seven days only', () => {
    expect(doneThisWeek([{ status: 'done', doneAt: now - 1000 }, { status: 'done', doneAt: now - WEEK_MS - 1 }, { status: 'open' }, { status: 'done' }], now)).toBe(1)
  })
  it('drops zero parts', () => {
    expect(todoSummary({ total: 5, open: 2, doneWeek: 3, suggested: 2 })).toEqual([{ text: '2 open', strong: true }, { text: '3 done this week' }, { text: '2 suggested by the team' }])
    expect(todoSummary({ total: 0, open: 0, doneWeek: 0, suggested: 0 })).toEqual([{ text: 'No to-dos yet' }])
    expect(todoSummary({ total: 0, open: 0, doneWeek: 0, suggested: 1 })).toEqual([{ text: 'No to-dos yet' }, { text: '1 suggested by the team' }])
    expect(todoSummary({ total: 2, open: 0, doneWeek: 0, suggested: 0 })).toEqual([{ text: 'Nothing open' }])
    expect(todoSummary({ total: 2, open: 0, doneWeek: 1, suggested: 0 })).toEqual([{ text: '1 done this week' }])
  })
})

describe('labels', () => {
  it('counts the Add button', () => {
    expect(addCountLabel(1)).toBe('Add 1 to-do')
    expect(addCountLabel(3)).toBe('Add 3 to-dos')
  })
  it('never shows unknown cost as zero', () => {
    expect(draftCostText(null)).toBe('Not priced')
    expect(draftCostText(Number.NaN)).toBe('Not priced')
    expect(draftCostText(0.012)).toBe('$0.01')
    expect(draftCostText(0.001)).toBe('<$0.01')
  })
  it('builds a suggestion meta line', () => {
    expect(suggestionMeta({ source: { runId: 'run_1', roleName: 'Reviewer' }, createdAt: 1000 - 120_000 }, tagOf, 1000)).toBe('Reviewer · R16 · 2 min ago')
    expect(suggestionMeta({ source: { runId: 'gone' }, createdAt: 1000 }, tagOf, 1000)).toBe('Assistant · just now')
  })
})

describe('key guards', () => {
  it('blocks a held Enter or Space only', () => {
    expect(isHeldActivation({ key: 'Enter', repeat: true })).toBe(true)
    expect(isHeldActivation({ key: ' ', repeat: true })).toBe(true)
    expect(isHeldActivation({ key: 'Enter', repeat: false })).toBe(false)
    expect(isHeldActivation({ key: 'Tab', repeat: true })).toBe(false)
  })
  it('asks for a draft on one Ctrl+Enter press', () => {
    expect(isBreakDownKey({ key: 'Enter', repeat: false, ctrlKey: true })).toBe(true)
    expect(isBreakDownKey({ key: 'Enter', repeat: false, metaKey: true })).toBe(true)
    expect(isBreakDownKey({ key: 'Enter', repeat: true, ctrlKey: true })).toBe(false)
    expect(isBreakDownKey({ key: 'Enter', repeat: false })).toBe(false)
    expect(isBreakDownKey({ key: 'Enter', repeat: false, ctrlKey: true, isComposing: true })).toBe(false)
  })
})
