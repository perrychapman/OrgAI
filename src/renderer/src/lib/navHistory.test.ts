import { describe, expect, it } from 'vitest'
import {
  NAV_LIMIT,
  canStep,
  currentPlace,
  emptyStack,
  moveAnnouncement,
  navKeyDirection,
  navMouseDirection,
  reachedPlace,
  recordKind,
  placeLabel,
  placeOf,
  push,
  replaceCurrent,
  samePlace,
  step,
  type Place,
  type PlaceLookup,
  type PlaceState
} from './navHistory'

const app = (view: Place['view']): Place => ({ view, projectId: null, runId: null, draft: false, settingsPane: null })
const tab = (projectId: string, view: Place['view']): Place => ({ view, projectId, runId: null, draft: false, settingsPane: null })
const all = (): boolean => true

function stackOf(...places: Place[]) {
  return places.reduce((s, p) => push(s, p), emptyStack())
}

describe('push', () => {
  it('records places and moves the cursor to the newest', () => {
    const s = stackOf(app('projects'), app('usage'))
    expect(s.places).toHaveLength(2)
    expect(s.cursor).toBe(1)
  })

  it('does nothing for the same place as the current one', () => {
    const s = stackOf(app('projects'), app('usage'))
    expect(push(s, app('usage'))).toBe(s)
  })

  it('records the same place again when it is not the current one', () => {
    const s = stackOf(app('projects'), app('usage'), app('projects'))
    expect(s.places).toHaveLength(3)
  })

  it('drops everything ahead of the cursor', () => {
    let s = stackOf(app('projects'), app('usage'), app('schedules'))
    s = step(s, -1, all)!.stack
    s = step(s, -1, all)!.stack
    expect(s.cursor).toBe(0)
    s = push(s, app('inbox'))
    expect(s.places.map((p) => p.view)).toEqual(['projects', 'inbox'])
    expect(s.cursor).toBe(1)
  })

  it('keeps at most NAV_LIMIT places, dropping the oldest', () => {
    let s = emptyStack()
    for (let i = 0; i < NAV_LIMIT + 10; i++) s = push(s, tab(`p${i}`, 'home'))
    expect(NAV_LIMIT).toBe(50)
    expect(s.places).toHaveLength(50)
    expect(s.places[0].projectId).toBe('p10')
    expect(currentPlace(s)?.projectId).toBe(`p${NAV_LIMIT + 9}`)
    expect(s.cursor).toBe(49)
  })
})

describe('replaceCurrent', () => {
  it('replaces the place at the cursor and keeps what is ahead', () => {
    let s = stackOf(app('projects'), app('usage'), app('schedules'))
    s = step(s, -1, all)!.stack
    s = replaceCurrent(s, app('inbox'))
    expect(s.places.map((p) => p.view)).toEqual(['projects', 'inbox', 'schedules'])
    expect(s.cursor).toBe(1)
  })

  it('records the first place on an empty stack', () => {
    const s = replaceCurrent(emptyStack(), app('projects'))
    expect(s.places).toHaveLength(1)
    expect(s.cursor).toBe(0)
  })

  it('returns the same stack for an identical place', () => {
    const s = stackOf(app('projects'))
    expect(replaceCurrent(s, app('projects'))).toBe(s)
  })
})

describe('step and canStep', () => {
  it('walks back and forward', () => {
    let s = stackOf(app('projects'), app('usage'), app('schedules'))
    const back = step(s, -1, all)!
    expect(back.place.view).toBe('usage')
    expect(back.skipped).toBe(0)
    s = back.stack
    expect(step(s, 1, all)!.place.view).toBe('schedules')
  })

  it('returns null at both ends', () => {
    const s = stackOf(app('projects'), app('usage'))
    expect(step(s, 1, all)).toBeNull()
    expect(step(step(s, -1, all)!.stack, -1, all)).toBeNull()
    expect(step(emptyStack(), -1, all)).toBeNull()
  })

  it('skips unusable places and counts them', () => {
    const s = stackOf(tab('a', 'home'), tab('gone', 'history'), tab('gone', 'team'), app('usage'))
    const usable = (p: Place): boolean => p.projectId !== 'gone'
    const r = step(s, -1, usable)!
    expect(r.place).toEqual(tab('a', 'home'))
    expect(r.skipped).toBe(2)
    expect(r.stack.cursor).toBe(0)
  })

  it('returns null when everything behind is unusable', () => {
    const s = stackOf(tab('gone', 'home'), app('usage'))
    expect(step(s, -1, (p) => p.projectId !== 'gone')).toBeNull()
  })

  it('passes over a place equal to the current one without counting it', () => {
    const s = stackOf(app('usage'), app('inbox'), app('usage'))
    const r = step(s, -1, (p) => p.view !== 'inbox')
    expect(r).toBeNull()
    const t = stackOf(app('projects'), app('usage'), app('inbox'), app('usage'))
    const r2 = step(t, -1, (p) => p.view !== 'inbox')!
    expect(r2.place.view).toBe('projects')
    expect(r2.skipped).toBe(1)
  })

  it('computes canStep from usable places, not the cursor alone', () => {
    const s = stackOf(tab('gone', 'home'), app('usage'))
    expect(canStep(s, -1, all)).toBe(true)
    expect(canStep(s, -1, (p) => p.projectId !== 'gone')).toBe(false)
    expect(canStep(s, 1, all)).toBe(false)
  })
})

describe('placeOf', () => {
  const base: PlaceState = { view: 'projects', selectedProjectId: 'p1', activeRunByProject: { p1: 'r1' }, draftPage: {}, projectSettingsPane: { p1: 'general' } }

  it('has no project on the app-level views, even with one selected', () => {
    for (const view of ['projects', 'inbox', 'usage', 'schedules', 'appSettings'] as const) {
      expect(placeOf({ ...base, view })).toEqual({ view, projectId: null, runId: null, draft: false, settingsPane: null })
    }
  })

  it('reads the viewed run on the Live view', () => {
    expect(placeOf({ ...base, view: 'run' })).toEqual({ view: 'run', projectId: 'p1', runId: 'r1', draft: false, settingsPane: null })
  })

  it('reads the New run page as a draft with no run', () => {
    expect(placeOf({ ...base, view: 'run', draftPage: { p1: true } })).toEqual({ view: 'run', projectId: 'p1', runId: null, draft: true, settingsPane: null })
  })

  it('has no run before one is shown', () => {
    expect(placeOf({ ...base, view: 'run', activeRunByProject: {} }).runId).toBeNull()
  })

  it('reads the settings pane only on Settings', () => {
    expect(placeOf({ ...base, view: 'settings' })).toEqual({ view: 'settings', projectId: 'p1', runId: null, draft: false, settingsPane: 'general' })
    expect(placeOf({ ...base, view: 'history' }).settingsPane).toBeNull()
    expect(placeOf({ ...base, view: 'settings', projectSettingsPane: {} }).settingsPane).toBeNull()
  })

  it('reads every other tab as the project with no run', () => {
    for (const view of ['home', 'history', 'outputs', 'knowledge', 'todos', 'team'] as const) {
      expect(placeOf({ ...base, view })).toEqual({ view, projectId: 'p1', runId: null, draft: false, settingsPane: null })
    }
  })

  it('falls back to Home when a project view has no project', () => {
    expect(placeOf({ ...base, view: 'history', selectedProjectId: null })).toEqual(app('projects'))
  })

  it('treats a virtual project id like any other', () => {
    expect(placeOf({ ...base, view: 'history', selectedProjectId: 'assistant:quick' }).projectId).toBe('assistant:quick')
  })

  it('is stable while only unrelated state changes', () => {
    const a = placeOf({ ...base, view: 'run' })
    const b = placeOf({ ...base, view: 'run', activeRunByProject: { p1: 'r1', other: 'r9' } })
    expect(samePlace(a, b)).toBe(true)
  })
})

describe('placeLabel and moveAnnouncement', () => {
  const lookup: PlaceLookup = {
    projectName: (id) => ({ p1: 'Harbor Notes API', quick: 'Chat' })[id],
    runTag: (id) => ({ r15: 'R15' })[id]
  }

  it('names the app-level places', () => {
    expect(placeLabel(app('inbox'), lookup)).toBe('Needs you')
    expect(placeLabel(app('projects'), lookup)).toBe('Home')
    expect(placeLabel(app('usage'), lookup)).toBe('Usage')
    expect(placeLabel(app('schedules'), lookup)).toBe('Schedules')
    expect(placeLabel(app('appSettings'), lookup)).toBe('App settings')
  })

  it('names a project and its tab', () => {
    expect(placeLabel(tab('p1', 'history'), lookup)).toBe('Harbor Notes API, History')
    expect(placeLabel(tab('p1', 'outputs'), lookup)).toBe('Harbor Notes API, Files')
    expect(placeLabel(tab('p1', 'todos'), lookup)).toBe('Harbor Notes API, To-dos')
    expect(placeLabel(tab('quick', 'run'), lookup)).toBe('Chat, Live')
  })

  it('adds the run tag on Live, or New run for the draft', () => {
    expect(placeLabel({ ...tab('p1', 'run'), runId: 'r15' }, lookup)).toBe('Harbor Notes API, Live, R15')
    expect(placeLabel({ ...tab('p1', 'run'), runId: 'unknown' }, lookup)).toBe('Harbor Notes API, Live')
    expect(placeLabel({ ...tab('p1', 'run'), draft: true }, lookup)).toBe('Harbor Notes API, Live, New run')
  })

  it('keeps a hostile name as plain text', () => {
    const evil: PlaceLookup = { projectName: () => '<img src=x onerror=alert(1)>', runTag: () => undefined }
    expect(placeLabel(tab('p', 'team'), evil)).toBe('<img src=x onerror=alert(1)>, Team')
  })

  it('says what was skipped', () => {
    expect(moveAnnouncement(-1, 'Usage', 0)).toBe('Back to Usage.')
    expect(moveAnnouncement(1, 'Harbor Notes API, History', 2)).toBe('Forward to Harbor Notes API, History. Skipped 2 closed.')
  })
})

describe('recordKind', () => {
  const live = (runId: string | null, draft = false): Place => ({ view: 'run', projectId: 'p1', runId, draft, settingsPane: null })
  const chain = (a: string, b: string): boolean => (a === 'r1' && b === 'r2') || (a === 'r2' && b === 'r1')
  const o = { inMoveWindow: false, sameChain: chain }

  it('records the first place and ignores the same place', () => {
    expect(recordKind(null, app('projects'), o)).toBe('push')
    expect(recordKind(app('usage'), app('usage'), o)).toBe('none')
  })

  it('pushes a different page, project, tab or run', () => {
    expect(recordKind(app('usage'), app('inbox'), o)).toBe('push')
    expect(recordKind(tab('p1', 'home'), tab('p2', 'home'), o)).toBe('push')
    expect(recordKind(tab('p1', 'home'), tab('p1', 'history'), o)).toBe('push')
    expect(recordKind(live('r1'), live('r9'), o)).toBe('push')
  })

  it('replaces for everything that follows a move', () => {
    expect(recordKind(tab('p1', 'history'), live('r1'), { ...o, inMoveWindow: true })).toBe('replace')
  })

  it('replaces when a continuation moves the viewed run along its chain', () => {
    expect(recordKind(live('r1'), live('r2'), o)).toBe('replace')
  })

  it('replaces a Live view with no run yet and a draft that became a run', () => {
    expect(recordKind(live(null), live('r1'), o)).toBe('replace')
    expect(recordKind(live(null), live(null, true), o)).toBe('replace')
    expect(recordKind(live(null, true), live('r1'), o)).toBe('replace')
  })

  it('pushes the New run page after a run', () => {
    expect(recordKind(live('r1'), live(null, true), o)).toBe('push')
  })

  it('replaces a settings pane resolving from none, and pushes a pane the user picked', () => {
    const pane = (settingsPane: string | null): Place => ({ view: 'settings', projectId: 'p1', runId: null, draft: false, settingsPane })
    expect(recordKind(pane(null), pane('general'), o)).toBe('replace')
    expect(recordKind(pane('general'), pane('limits'), o)).toBe('push')
  })
})

describe('reachedPlace', () => {
  const chain = (a: string, b: string): boolean => a !== b
  const run = (runId: string | null, draft = false): Place => ({ view: 'run', projectId: 'p1', runId, draft, settingsPane: null })

  it('accepts the same place and a newer member of the asked run chain', () => {
    expect(reachedPlace(run('r1'), run('r1'), chain)).toBe(true)
    expect(reachedPlace(run('r2'), run('r1'), chain)).toBe(true)
  })

  it('rejects another tab, project or draft state', () => {
    expect(reachedPlace(tab('p1', 'run'), run('r1'), chain)).toBe(false)
    expect(reachedPlace(tab('p2', 'history'), tab('p1', 'history'), chain)).toBe(false)
    expect(reachedPlace(run(null, true), run('r1'), chain)).toBe(false)
    expect(reachedPlace(run(null), run('r1'), chain)).toBe(false)
  })

  it('needs the asked settings pane', () => {
    const pane = (settingsPane: string | null): Place => ({ view: 'settings', projectId: 'p1', runId: null, draft: false, settingsPane })
    expect(reachedPlace(pane('limits'), pane('limits'), chain)).toBe(true)
    expect(reachedPlace(pane('general'), pane('limits'), chain)).toBe(false)
  })
})

describe('navKeyDirection and navMouseDirection', () => {
  const k = (key: string, mods: Partial<Parameters<typeof navKeyDirection>[0]> = {}) => ({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods })

  it('maps Alt+Left and Alt+Right', () => {
    expect(navKeyDirection(k('ArrowLeft', { altKey: true }), false)).toBe(-1)
    expect(navKeyDirection(k('ArrowRight', { altKey: true }), false)).toBe(1)
  })

  it('ignores other modifiers, plain arrows, held keys and composition', () => {
    expect(navKeyDirection(k('ArrowLeft'), false)).toBeNull()
    expect(navKeyDirection(k('ArrowLeft', { altKey: true, ctrlKey: true }), false)).toBeNull()
    expect(navKeyDirection(k('ArrowLeft', { altKey: true, shiftKey: true }), false)).toBeNull()
    expect(navKeyDirection(k('ArrowLeft', { altKey: true, metaKey: true }), false)).toBeNull()
    expect(navKeyDirection(k('ArrowLeft', { altKey: true, repeat: true }), false)).toBeNull()
    expect(navKeyDirection(k('ArrowLeft', { altKey: true, isComposing: true }), false)).toBeNull()
    expect(navKeyDirection(k('ArrowUp', { altKey: true }), false)).toBeNull()
  })

  it('maps Cmd+[ and Cmd+] on a Mac only', () => {
    expect(navKeyDirection(k('[', { metaKey: true }), true)).toBe(-1)
    expect(navKeyDirection(k(']', { metaKey: true }), true)).toBe(1)
    expect(navKeyDirection(k('[', { metaKey: true }), false)).toBeNull()
    expect(navKeyDirection(k('[', { ctrlKey: true }), true)).toBeNull()
    expect(navKeyDirection(k('[', { metaKey: true, shiftKey: true }), true)).toBeNull()
  })

  it('maps mouse buttons 3 and 4', () => {
    expect(navMouseDirection(3)).toBe(-1)
    expect(navMouseDirection(4)).toBe(1)
    expect(navMouseDirection(0)).toBeNull()
    expect(navMouseDirection(1)).toBeNull()
    expect(navMouseDirection(2)).toBeNull()
  })
})
