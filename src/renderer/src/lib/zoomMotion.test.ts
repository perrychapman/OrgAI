import { describe, expect, it } from 'vitest'
import { zoomEaseMs } from './zoomMotion'

describe('zoomEaseMs', () => {
  it('reads --dur-base', () => {
    expect(zoomEaseMs(false, (t) => (t === '--dur-base' ? 160 : 0))).toBe(160)
  })
  it('is 0 under reduced motion', () => {
    expect(zoomEaseMs(true, () => 160)).toBe(0)
  })
})
