import { describe, expect, it } from 'vitest'
import { DECISION_SETTLE_MS, decisionsShown, kindIcon, placeMarks, pressAllowed, showsWho, streamMarks } from './liveStream'

describe('decisionsShown', () => {
  it('needs the Conversation tab, and on the chart an open panel', () => {
    expect(decisionsShown({ layout: 'canvas', dockState: 'open', tab: undefined })).toBe(true)
    expect(decisionsShown({ layout: 'canvas', dockState: 'open', tab: 'usage' })).toBe(false)
    expect(decisionsShown({ layout: 'canvas', dockState: 'hidden', tab: 'transcript' })).toBe(false)
    expect(decisionsShown({ layout: 'canvas', dockState: 'rail', tab: 'transcript' })).toBe(false)
    expect(decisionsShown({ layout: 'conversation', dockState: undefined, tab: 'transcript' })).toBe(true)
    expect(decisionsShown({ layout: 'conversation', dockState: undefined, tab: 'plan' })).toBe(false)
  })
})

describe('pressAllowed', () => {
  it('blocks a click on a card that changed during the press', () => {
    expect(pressAllowed(1000, 0, 1100)).toBe(true)
    expect(pressAllowed(1000, 1050, 1100)).toBe(false)
  })
  it('blocks the second click of a double click right after a change, not a single click', () => {
    expect(pressAllowed(1000, 900, 1100, 2)).toBe(false)
    expect(pressAllowed(1000, 900, 1100, 1)).toBe(true)
    expect(pressAllowed(2000, 900, 2100, 2)).toBe(DECISION_SETTLE_MS < 1200)
  })
})

describe('stream marks', () => {
  it('maps tool kinds onto the kit icons, unknown to run', () => {
    expect(kindIcon('edit')).toBe('edit')
    expect(kindIcon('agent')).toBe('handoff')
    expect(kindIcon('permission')).toBe('decision')
    expect(kindIcon(undefined)).toBe('run')
    expect(kindIcon('nonsense')).toBe('run')
  })
  it('shows who on the first item and whenever the agent changes', () => {
    expect(showsWho(null, 'a')).toBe(true)
    expect(showsWho('a', 'a')).toBe(false)
    expect(showsWho('a', 'b')).toBe(true)
  })
  it('builds steps and hand-offs from times that exist, never invented', () => {
    const marks = streamMarks({
      steps: [{ id: 's1', title: 'Rename', startedAt: 50 }, { id: 's2', title: 'Test' }],
      agents: [{ id: 'root', parentId: null, startedAt: 0, label: 'Orchestrator' }, { id: 'a', parentId: 'root', startedAt: 40, label: 'Implementer' }, { id: 'b', parentId: 'root', label: 'Tester' }],
      labelOf: (id) => (id === 'root' ? 'Orchestrator' : undefined)
    })
    expect(marks.map((m) => m.text)).toEqual(['Orchestrator handed work to Implementer', 'Step 1 of 2 · Rename'])
  })
  it('places marks before the first item at or after their time', () => {
    const m = placeMarks([10, 20, 30], [{ key: 'x', at: 15, kind: 'step', text: '' }, { key: 'y', at: 99, kind: 'step', text: '' }])
    expect([...m.entries()].map(([i, l]) => [i, l.map((x) => x.key)])).toEqual([[1, ['x']], [3, ['y']]])
  })
})
