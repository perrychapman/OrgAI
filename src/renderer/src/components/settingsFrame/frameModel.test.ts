import { describe, expect, it } from 'vitest'
import type { SettingsSearchHit } from '../../lib/settingsSearch'
import { navKeyTarget, orderHitsForArea, SAVED_FADE_MS, SAVED_VISIBLE_MS, savedNoteView, scrollLeftToShow } from './frameModel'

describe('savedNoteView', () => {
  const at = 1_000_000
  it('is empty while idle', () => {
    expect(savedNoteView({ state: 'idle' }, at)).toEqual({ phase: 'idle', text: '' })
  })
  it('says Saving… while a save runs', () => {
    expect(savedNoteView({ state: 'saving' }, at).text).toBe('Saving…')
  })
  it('says Saved for two seconds, then fades, then is gone', () => {
    const s = { state: 'saved' as const, at }
    expect(savedNoteView(s, at + 10)).toMatchObject({ phase: 'saved', text: 'Saved', nextInMs: SAVED_VISIBLE_MS - 10 })
    expect(savedNoteView(s, at).title).toMatch(/^Saved /)
    expect(savedNoteView(s, at + SAVED_VISIBLE_MS)).toMatchObject({ phase: 'fading', text: 'Saved', nextInMs: SAVED_FADE_MS })
    expect(savedNoteView(s, at + SAVED_VISIBLE_MS + SAVED_FADE_MS).phase).toBe('idle')
  })
  it('never shows a stale success as news', () => {
    expect(savedNoteView({ state: 'saved', at }, at + 60_000).phase).toBe('idle')
  })
  it('keeps a failure on screen with its message, however old', () => {
    const v = savedNoteView({ state: 'error', at, message: 'disk full' }, at + 600_000)
    expect(v).toMatchObject({ phase: 'error', text: 'Save failed: disk full', title: 'Save failed: disk full' })
    expect(v.nextInMs).toBeUndefined()
    expect(savedNoteView({ state: 'error', at }, at).text).toBe('Save failed')
  })
  it('never says Saved for a failed save', () => {
    for (const now of [at, at + 1000, at + 5000]) expect(savedNoteView({ state: 'error', at, message: 'x' }, now).text).not.toMatch(/^Saved/)
  })
})

describe('orderHitsForArea', () => {
  const hit = (id: string, kind: 'app' | 'project'): SettingsSearchHit =>
    ({ id, label: id, where: kind, target: kind === 'app' ? { kind: 'app', target: id } : { kind: 'project', view: 'settings', pane: 'general' } }) as unknown as SettingsSearchHit
  const hits = [hit('a1', 'app'), hit('p1', 'project'), hit('a2', 'app'), hit('p2', 'project')]
  it('puts project hits first on a project tab, keeping both kinds and their order', () => {
    expect(orderHitsForArea(hits, 'project').map((h) => h.id)).toEqual(['p1', 'p2', 'a1', 'a2'])
  })
  it('puts app hits first in App settings', () => {
    expect(orderHitsForArea(hits, 'app').map((h) => h.id)).toEqual(['a1', 'a2', 'p1', 'p2'])
  })
})

describe('scrollLeftToShow', () => {
  it('leaves a visible tab alone', () => {
    expect(scrollLeftToShow(0, 400, 40, 100)).toBeNull()
  })
  it('scrolls right to a tab past the end, with padding', () => {
    expect(scrollLeftToShow(0, 400, 500, 120)).toBe(500 + 120 + 16 - 400)
  })
  it('scrolls left to a tab before the start, never below 0', () => {
    expect(scrollLeftToShow(300, 400, 100, 80)).toBe(84)
    expect(scrollLeftToShow(300, 400, 4, 80)).toBe(0)
  })
  it('does nothing with no width (hidden list)', () => {
    expect(scrollLeftToShow(0, 0, 500, 100)).toBeNull()
  })
})

describe('navKeyTarget', () => {
  it('moves with all four arrows and wraps', () => {
    expect(navKeyTarget('ArrowDown', 6, 7)).toBe(0)
    expect(navKeyTarget('ArrowRight', 0, 7)).toBe(1)
    expect(navKeyTarget('ArrowUp', 0, 7)).toBe(6)
    expect(navKeyTarget('ArrowLeft', 3, 7)).toBe(2)
  })
  it('jumps with Home and End and ignores other keys', () => {
    expect(navKeyTarget('Home', 4, 7)).toBe(0)
    expect(navKeyTarget('End', 0, 6)).toBe(5)
    expect(navKeyTarget('Enter', 0, 6)).toBeNull()
    expect(navKeyTarget('ArrowDown', 0, 0)).toBeNull()
  })
})
