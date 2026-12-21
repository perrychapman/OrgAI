import { describe, expect, it } from 'vitest'
import { prepareNaturalText, TEAM_VOCABULARY } from './naturalText'

describe('natural voice text preparation', () => {
  it('keeps team words intact for both accent-specific pronunciation lists', () => {
    for (const { text } of Object.values(TEAM_VOCABULARY)) {
      const words = new Set(text.trimEnd().split('\n').map(line => line.split(' ')[0]))
      expect(prepareNaturalText('Jarvis, agents, subagents, teammates, dependencies.', words))
        .toBe('Jarvis, agents, subagents, teammates, dependencies.')
      expect(prepareNaturalText('What’s GitHub?', words)).toBe("What's GitHub?")
    }
  })
  it('keeps ordinary words, contractions and numeric formats for the local normalizer', () => {
    const lexicon = new Set(['actions', "don't", 'at', 'on', 'december', 'cost', 'pay', 'that', 'is'])
    expect(prepareNaturalText('Actions don’t cost $3.50. Pay at 4:30 on December 21st.', lexicon))
      .toBe("Actions don't cost $3.50. Pay at 4:30 on December 21st.")
    expect(prepareNaturalText('That’s December 21ST.', lexicon)).toBe('that is December 21st.')
  })

  it('speaks technical aliases and spells unknown words without dropping neighbouring numbers', () => {
    const lexicon = new Set(['git', 'hub', 'actions', 'version', 'point', 'configuration', 'dot', 'jason'])
    expect(prepareNaturalText('GitHub Actions version 2.1: config.json, CPU7.', lexicon))
      .toBe('git hub Actions version 2 point 1: configuration dot jason, C P U 7.')
  })
})
