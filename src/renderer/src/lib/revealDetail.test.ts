import { describe, expect, it } from 'vitest'
import { detailIsUnderList, headingNeedsReveal } from './revealDetail'

describe('headingNeedsReveal', () => {
  it('scrolls a heading that is above the window or in its lower half, not one already in the upper half', () => {
    expect(headingNeedsReveal(700, 640)).toBe(true)
    expect(headingNeedsReveal(462, 640)).toBe(true)
    expect(headingNeedsReveal(-20, 640)).toBe(true)
    expect(headingNeedsReveal(200, 640)).toBe(false)
  })
})

describe('detailIsUnderList', () => {
  it('is true when the detail starts at or below the list bottom', () => {
    expect(detailIsUnderList({ bottom: 400 }, { top: 420 })).toBe(true)
    expect(detailIsUnderList({ bottom: 400 }, { top: 400 })).toBe(true)
  })
  it('is false when the detail sits beside the list', () => {
    expect(detailIsUnderList({ bottom: 400 }, { top: 120 })).toBe(false)
  })
})
