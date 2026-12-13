import { describe, expect, it } from 'vitest'
import type { RunSummary } from '@shared/types'
import { ASSISTANT_SCREEN_COPY, RECENT_LIMIT, dayWord, fillDraft, improveSkillText, recentSessions, sessionStatus } from './assistantHome'
import { isRepeatOnPrimary } from '../components/assistants/useSendKeyGuard'

const NOW = new Date(2026, 11, 13, 15, 0).getTime()
const HOUR = 60 * 60 * 1000

function summary(over: Partial<RunSummary> & Pick<RunSummary, 'id'>): RunSummary {
  return {
    projectId: 'quick',
    kind: 'work',
    status: 'finished',
    prompt: 'Plan my week',
    startedAt: NOW - HOUR,
    totalCostUsd: 0.02,
    usage: { costUsd: 0.02, costSource: 'provider' },
    quick: { scratch: true, folder: '', allowEdits: false, team: 'single' },
    ...over
  } as unknown as RunSummary
}

describe('assistant screen copy', () => {
  it('has the board strings and three chips per screen', () => {
    expect(ASSISTANT_SCREEN_COPY.quick.greeting).toBe('What can I help with?')
    expect(ASSISTANT_SCREEN_COPY.harness.placeholder).toBe('Name a tool or service, or say what you need it for')
    expect(ASSISTANT_SCREEN_COPY.skills.backLabel).toBe('Sessions')
    for (const id of ['quick', 'harness', 'skills'] as const) expect(ASSISTANT_SCREEN_COPY[id].chips).toHaveLength(3)
  })
  it('does not claim "no folder, no team" while those options exist (OPEN-QUESTIONS 24)', () => {
    expect(ASSISTANT_SCREEN_COPY.quick.sentence).not.toMatch(/no folder/i)
  })
})

describe('fillDraft', () => {
  it('replaces an empty draft or an earlier fill, keeps typed text and adds a line', () => {
    expect(fillDraft('', 'Plan my week', [])).toBe('Plan my week')
    expect(fillDraft('  Plan my week ', 'Slack', ['Plan my week'])).toBe('Slack')
    expect(fillDraft('My own words', 'Slack', ['Plan my week'])).toBe('My own words\nSlack')
    expect(fillDraft('My own words  \n', 'Slack', [])).toBe('My own words\nSlack')
  })
  it('names the skill for Improve', () => {
    expect(improveSkillText('Release notes')).toBe('Improve the Release notes skill')
  })
})

describe('sessionStatus', () => {
  it('words every state, a waiting session first', () => {
    expect(sessionStatus({ status: 'running' }, true)).toEqual({ state: 'needs', word: 'Needs you' })
    expect(sessionStatus({ status: 'running' }, false)).toEqual({ state: 'working', word: 'Working' })
    expect(sessionStatus({ status: 'starting' }, false).word).toBe('Working')
    expect(sessionStatus({ status: 'idle' }, false).word).toBe('Your turn')
    expect(sessionStatus({ status: 'finished' }, false)).toEqual({ state: 'done', word: 'Finished' })
    expect(sessionStatus({ status: 'error' }, false)).toEqual({ state: 'failed', word: 'Failed' })
    expect(sessionStatus({ status: 'paused' }, false).word).toBe('Paused')
  })
})

describe('dayWord', () => {
  it('says Today, Yesterday, a weekday, then a date', () => {
    expect(dayWord(NOW - HOUR, NOW)).toBe('Today')
    expect(dayWord(NOW - 24 * HOUR, NOW)).toBe('Yesterday')
    expect(dayWord(NOW - 3 * 24 * HOUR, NOW)).toBe(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(NOW - 3 * 24 * HOUR).getDay()])
    expect(dayWord(new Date(2026, 11, 2, 9).getTime(), NOW)).toBe('2 Dec')
  })
})

describe('recentSessions', () => {
  it('one row per chain, newest first, capped, with the chain cost', () => {
    const a1 = summary({ id: 'a1', sessionId: 's-a', startedAt: NOW - 5 * HOUR, endedAt: NOW - 4 * HOUR, prompt: 'Write my weekly notes' })
    const a2 = summary({ id: 'a2', sessionId: 's-a', resumedFrom: 'a1', startedAt: NOW - 2 * HOUR, endedAt: NOW - HOUR })
    const b = summary({ id: 'b', sessionId: 's-b', startedAt: NOW - 3 * HOUR, endedAt: NOW - 3 * HOUR, prompt: 'Draft a release note' })
    const other = summary({ id: 'x', projectId: 'p1' })
    const { rows, total } = recentSessions([a1, a2, b, other], {}, 'quick', { now: NOW })
    expect(total).toBe(2)
    expect(rows.map((r) => r.runId)).toEqual(['a2', 'b'])
    expect(rows[0].title).toContain('weekly notes')
    expect(rows[0].meta).toBe('Today · finished')
    expect(rows[0].cost.costUsd).toBeCloseTo(0.04)
    const many = Array.from({ length: RECENT_LIMIT + 3 }, (_, i) => summary({ id: `r${i}`, sessionId: `s${i}`, startedAt: NOW - i * HOUR }))
    const capped = recentSessions(many, {}, 'quick', { now: NOW })
    expect(capped.rows).toHaveLength(RECENT_LIMIT)
    expect(capped.total).toBe(RECENT_LIMIT + 3)
  })
  it('a session with an open card reads Needs you, waiting on you', () => {
    const live = summary({ id: 'l', status: 'running', startedAt: NOW - HOUR })
    const { rows } = recentSessions([live], { l: { summary: live, permissions: [{}] } }, 'quick', { now: NOW })
    expect(rows[0].word).toBe('Needs you')
    expect(rows[0].meta).toBe('Today · waiting on you')
  })
  it('never turns an unknown cost into zero', () => {
    const unknown = summary({ id: 'u', totalCostUsd: 0, usage: { costUsd: null, costSource: 'unknown' } as unknown as RunSummary['usage'] })
    const { rows } = recentSessions([unknown], {}, 'quick', { now: NOW })
    expect(rows[0].cost.costUsd).toBeNull()
  })
})

describe('send key guard', () => {
  // A stand-in for an element: `closest` answers whether it sits inside the given selector.
  const inside = (sel: string | null) => ({ closest: (s: string) => (s === sel ? {} : null) })
  it('swallows a held Enter or Space on the primary button only', () => {
    const send = inside('.composer-send')
    expect(isRepeatOnPrimary({ repeat: true, key: 'Enter', target: send })).toBe(true)
    expect(isRepeatOnPrimary({ repeat: true, key: ' ', target: send })).toBe(true)
    expect(isRepeatOnPrimary({ repeat: false, key: 'Enter', target: send })).toBe(false)
    expect(isRepeatOnPrimary({ repeat: true, key: 'Enter', target: inside(null) })).toBe(false)
    expect(isRepeatOnPrimary({ repeat: true, key: 'a', target: send })).toBe(false)
    expect(isRepeatOnPrimary({ repeat: true, key: 'Enter', target: null })).toBe(false)
  })
})
