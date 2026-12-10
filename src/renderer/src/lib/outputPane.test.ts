import { describe, expect, it } from 'vitest'
import { BURST_CAP_MS, BURST_QUIET_MS, LIVE_WINDOW_MS, decideAutoOpen, inArrivalOrder, newFilesText, paneMode, paneWidth, paneWidthBounds, readSavedWidth, toggleLabel, burstStep, type PaneState } from './outputPane'

describe('paneMode / paneWidth', () => {
  it('takes over under 560 px of stage', () => {
    expect(paneMode(559)).toBe('takeover')
    expect(paneMode(560)).toBe('beside')
    expect(paneWidth(500)).toBe(500)
    expect(paneWidth(500, 900)).toBe(500)
  })
  it('beside: 45% clamped to 380..680, never more than S - 200', () => {
    expect(paneWidth(780)).toBe(380)
    expect(paneWidth(960)).toBe(432)
    expect(paneWidth(1340)).toBe(603)
    expect(paneWidth(2000)).toBe(680)
    expect(paneWidth(560)).toBe(360)
    for (const s of [560, 600, 700, 900, 1400, 3000]) expect(paneWidth(s)).toBeLessThanOrEqual(s - 200)
  })
  it('a dragged width is clamped to [320, S - 120]', () => {
    expect(paneWidth(1000, 100)).toBe(320)
    expect(paneWidth(1000, 500)).toBe(500)
    expect(paneWidth(1000, 950)).toBe(880)
    expect(paneWidth(1000, Number.NaN)).toBe(450)
    expect(paneWidthBounds(1000)).toEqual({ min: 320, max: 880 })
    // The 1100x720 stage (about 600 px) still gives the handle room to travel.
    expect(paneWidthBounds(600)).toEqual({ min: 320, max: 480 })
    expect(paneWidth(600, 900)).toBe(480)
    // A window that shrinks clamps a saved width to the new bounds.
    expect(paneWidth(560, 700)).toBe(440)
    expect(paneWidthBounds(Number.NaN)).toEqual({ min: 0, max: 0 })
  })
  it('reads the saved width defensively', () => {
    expect(readSavedWidth({ getItem: () => '420' })).toBe(420)
    expect(readSavedWidth({ getItem: () => 'x' })).toBeNull()
    expect(readSavedWidth({ getItem: () => null })).toBeNull()
    expect(
      readSavedWidth({
        getItem: () => {
          throw new Error('no')
        }
      })
    ).toBeNull()
  })
})

describe('burstStep', () => {
  it('starts, continues within 4 s, ends after quiet or the 20 s cap', () => {
    const a = burstStep(null, 1000)
    expect(a.fresh).toBe(true)
    const b = burstStep(a.burst, 1000 + BURST_QUIET_MS)
    expect(b.fresh).toBe(false)
    expect(burstStep(b.burst, b.burst.lastAt + BURST_QUIET_MS + 1).fresh).toBe(true)
    let burst = a.burst
    let t = 1000
    while (t < 1000 + BURST_CAP_MS) {
      t += 3000
      const s = burstStep(burst, t)
      burst = s.burst
      if (t - 1000 > BURST_CAP_MS) expect(s.fresh).toBe(true)
    }
  })
})

describe('decideAutoOpen', () => {
  const now = 1_000_000
  const base: PaneState = { setting: true, closedByUser: false, open: false, shownId: null, engaged: false }
  const arr = { outputId: 'o1', kind: 'markdown' as const, at: now - 100 }
  it('opens a live previewable arrival on a closed pane', () => {
    expect(decideAutoOpen(base, arr, true, now)).toBe('open')
  })
  it('history never opens', () => {
    expect(decideAutoOpen(base, { ...arr, at: now - LIVE_WINDOW_MS - 1 }, true, now)).toBe('none')
    expect(decideAutoOpen(base, { ...arr, at: Number.NaN }, true, now)).toBe('none')
  })
  it('setting off, closed by the user and kinds with no preview only count', () => {
    expect(decideAutoOpen({ ...base, setting: false }, arr, true, now)).toBe('count')
    expect(decideAutoOpen({ ...base, closedByUser: true }, arr, true, now)).toBe('count')
    expect(decideAutoOpen(base, { ...arr, kind: 'pdf' }, true, now)).toBe('count')
    expect(decideAutoOpen(base, { ...arr, kind: 'other' }, true, now)).toBe('count')
  })
  it('an open pane switches on a fresh burst when not engaged, else strips', () => {
    const open = { ...base, open: true, shownId: 'o0' }
    expect(decideAutoOpen(open, arr, true, now)).toBe('switch')
    expect(decideAutoOpen(open, arr, false, now)).toBe('strip')
    expect(decideAutoOpen({ ...open, engaged: true }, arr, true, now)).toBe('strip')
  })
  it('a new version of the shown output follows unless engaged', () => {
    const open = { ...base, open: true, shownId: 'o1' }
    expect(decideAutoOpen(open, arr, false, now)).toBe('follow')
    expect(decideAutoOpen({ ...open, engaged: true }, arr, false, now)).toBe('stale')
  })
})

describe('copy', () => {
  it('words counts', () => {
    expect(newFilesText(1)).toBe('1 more file arrived')
    expect(newFilesText(2)).toBe('2 more files arrived')
    expect(toggleLabel(0)).toBe('Files')
    expect(toggleLabel(2)).toBe('Files, 2 new')
  })
})

describe('inArrivalOrder (M4: "1 of 5" is the file made first)', () => {
  const o = (id: string, createdAt: number) => ({ id, createdAt })
  it('sorts oldest first by createdAt, whatever the list order', () => {
    expect(inArrivalOrder([o('c', 30), o('a', 10), o('b', 20)]).map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })
  it('keeps the reverse of a newest-first list for ties', () => {
    expect(inArrivalOrder([o('c', 10), o('b', 10), o('a', 10)]).map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })
  it('does not change its input', () => {
    const input = [o('b', 2), o('a', 1)]
    inArrivalOrder(input)
    expect(input.map((x) => x.id)).toEqual(['b', 'a'])
  })
})
