import { describe, expect, it } from 'vitest'
import { limitFor, limitText, sentenceCost, sentenceLimit } from './RunMeta'

describe('the context row sentence cost', () => {
  it('names the run limit beside the cost', () => {
    expect(sentenceCost({ costUsd: 0.6, costSource: 'computed' }, 5)).toBe('$0.600 of $5')
    expect(limitText(2.5)).toBe('$2.50')
  })
  it('never reads an unknown cost as $0, and keeps the limit on screen', () => {
    expect(sentenceCost({ costUsd: null, costSource: 'unknown' }, 1)).toBe('Not priced · limit $1')
    expect(sentenceCost({ costUsd: null, costSource: 'unknown' }, null)).toBe('Not priced')
  })
  it('takes the run limit, then the conversation cap, else none', () => {
    expect(sentenceLimit({ runBudgetUsd: 1, conversationBudgetUsd: 9 })).toBe(1)
    expect(sentenceLimit({ conversationBudgetUsd: 9 })).toBe(9)
    expect(sentenceLimit({})).toBeNull()
    expect(sentenceLimit({ runBudgetUsd: 0 })).toBeNull()
  })
  it('reads like against like once there are earlier sessions: own cap for this session, total cap for the chain', () => {
    const both = { runBudgetUsd: 1, conversationBudgetUsd: 9 }
    expect(limitFor(both, 'chain', false)).toBe(1)
    expect(limitFor(both, 'session', false)).toBe(1)
    expect(limitFor(both, 'chain', true)).toBe(9)
    expect(limitFor(both, 'session', true)).toBe(1)
    expect(limitFor({ runBudgetUsd: 1 }, 'chain', true)).toBeNull()
    expect(limitFor({ conversationBudgetUsd: 9 }, 'session', true)).toBeNull()
  })
  it("falls back to the project's per-run cap when the run carries none (the $1.00 limit set in Settings)", () => {
    expect(sentenceLimit({}, 1)).toBe(1)
    expect(sentenceLimit({ runBudgetUsd: 0.5 }, 1)).toBe(0.5)
    expect(sentenceLimit({ conversationBudgetUsd: 9 }, 1)).toBe(1)
    expect(sentenceLimit({}, null)).toBeNull()
    expect(limitFor({}, 'session', true, 1)).toBe(1)
    expect(limitFor({}, 'chain', true, 1)).toBeNull()
    expect(sentenceCost({ costUsd: 0.0014, costSource: 'computed' }, sentenceLimit({}, 1))).toMatch(/ of \$1$/)
  })
})
