import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, '..', 'styles', 'motion.css'), 'utf8')

describe('motion.css recipes (app redesign F4)', () => {
  it('defines the new recipes', () => {
    for (const name of ['.motion-draw-rise', '.motion-enter-fast', '.motion-signal', '.motion-chevron-flip', '.motion-grip', '.motion-reorder-item', '.motion-reorder-line']) {
      expect(css).toContain(name)
    }
    expect(css).toContain('@keyframes motion-grow-y')
    expect(css).toContain('@keyframes motion-signal-travel')
  })
  it('uses no literal durations or cubic-bezier easings outside comments', () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).not.toMatch(/(?<![\w.-])(?!0m?s)\d+(\.\d+)?m?s\b/)
    expect(code).not.toMatch(/cubic-bezier/)
  })
  it('stops the signal dot under Pause motion and both reduced-motion switches', () => {
    expect(css).toMatch(/\[data-motion-paused\][^{]*\.motion-signal/)
    expect(css.split('prefers-reduced-motion')[1]).toContain('.motion-signal')
    expect(css.split("data-reduce-motion='on'] :is(")[1]).toContain('.motion-signal')
  })
})
