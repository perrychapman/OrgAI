import { describe, expect, it } from 'vitest'
import type { PlanStep, TranscriptEntry } from '@shared/types'
import { runBriefing, runProgress } from './voiceBriefing'
import { voiceCommand, voiceTurn } from './voiceRun'
import { latestLead, ReplyReader, replyOutline, spokenPhrases, turnReplies } from './voiceText'
import { conversationOutline, conversationText } from './conversationText'

const lead = (id: string, text: string): TranscriptEntry => ({ id, at: 1, agentId: 'root', block: { kind: 'text', text } })
const user: TranscriptEntry = { id: 'u', at: 1, agentId: 'root', block: { kind: 'user', text: 'Write a private memo.' } }
const steps: PlanStep[] = [
  { id: 'a', status: 'done', title: 'Compare bids' },
  { id: 'b', status: 'in_progress', title: 'Check the delivery dates', note: 'Never speak private notes.' },
  { id: 'c', status: 'pending', title: 'Send the proposal', after: ['b'] },
  { id: 'd', status: 'pending', title: 'Draft the budget', after: ['a'] }
]
const run = {
  summary: { status: 'running' as const },
  agents: {
    root: { id: 'root', parentId: null, name: 'Lead', state: 'delegating' as const },
    a: { id: 'a', parentId: 'root', name: 'Researcher', state: 'tool' as const, activity: 'private log' },
    b: { id: 'b', parentId: 'a', name: 'Writer', state: 'done' as const, result: 'private result' }
  },
  plan: { status: 'active' as const, steps },
  transcript: [user, lead('1', 'The second bid came in under budget.')]
}

describe('long and complex voice answers', () => {
  it('gives the result, critical restriction and decision even under a pile of qualifiers', () => {
    const reply = [
      'The first draft is ready.',
      'The appendix is not final. The client hasn’t approved the quotes. There was a delay, but it’s resolved.',
      'The budget is not final. Delivery is blocked until Friday. Do not share the draft outside the team.',
      'Would you like me to revise the schedule?'
    ].join('\n\n')
    const { brief, parts } = conversationOutline(reply)
    expect(brief).toMatch(/^The first draft is ready\./)
    expect(brief).toContain('Do not share the draft outside the team.')
    expect(brief).toContain('Delivery is blocked until Friday.')
    expect(brief).toMatch(/Would you like me to revise the schedule\?$/)
    expect(brief).not.toMatch(/important conditions in the written|full explanation in the conversation/i)
    expect(brief.length).toBeLessThan(420)
    for (const sentence of reply.split(/\n\n|(?<=\.) /)) {
      expect([brief, ...parts].join(' ').split(sentence)).toHaveLength(2)
    }
  })

  it('speaks relevant table rows without voicing paths, private columns or markup', () => {
    const reply = 'The build passed.\n\n| Check | Status | Log |\n|---|---|---|\n' +
      '| Signing | Blocked until Friday | C:\\private\\report.log |\n' +
      '| Review | Failed | secret123.txt |\n\nShould I retry?'
    const { brief, parts } = conversationOutline(reply)
    expect(brief).toMatch(/build passed.*Signing.*Blocked until Friday.*Review.*Failed.*Should I retry\?/)
    expect([brief, ...parts].join(' ')).not.toMatch(/private|secret123|---|\|/)
  })

  it('keeps long sentences complete through safe synthesis boundaries', () => {
    const long = 'The team checked ' + 'the release, '.repeat(55) + 'but we cannot sign it yet.'
    expect(conversationText(long)).toBe(long)
    const parts = [...spokenPhrases(conversationText(long), 'expressive')]
    expect(parts.every(p => p.length <= 400)).toBe(true)
    expect(parts.join(' ')).toBe(long)
  })

  it('reads comparisons and recommendations even in a non-technical engagement', () => {
    const result = conversationText('Supplier | Cost | Delivery\n---|---|---\nNorth | $240 | Monday\nWest | $320 | Friday')
    expect(result).toContain('North, cost is $240, delivery is Monday')
    expect(result).toContain('West, cost is $320, delivery is Friday')
    const summary = conversationText('I compared the offers.\n\n## Background\nThree teams submitted bids.\n\n## Recommendation\nChoose North for the earlier delivery.')
    expect(summary).toBe('I compared the offers. Choose North for the earlier delivery.')
  })

  it('holds a local reading position, restarts on repeat and resets for the new lead reply', () => {
    const reader = new ReplyReader()
    const copy = 'The review is ready.\n\n' + Array.from({ length: 35 }, (_, i) => 'We checked item ' + i + ' in the first draft.').join(' ')
    const entry = lead('old', copy)
    const outline = replyOutline(entry)
    expect(replyOutline(entry)).toBe(outline)
    const latest = latestLead([entry, { ...lead('staff', 'Private'), agentId: 'other' },
      { ...lead('nudge', 'Nudge'), source: 'harness' }], 'root')
    expect(latest?.parts.length).toBeGreaterThan(2)
    expect(reader.read(latest, true)).toBe(outline.parts[0])
    expect(reader.read(latest, true)).toBe(outline.parts[1])
    expect(reader.read(latest, false)).toBe(outline.brief)
    expect(reader.read(latest, true)).toBe(outline.parts[0])
    const newer = latestLead([entry, lead('new', 'A different answer.\n\nA different detail.')], 'root')
    expect(reader.read(newer, true)).toBe('A different detail.')
    expect(reader.remaining(newer)).toBe(0)
    expect(reader.read(newer, true)).toMatch(/end of the spoken reply/)
    expect(entry.block).toEqual({ kind: 'text', text: copy })
  })

  it('joins at the live edge without replaying a long turn or inheriting a competing request', () => {
    const history = [user, ...Array.from({ length: 600 }, (_, i) => lead('u' + i, 'Earlier progress.'))]
    const before = new Set(history.map(e => e.id))
    expect(turnReplies([...history, lead('answer', 'The final result.')], before, 'root')).toEqual([
      { id: 'answer', text: 'The final result.' }
    ])
    expect(() => turnReplies([...history, { ...user, id: 'other' }], before, 'root')).toThrow(/Another message/)
  })
})

describe('local run briefings', () => {
  it('uses the same dependencies as the plan and never speaks raw agent activity or private details', () => {
    expect(runBriefing('next', run, 'root')).toMatch(/Check the delivery dates.*Draft the budget/)
    expect(runBriefing('next', run, 'root')).not.toContain('Send the proposal')
    expect(runBriefing('team', run, 'root')).toMatch(/researcher/i)
    expect(runBriefing('team', run, 'root')).not.toMatch(/writer/i)
    const recap = runBriefing('recap', run, 'root')
    expect(recap).toMatch(/1 of 4 steps.*Check the delivery dates.*second bid/)
    expect(recap).not.toMatch(/private|proposal|Writer/i)
    expect(runProgress(run)).toMatch(/Run in progress.*1 of 4 steps done.*1 specialist working/)
  })

  it('reports blocked steps, assignments and errors without reading internal explanations', () => {
    const stalled = {
      ...run,
      agents: { ...run.agents, b: { ...run.agents.b, state: 'error' as const } },
      plan: { status: 'blocked' as const, steps: [
        { id: 'a', status: 'blocked' as const, title: 'Approve the budget', note: 'internal' }
      ], blockedReason: 'Internal evidence' },
      sessionLoop: { specialists: [{ phase: 'blocked' as const, note: 'internal' }] }
    }
    const text = runBriefing('blockers', stalled, 'root')
    expect(text).toMatch(/Approve the budget.*assignment is blocked.*reported an error/)
    expect(text).not.toMatch(/internal/i)
    expect(runBriefing('next', { ...stalled, plan: { ...stalled.plan, steps: [
      { id: 'b', status: 'blocked', title: 'git push origin dev' }
    ] } }, 'root')).not.toMatch(/git push/)
  })

  it('never gives a stale answer to a new turn or reads a specialist, harness or thought as the lead', () => {
    const latest = { ...run, plan: undefined, transcript: [
      lead('old', 'A stale answer.'), user, { ...lead('x', 'harness'), source: 'harness' as const },
      { ...lead('y', 'specialist'), agentId: 'a' },
      { ...lead('z', ''), block: { kind: 'thinking' as const, text: 'hidden' } }
    ] }
    const text = runBriefing('recap', latest, 'root')
    expect(text).toMatch(/new reply yet/)
    expect(text).not.toMatch(/stale|harness|hidden|private|specialist/)
    expect(runBriefing('next', latest, 'root')).toContain('step-by-step plan')
    expect(runBriefing('recap', { ...latest, summary: { status: 'idle', resumedFrom: 'unspoken-id' } }, 'root'))
      .toBe('This is a continued session. I’m ready for your next message.')
  })

  it('can answer about limitations and next steps in a chat with no formal plan', () => {
    const chat = { ...run, plan: undefined, transcript: [
      user, lead('advice', 'I drafted the agenda.\n\nDo not share it yet.\n\nWould you like me to add the estimates?')
    ] }
    expect(runBriefing('next', chat, 'root')).toBe('Would you like me to add the estimates?')
    expect(runBriefing('blockers', chat, 'root')).toContain('Do not share it yet.')
    expect(runBriefing('blockers', { ...chat, transcript: [...chat.transcript, user] }, 'root'))
      .toBe('I don’t see any reported blockers.')
  })

  it.each([
    ['Can you catch me up?', 'recap'], ['What did I miss?', 'recap'], ['What’s next?', 'next'],
    ['Any blockers?', 'blockers'], ['What is holding us up?', 'blockers'], ['Who’s still working?', 'team'],
    ['Read the next part, please.', 'more'], ['Keep reading.', 'more'], ['Cancel my follow up.', 'cancelFollowUp']
  ])('keeps "%s" local, including name, interruption and echo guards', (phrase, action) => {
    expect(voiceCommand(phrase)).toBe(action)
    expect(voiceTurn(phrase, undefined, false, false, true, 'Daniel')).toEqual({ kind: 'ignore' })
    expect(voiceTurn('Daniel, ' + phrase, undefined, false, false, true, 'Daniel')).toEqual({ kind: 'command', action })
    expect(voiceTurn(phrase, 'clipped', false, true).kind).toBe('clarify')
    expect(voiceTurn(phrase, 'echo', true, true).kind).toBe('ignore')
  })

  it('preserves task-specific follow-ups verbatim', () => {
    for (const words of ['What’s next for the client?', 'Who is working on the audit?', 'Catch me up on Brazil.',
      'Keep reading the delivery numbers.', 'Cancel my follow up meeting.', 'Continue.', 'Please run the tests.']) {
      expect(voiceTurn(words, undefined, false, false)).toEqual({ kind: 'message', text: words })
    }
  })
})
