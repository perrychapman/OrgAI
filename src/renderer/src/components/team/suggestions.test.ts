import { describe, expect, it } from 'vitest'
import { DEFAULT_CHECK_MODE, checkButtonLabel, checkCall, checkedText, emptyCheckText, isRepeatActivation, modeNote, openSuggestion, openSuggestionCount, outsideNote } from './suggestions'
import { clampDockWidth, DOCK_W } from './dockWidth'
import { firstTime } from './teamFilesCues'
import { stopRepeat } from './NoRepeat'

describe('Team assistant: which check spends', () => {
  it('opens on the free Quick check', () => {
    expect(DEFAULT_CHECK_MODE).toBe('quick')
  })
  it('Quick check is the free review call; AI review is the recommend call and spends', () => {
    expect(checkCall('quick')).toEqual({ call: 'review', spends: false })
    expect(checkCall('ai')).toEqual({ call: 'recommend', spends: true })
  })
  it('the AI note states the cost in words, with no figure and no "free"', () => {
    const ai = modeNote('ai')
    expect(ai).toMatch(/Counts toward your usage/)
    expect(ai).not.toMatch(/\$|\d|free/i)
    expect(modeNote('quick')).toMatch(/Free/)
  })
  it('the press that spends says so: Run AI review for the AI check, Check again for the free one (walk 5 M3)', () => {
    expect(checkButtonLabel('quick', false)).toBe('Check again')
    expect(checkButtonLabel('ai', false)).toBe('Run AI review')
    expect(checkButtonLabel('quick', true)).toBe('Checking…')
    expect(checkButtonLabel('ai', true)).toBe('Checking…')
    // The button is described by the note: for the AI review it names the model.
    expect(modeNote('ai')).toMatch(/uses the model/)
    expect(modeNote('quick')).not.toMatch(/model/)
  })
  it('the outside-sources note says it adds no cost, for either check, without a figure', () => {
    expect(outsideNote('quick')).toMatch(/free/)
    expect(outsideNote('ai')).toMatch(/no cost/)
    expect(outsideNote('ai')).not.toMatch(/\$|\d/)
  })
  it('the empty quick result says what was checked, that nothing needs changing and what to do next (walk 5 M4)', () => {
    const q = emptyCheckText('quick', 'the whole team')
    expect(q.heading).toBe('Nothing needs changing for the whole team.')
    expect(q.title).toMatch(/quick check matched your library to what each role does/)
    expect(q.description).toMatch(/Close this window, or choose AI review/)
    expect(q.canChooseAi).toBe(true)
    const a = emptyCheckText('ai', 'Reviewer')
    expect(a.description).toMatch(/press Run AI review/)
    expect(a.canChooseAi).toBe(false)
  })
  it('a held Enter or Space never starts or cancels a check', () => {
    expect(isRepeatActivation({ key: 'Enter', repeat: true })).toBe(true)
    expect(isRepeatActivation({ key: ' ', repeat: true })).toBe(true)
    expect(isRepeatActivation({ key: 'Enter', repeat: false })).toBe(false)
    expect(isRepeatActivation({ key: 'a', repeat: true })).toBe(false)
  })
})

describe('openSuggestionCount', () => {
  const rec = (id: string, candidateId: string) => ({ id, candidateId }) as never
  const result = {
    items: { c1: {}, c2: {}, c3: {} },
    recommendations: [rec('r1', 'c1'), rec('r2', 'c2'), rec('r3', 'c3'), rec('r4', 'gone')]
  } as never
  it('counts open suggestions only: not dismissed, not applied, with an item', () => {
    expect(openSuggestionCount({ result, cards: {}, dismissed: [], dismissedCandidates: [] })).toBe(3)
    expect(openSuggestionCount({ result, cards: { r1: { applied: {} as never } }, dismissed: ['r2'], dismissedCandidates: ['c3'] })).toBe(0)
  })
  it('is zero with nothing held', () => {
    expect(openSuggestionCount({ result: null, cards: {}, dismissed: [], dismissedCandidates: [] })).toBe(0)
  })
})

describe('openSuggestion (the accordion)', () => {
  it('opens the first one by default and keeps the one the user opened', () => {
    expect(openSuggestion(['a', 'b', 'c'], null)).toBe('a')
    expect(openSuggestion(['a', 'b', 'c'], 'b')).toBe('b')
  })
  it('after Apply or Dismiss the next one opens, else the one before', () => {
    expect(openSuggestion(['a', 'c'], 'b', ['a', 'b', 'c'])).toBe('c')
    expect(openSuggestion(['a'], 'c', ['a', 'b', 'c'])).toBe('a')
    expect(openSuggestion([], 'a', ['a'])).toBe(null)
  })
})

describe('checkedText', () => {
  const clock = (): string => '14:05'
  const now = Date.parse('2026-12-13T12:00:00Z')
  it('says when and which kind of check', () => {
    expect(checkedText({ origin: 'review', freeOnly: true, checkedAt: '2026-12-13T11:59:40Z' }, now, clock)).toBe('Checked just now · quick check')
    expect(checkedText({ origin: 'recommend', freeOnly: false, checkedAt: '2026-12-13T10:00:00Z' }, now, clock)).toBe('Checked at 14:05 · AI review')
    // An after-run review that used the model reads as an AI review.
    expect(checkedText({ origin: 'review', freeOnly: false, checkedAt: '2026-12-13T11:59:40Z' }, now, clock)).toMatch(/AI review$/)
  })
  it('is null with no result or a bad date', () => {
    expect(checkedText(null, now, clock)).toBeNull()
    expect(checkedText({ origin: 'review', freeOnly: true, checkedAt: 'nope' }, now, clock)).toBeNull()
  })
})

describe('the Team files card says each line once', () => {
  it('a line is new once per key and text', () => {
    expect(firstTime('k', 'Two changes need approval.')).toBe(true)
    expect(firstTime('k', 'Two changes need approval.')).toBe(false)
    expect(firstTime('k', 'Approve is unlocked.')).toBe(true)
    expect(firstTime('k', null)).toBe(false)
  })
})

describe('stopRepeat', () => {
  it('cancels a held Enter or Space, nothing else', () => {
    let prevented = 0
    const ev = (key: string, repeat: boolean) => ({ key, repeat, preventDefault: () => void prevented++ }) as never
    stopRepeat(ev('Enter', true))
    stopRepeat(ev(' ', true))
    stopRepeat(ev('Enter', false))
    stopRepeat(ev('ArrowDown', true))
    expect(prevented).toBe(2)
  })
})

describe('clampDockWidth', () => {
  it('keeps the dock between 360 and 720 px, 448 by default', () => {
    expect(clampDockWidth(null)).toBe(DOCK_W.def)
    expect(clampDockWidth(100)).toBe(360)
    expect(clampDockWidth(900)).toBe(720)
    expect(clampDockWidth(500.4)).toBe(500)
    expect(clampDockWidth(Number.NaN)).toBe(448)
  })
})
