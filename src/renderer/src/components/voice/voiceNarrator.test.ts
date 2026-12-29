import { describe, expect, it } from 'vitest'
import { STUDIO_LINES } from '@shared/voiceCues'
import { conversationText, streamOpening } from './conversationText'
import { progressCheck, teamUpdate, VoiceNarrator } from './voiceNarrator'
import { voiceCommand } from './voiceRun'

const lead = { id: 'root', parentId: null, name: 'Orchestrator', state: 'thinking' as const }
const review = { id: 'review', parentId: 'root', name: 'Reviewer', state: 'tool' as const }
const coding = { id: 'code', parentId: 'root', name: 'Build lead', state: 'delegating' as const }
const run = (text = '') => ({ summary: { status: 'running' }, partial: { root: text }, agents: { root: lead } })

describe('conversational speech', () => {
  it('acknowledges a cold start once and leaves the real answer intact', () => {
    const narrator = new VoiceNarrator(1000)
    const done = { ...run(), summary: { status: 'idle' } }
    const replies = [{ id: 'reply', text: 'Your changes are ready.' }]
    expect(narrator.preparing(1200, run(), 'root', [])).toBeUndefined()
    expect(narrator.preparing(1500, run(), 'root', [])).toBe(STUDIO_LINES.warming)
    narrator.finished(3000)
    expect(narrator.preparing(9000, done, 'root', replies)).toBeUndefined()
    expect(narrator.preparing(12000, done, 'root', [])).toBeUndefined()
    expect(narrator.preparing(12000, done, 'root', replies)).toBe(STUDIO_LINES.finishing)
    expect(narrator.preparing(26000, done, 'root', replies)).toBeUndefined()
    expect(narrator.next(27000, done, 'root', replies, new Set(), true)).toEqual({ kind: 'answer', text: replies[0].text })
  })
  it('never says it is waiting for a first update over agent work, partial speech or a reply', () => {
    const narrator = new VoiceNarrator(0)
    narrator.preparing(500, run(), 'root', [])
    narrator.finished(2000)
    expect(narrator.preparing(12000, { ...run(), agents: { review } }, 'root', [])).toBeUndefined()
    expect(narrator.preparing(12000, run('Here is'), 'root', [])).toBeUndefined()
    expect(narrator.preparing(12000, run(), 'root', [{ id: 'one', text: 'Done.' }])).toBeUndefined()
    expect(narrator.preparing(12000, run(), 'root', [])).toBe(STUDIO_LINES.pending)
    expect(narrator.preparing(22000, run(), 'root', [])).toBeUndefined()
  })
  it('leaves technical detail on screen, retaining a material caveat and the decision', () => {
    const answer = "The build passed. I found one issue.\n\n## Artifacts\n- `C:\\repo\\release.exe`\n- [Files](https://example.com)\n\n~~~ts\nconsole.log('ignore this')\n~~~\n\nSigning failed on Windows.\n\nDo you want me to retry?"
    expect(conversationText(answer)).toBe('The build passed. I found one issue. Signing failed on Windows. Do you want me to retry?')
    expect(conversationText('The report is ready.\n\n| File | Size |\n|---|---|\n| private.txt | 3 KB |')).toBe('The report is ready.')
    expect(conversationText('~~~js\nconsole.log("nothing spoken")\n~~~')).toBe('I’ve put the code in the conversation.')
    expect(conversationText('**Summary:** Playback now starts in 410ms.')).toBe('Playback now starts in 410 milliseconds.')
  })
  it('keeps conversational text intact and avoids reading internal paths or commands aloud', () => {
    expect(conversationText('Not yet. Can you give me another minute?')).toBe('Not yet. Can you give me another minute?')
    expect(conversationText('I fixed `src/index.ts` and ran `npm test`.')).toBe('I fixed the file and ran the command.')
    expect(conversationText('Here are the results.\n\n## Details\n- First detail\n- Second detail')).toBe('First detail. Second detail')
    expect(conversationText('Done!\n\nThe build passed.\n\nOnly use it locally.')).toBe('The build passed. Only use it locally.')
    expect(streamOpening('Here are the results. The ')).toBe('')
  })
  it('keeps prohibitions and conditions even when they appear below lengthy detail', () => {
    const first = 'The migration script is ready.'
    for (const warning of ['Do not run it against production.', 'Never deploy it.', 'Only if the backup succeeds.', 'You must not use it.']) {
      expect(conversationText(first + '\n\n' + 'A detail. '.repeat(34) + warning)).toBe(first + ' ' + warning)
    }
    const huge = first + '\n\nDo not ' + 'proceed '.repeat(65)
    expect(conversationText(huge)).toBe(first + ' Do not ' + 'proceed '.repeat(65).trim())
  })
  it('takes only an unambiguous spoken sentence from a growing visible reply', () => {
    expect(streamOpening('The release is ready. The checks')).toBe('The release is ready.')
    expect(streamOpening('The release is ready.\n\n## Files')).toBe('The release is ready.')
    for (const input of ['The release is rea', 'The release is ready.', 'You should call Dr. Jane', 'Read `settings.txt`. Then go',
      'I checked https://example.com. Here', '## Summary\nThe release is ready. Another sentence']) expect(streamOpening(input)).toBe('')
  })
  it('joins a busy stream without replaying an existing opening and still speaks the new restriction', () => {
    const reader = new VoiceNarrator(0)
    const spoken = new Set<string>()
    const prior = run('The review is complete. Check')
    reader.join(prior.partial.root)
    expect(reader.next(10, prior, 'root', [], spoken, false)).toBeUndefined()
    expect(reader.next(310, prior, 'root', [], spoken, false)).toBeUndefined()
    const final = [{ id: 'a', text: 'The review is complete. Check the configuration before publishing.' }]
    expect(reader.next(600, run(), 'root', final, spoken, false)).toEqual({ kind: 'answer', text: 'Check the configuration before publishing.' })
    expect(reader.next(650, run(), 'root', final, spoken, false)).toBeUndefined()
  })

  it('keeps a corrected opening and never swallows a later reply after joining', () => {
    const reader = new VoiceNarrator(0)
    const spoken = new Set<string>()
    reader.join('The release is ready. The')
    const corrected = [{ id: 'a', text: 'The release is blocked.' }]
    expect(reader.next(600, run(), 'root', corrected, spoken, true)?.text).toBe('The release is blocked.')
    const incoming = run('The next review is done. More')
    expect(reader.next(650, incoming, 'root', corrected, spoken, true)).toBeUndefined()
    expect(reader.next(930, incoming, 'root', corrected, spoken, true)?.text).toBe('The next review is done.')
  })

  it('starts early, never speaks another agent and reads only the new part at completion', () => {
    const reader = new VoiceNarrator(100)
    const spoken = new Set<string>()
    const next = (now: number, text: string, final?: string) => reader.next(now, run(text), 'root', final ? [{ id: 'a', text: final }] : [], spoken, true)
    expect(reader.next(250, { ...run(), partial: { other: 'Never speak a report. Here' } }, 'root', [], spoken, true)).toBeUndefined()
    expect(next(300, 'The release is ready. The')).toBeUndefined()
    expect(next(520, 'The release is ready. The checks')).toEqual({ kind: 'opening', text: 'The release is ready.' })
    expect(next(600, 'The release is ready. The checks passed.')).toBeUndefined()
    expect(next(900, '', 'The release is ready. The checks passed.')).toEqual({ kind: 'answer', text: 'The checks passed.' })
    expect(next(1100, '', 'The release is ready. The checks passed.')).toBeUndefined()
  })
  it('honors a skip even if the initial sentence streamed before a whole block', () => {
    const reader = new VoiceNarrator(1)
    const spoken = new Set<string>()
    const stream = run('I found the problem. There is')
    reader.next(10, stream, 'root', [], spoken, true)
    expect(reader.next(280, stream, 'root', [], spoken, true)?.kind).toBe('opening')
    reader.skipReply()
    reader.finished(600)
    const final = [{ id: 'a', text: 'I found the problem. There is more.' }]
    expect(reader.next(900, run(), 'root', final, spoken, true)).toBeUndefined()
    expect(spoken.has('a')).toBe(true)
  })
  it('still plays a new conclusion when someone speaks over the opening', () => {
    const reader = new VoiceNarrator(0)
    const spoken = new Set<string>()
    const streaming = run('I found the issue. The')
    reader.next(100, streaming, 'root', [], spoken, true)
    expect(reader.next(330, streaming, 'root', [], spoken, true)?.text).toBe('I found the issue.')
    reader.finished(800)
    const final = [{ id: 'a', text: 'I found the issue. The build is still blocked.' }]
    expect(reader.next(1200, run(), 'root', final, spoken, true)?.text).toBe('The build is still blocked.')
  })
  it('drops an obsolete announcement before playback when the facts change or the lead answers', () => {
    const state = { ...run(), transcript: [] }
    const valid = progressCheck(state, 'root')
    expect(valid(state)).toBe(true)
    expect(valid({ ...state, agents: { root: lead, review } })).toBe(false)
    expect(valid({ ...state, summary: { status: 'idle' } })).toBe(false)
    expect(valid({ ...state, transcript: [{ id: 'done', at: 1, agentId: 'root', block: { kind: 'text', text: 'All done.' } }] })).toBe(false)
    expect(valid({ ...state, partial: { root: 'Ready' } })).toBe(false)
  })
  it('checks an opening again after synthesis, including a corrected qualification', () => {
    const reader = new VoiceNarrator(10)
    const spoken = new Set<string>()
    const live = { ...run('The build is passing. Here'), transcript: [] }
    reader.next(100, live, 'root', [], spoken, true)
    const intro = reader.next(350, live, 'root', [], spoken, true)!
    const correction = 'The build is failing. Here is why.'
    const check = reader.guard(intro, live, 'root', () => ({ ...run(correction), transcript: [] }))
    expect(check?.()).toBe(false)
    expect(reader.next(1000, run(), 'root', [{ id: 'b', text: correction }], spoken, true)?.text).toBe(correction)
  })
  it('fills real quiet periods, leaves room for answers and avoids repetitive check-ins', () => {
    const reader = new VoiceNarrator(1000)
    const marked = new Set<string>()
    const next = (at: number, state = run(), enabled = true) => reader.next(at, state, 'root', [], marked, enabled)
    expect(next(3000)).toBeUndefined()
    expect(next(3500, run(), false)).toBeUndefined()
    expect(next(3500)).toEqual({ kind: 'progress', text: 'I’m on it.' })
    reader.finished(4500)
    const team = { ...run(), agents: { root: lead, review, coding } }
    expect(next(7000, team)).toBeUndefined()
    expect(next(14000, team)?.text).toMatch(/reviewer and the build lead are working/)
    reader.finished(15000)
    expect(next(25000, team)).toBeUndefined()
    expect(next(45100, team)?.text).toContain('waiting for an update')
    expect(next(99000, team)).toBeUndefined()
    expect(next(130000, { ...run(), summary: { status: 'idle' } })).toBeUndefined()
    const immediate = new VoiceNarrator(200)
    expect(immediate.next(4150, run(), 'root', [{ id: 'x', text: 'A real answer' }], new Set(), true)?.kind).toBe('answer')
  })
  it('uses observed progress without speaking raw tool arguments or error details', () => {
    const leadIn = new VoiceNarrator(0)
    const snapshot = { ...run(), agents: { root: lead, review } }
    leadIn.finished(3000)
    expect(leadIn.next(7000, snapshot, 'root', [], new Set(), true)).toBeUndefined()
    expect(leadIn.next(7900, snapshot, 'root', [], new Set(), true)?.text).toContain('reviewer')
    expect(teamUpdate([{ ...lead, state: 'tool', activityKind: 'search' }], 'root')).toMatch(/searching/)
    expect(teamUpdate([lead, { ...review, state: 'error' }], 'root')).toContain('reported an error')
    expect(teamUpdate([lead, { ...review, name: 'https://unsafe' }], 'root')).toBe('One agent is working on it.')
    expect(teamUpdate([lead], 'root', { status: 'blocked', steps: [] })).toContain('blocker')
    expect(voiceCommand('Quiet updates')).toBe('quiet')
    expect(voiceCommand('Assistant, resume updates.')).toBe('updates')
    expect(voiceCommand('Read the full reply.')).toBe('full')
    expect(voiceCommand('How’s it going?')).toBe('status')
    expect(voiceCommand('Assistant, what are you working on?')).toBe('status')
    expect(voiceCommand('Any updates on the database?')).toBeUndefined()
    expect(voiceCommand('Could you repeat that?')).toBe('repeat')
  })

  it('waits for nested spawns to settle and never delays an answer or plan blocker', () => {
    const narrator = new VoiceNarrator(100)
    const spoken = new Set<string>()
    narrator.finished(1000)
    const state = (count: number) => ({
      ...run(), agents: { root: lead, ...Object.fromEntries(Array.from({ length: count }, (_, i) => [
        'r' + i, { ...review, id: 'r' + i, parentId: i < 2 ? 'root' : 'r0' }
      ])) }
    })
    for (let n = 0; n <= 6; n++) {
      expect(narrator.next(5000 + n * 450, state(n), 'root', [], spoken, true)).toBeUndefined()
    }
    expect(narrator.next(8900, state(6), 'root', [], spoken, true)?.text).toContain('6 agents')
    narrator.finished(9600)
    expect(narrator.next(19800, state(7), 'root', [], spoken, true)).toBeUndefined()
    expect(narrator.next(19801, { ...state(7), plan: { status: 'blocked', steps: [] } }, 'root', [], spoken, true)?.text).toContain('blocker')
    expect(narrator.next(19802, state(8), 'root', [{ id: 'done', text: 'All done.' }], spoken, true)?.text).toBe('All done.')
  })

  it('allows a corrected progress cue when the roster changed during synthesis', () => {
    const narrator = new VoiceNarrator(0)
    const state = { ...run(), transcript: [], agents: { root: lead, review } }
    const next = { ...state, agents: { ...state.agents, coding } }
    const spoken = new Set<string>()
    const item = narrator.next(2400, state, 'root', [], spoken, true)!
    expect(narrator.guard(item, state, 'root', () => next)?.()).toBe(false)
    narrator.finished(3000)
    expect(narrator.next(3100, next, 'root', [], spoken, true)).toBeUndefined()
    expect(narrator.next(7900, next, 'root', [], spoken, true)?.text).toContain('build lead')
  })
})
