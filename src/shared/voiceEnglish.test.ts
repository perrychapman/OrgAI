import { describe, expect, it } from 'vitest'
import { joinsNext, speechSentences, spokenEnglish } from './voiceEnglish'

describe('English pronunciation for spoken replies', () => {
  it('keeps titles, spaced and dotted initials with names without deleting real stops', () => {
    const source = 'Dr. A. J. Smith is in the U.S. office. Ms. R. Chen will call at 3:30 p.m. Then we can talk.'
    expect(speechSentences(source)).toEqual([
      'Dr. A. J. Smith is in the U.S. office.', 'Ms. R. Chen will call at 3:30 p.m.', 'Then we can talk.'
    ])
    expect(spokenEnglish(source)).toBe('doctor A J Smith is in the U S office. miz R Chen will call at 3:30 P M. Then we can talk.')
    expect(spokenEnglish('J.R.R. Tolkien lived in the U.K. He wrote in English.')).toBe('J R R Tolkien lived in the U K. He wrote in English.')
    expect(spokenEnglish('I met A.J. Singh, Ph.D., after lunch.')).toBe('I met A J Singh, P H D, after lunch.')
    expect(spokenEnglish('I am available at 11 AM.')).toBe('I am available at 11 A M.')
    expect(joinsNext('I heard from Dr.', 'Wright today.')).toBe(true)
    expect(joinsNext('I moved to the U.S.', 'The next day…')).toBe(false)
  })
  it('distinguishes initialisms from words and supports plurals and possessives', () => {
    expect(spokenEnglish('Ask IT to send us the US API and GPU IDs.')).toBe("Ask I T to send us the U S A P I and G P U I D's.")
    expect(spokenEnglish('NASA and NATO use JSON, SQL and RAM.')).toBe('NASA and NATO use JSON, SQL and RAM.')
    expect(spokenEnglish('CI/CD, UI/UX, C#, C++, Node.js and .NET.')).toBe('C I C D, U I and U X, C sharp, C plus plus, node J S and dot net.')
    expect(spokenEnglish('OpenAI APIs at example.com')).toBe('open A I A P eyes at example.com')
    expect(spokenEnglish('An API for A. J. Lee', 'ay')).toBe('An ay P I for ay J Lee')
  })
  it('respects numeric punctuation, units and ranges before expanding abbreviations', () => {
    expect(spokenEnglish('Ms. Chen measured 420 ms. We saved 1 ms.')).toBe('miz Chen measured 420 milliseconds. We saved 1 millisecond.')
    expect(spokenEnglish('Version 2.10.1 costs $3.50, down 7.5%.')).toBe('version 2 point 10 point 1 costs $3.50, down 7.5%.')
    expect(spokenEnglish('v2.01.3 runs on 127.0.0.1.')).toBe('version 2 point 0 1 point 3 runs on 127 dot 0 dot 0 dot 1.')
    expect(spokenEnglish('2–4 seconds, 3/5 tests, #42, 1 GB and 8 MB.')).toBe('2 to 4 seconds, 3 out of 5 tests, number 42, 1 gigabyte and 8 megabytes.')
    expect(spokenEnglish('1200 × 800 at 2× and 20°C')).toBe('1200 by 800 at 2 times and 20 degrees Celsius')
  })
  it('turns punctuation into natural phrasing rather than literal symbols', () => {
    expect(spokenEnglish('Wait… really?! Yes — today!')).toBe('Wait, really? Yes, today!')
    expect(spokenEnglish('Compare A vs. B, e.g., the CPU & GPU.')).toBe('Compare A versus B, for example, the C P U and G P U.')
    expect(spokenEnglish('No. 5, i.e. the fifth issue.')).toBe('number 5, that is, the fifth issue.')
  })
})

it('preserves the direction of comparisons in spoken technical updates', () => {
  expect(spokenEnglish('latency < 200 ms or >300ms')).toBe('latency less than 200 milliseconds or greater than 300 milliseconds')
  expect(spokenEnglish('x<=5, y ≥ 2, z != 1')).toBe('x less than or equal to 5, y greater than or equal to 2, z not equal to 1')
  expect(spokenEnglish('x>=2 || y≤1')).toBe('x greater than or equal to 2 or y less than or equal to 1')
  expect(spokenEnglish('build -> deploy | log')).toBe('build to deploy pipe log')
})
