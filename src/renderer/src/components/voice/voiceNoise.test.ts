import { expect, it } from 'vitest'
import { speechOnly, sustainedLevel } from './voiceNoise'

it('keeps the full RMS of variable soft speech', () => {
  const frame = new Float32Array(1024).fill(0.003).fill(0.025, 0, 128)
  expect(sustainedLevel(frame)).toBeCloseTo(Math.sqrt((14 * 0.003 ** 2 + 2 * 0.025 ** 2) / 16), 7)
})

it('removes incidental captions and preserves the spoken request', () => {
  expect(speechOnly('(upbeat music) Can we try that? [BLANK_AUD')).toBe('Can we try that?')
  expect(speechOnly('(clicking) [BLANK_AUDIO] ♪ ...')).toBe('')
  expect(speechOnly('Play music (quietly) and print [value]')).toBe('Play music (quietly) and print [value]')
  expect(speechOnly('Print  [noise]')).toBe('Print  [noise]')
})
