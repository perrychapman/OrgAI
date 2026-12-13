import { describe, expect, it } from 'vitest'
import { limitText, sentenceCost, sentenceLimit } from './RunMeta'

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
})
