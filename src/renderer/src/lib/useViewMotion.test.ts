import { expect, it } from 'vitest'
import { nextViewPhase } from './useViewMotion'

it('keeps first paint, restoration and updates within the same view still', () => {
  expect(nextViewPhase('home', 'home', undefined)).toBeUndefined()
  expect(nextViewPhase('run', null, 'a')).toBeUndefined()
  expect(nextViewPhase(null, 'run', undefined)).toBeUndefined()
  expect(nextViewPhase('run', 'run', 'b')).toBe('b')
})

it('restarts on every switch including rapid returns to the previous view', () => {
  const first = nextViewPhase('grid', 'list', undefined)
  const back = nextViewPhase('list', 'grid', first)
  expect(first).toBe('a')
  expect(back).toBe('b')
  expect(nextViewPhase('grid', 'list', back)).toBe(first)
})
