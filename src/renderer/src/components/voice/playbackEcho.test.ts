import { expect, it } from 'vitest'
import { playbackEchoMatcher } from './playbackEcho'

function playedAudio(length = 10_000) {
  let state = 2147483647
  let smoothed = 0
  return Float32Array.from({ length }, (_, i) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    smoothed = .8 * smoothed + .2 * (state / 2 ** 31 - .5)
    return .075 * smoothed + .04 * Math.sin(i * (.065 + i * .000002)) + .012 * Math.sin(i * .42)
  })
}

it.each([32, 178, 515])('matches a delayed acoustic copy at %d ms from a 48 kHz reference', delayMs => {
  const { matches: matchesPlayback } = playbackEchoMatcher()
  const source = playedAudio()
  const reference = Float32Array.from({ length: source.length * 3 }, (_, i) => source[Math.floor(i / 3)])
  const start = source.length - delayMs * 16 - 1024
  const expected = Float32Array.from({ length: 1024 }, (_, i) => .6 * source[start + i] + .24 * source[start + i - 1])
  expect(matchesPlayback(expected, { samples: reference, sampleRate: 48_000 })).toBe(true)
})

it('matches a direct path and a weaker reflection while preserving the microphone frame', () => {
  const { matches: matchesPlayback } = playbackEchoMatcher()
  const reference = { samples: playedAudio(), sampleRate: 16_000 }
  const mic = Float32Array.from({ length: 1024 }, (_, i) => .75 * reference.samples[i + 7500] + .2 * reference.samples[i + 4200])
  const original = mic.slice()
  expect(matchesPlayback(mic, reference)).toBe(true)
  expect(mic).toEqual(original)
})

it('extends the drain only after two playback frames verify the same long delay', () => {
  const echo = playbackEchoMatcher()
  const source = playedAudio(12_000)
  const first = { samples: source.subarray(0, 11_000), sampleRate: 16_000 }
  const next = { samples: source.subarray(0, 11_512), sampleRate: 16_000 }
  const capture = ({ samples }: typeof first) => samples.slice(samples.length - 8192 - 1024, samples.length - 8192)
  expect(echo.matches(capture(first), first)).toBe(true)
  expect(echo.settlingMs()).toBe(220)
  expect(echo.matches(capture(next), next)).toBe(true)
  expect(echo.settlingMs()).toBeGreaterThanOrEqual(530)
  const frozen = { samples: next.samples, sampleRate: 16_000 }
  const following = source.slice(next.samples.length - 8192, next.samples.length - 8192 + 1024)
  expect(echo.matches(following, frozen, 1024)).toBe(true)
})

it('allows a probe for a soft brief sound mixed into echo', () => {
  const { matches: matchesPlayback } = playbackEchoMatcher()
  const reference = { samples: playedAudio(), sampleRate: 16_000 }
  const mic = Float32Array.from({ length: 1024 }, (_, i) => .8 * reference.samples[i + 4250] +
    (i > 300 && i < 460 ? .006 * Math.sin(i * .91) : 0))
  expect(matchesPlayback(mic, reference)).toBe(false)
})

it('allows a probe for quiet independent speech-like audio and absent or invalid reference data', () => {
  const { matches: matchesPlayback } = playbackEchoMatcher()
  const mic = playedAudio(1024)
  expect(matchesPlayback(mic, { samples: playedAudio(), sampleRate: 16000 })).toBe(true)
  const other = Float32Array.from({ length: 1024 }, (_, i) => .004 * Math.sin(i * (.216 + i * .00011)))
  expect(matchesPlayback(other, { samples: playedAudio(), sampleRate: 16_000 })).toBe(false)
  expect(matchesPlayback(mic, undefined)).toBe(false)
  expect(matchesPlayback(mic, { samples: new Float32Array(4096), sampleRate: 48_000 })).toBe(false)
  expect(matchesPlayback(mic, { samples: playedAudio(), sampleRate: NaN })).toBe(false)
})
