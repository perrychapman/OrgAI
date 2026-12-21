import { describe, expect, it } from 'vitest'
import { pronunciations } from './pronunciations'
import { echoOfReply, spokenPhrases } from './voiceText'
import { streamOpening } from './conversationText'

describe('personal pronunciation list', () => {
  it('applies literal case-sensitive terms, with longest first and no recursion', () => {
    const dict = pronunciations('ACME = ack me\nACME Lab = the lab\nC++ = see plus plus\nack = change\nA.J. = jay')
    expect(dict.invalid).toEqual([])
    expect(dict.apply('ACME Lab, ACME, Acme, C++ or A.J.?')).toBe('the lab, ack me, Acme, see plus plus or jay?')
    expect(dict.apply('ACMECorp and ACME_test')).toBe('ACMECorp and ACME_test')
  })
  it('keeps valid lines while flagging mistakes and bounding output', () => {
    const dict = pronunciations('A = a long version\noops\nA = duplicate\n.* = regex\nName =')
    expect(dict.invalid).toEqual([2, 3, 4, 5])
    expect(dict.apply('A A', 3)).toBe('A A')
    expect(dict.apply('A A', 16)).toBe('a long version A')
  })
  it('carries initials across phrase boundaries and recognizes their spoken echo', () => {
    const source = 'The reviewer signed off on everything yesterday. Dr. A. J. Smith checked the U.S. release. We can move forward.'
    for (const delivery of ['expressive','conversational','steady'] as const) {
      const chunks = [...spokenPhrases(source, delivery)]
      expect(chunks.join(' ')).toBe(source)
      expect(chunks.some(s=>s.includes('Dr. A. J. Smith'))).toBe(true)
    }
    expect(streamOpening('I will check with Dr. J. Smith')).toBe('')
    expect(echoOfReply('Doctor A J Smith checked the A P I', 'Dr. A.J. Smith checked the API.')).toBe(true)
  })
})
