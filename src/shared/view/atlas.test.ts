import { describe, expect, it } from 'vitest'
import {
  ADVANCED_SECTIONS,
  APP_SETTINGS_PANES,
  APP_SETTINGS_SECTIONS,
  APP_SETTING_DOCS,
  ATLAS_SURFACES,
  ATLAS_SURFACE_IDS,
  MENU_ACTION_DOCS,
  PROJECT_SETTINGS_PANES,
  PROJECT_SETTINGS_SECTIONS,
  PROJECT_SETTING_DOCS,
  appPaneForSection,
  atlasPath,
  atlasSurface,
  isAtlasSurfaceId,
  normalizeProjectPane,
  projectPaneForSection
} from './atlas'
import { hasHidden } from './hiddenChars'
import { SHORTCUTS } from './shortcuts'
import { APP_SETTINGS_PROPOSABLE_FIELDS, MENU_ACTIONS, PROJECT_SETTINGS_PROPOSABLE_FIELDS } from '../types'

const ids = new Set<string>(ATLAS_SURFACE_IDS)

/** Proposable AppSettings fields no screen shows today (the card is the only place they appear). Update with a screen. */
const NO_SCREEN_PROPOSABLE = [
  'defaultMaxBudgetUsd',
  'defaultKeepRuns',
  'defaultIsolateWriters',
  'opusGuardThreshold',
  'defaultAutoContinue',
  'defaultMaxAutoContinues'
]

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => strings(v, out))
  return out
}

describe('atlas surfaces', () => {
  it('has one surface per id and ids are unique', () => {
    expect(ids.size).toBe(ATLAS_SURFACE_IDS.length)
    const surfaceIds = ATLAS_SURFACES.map((s) => s.id)
    expect(new Set(surfaceIds).size).toBe(surfaceIds.length)
    expect([...surfaceIds].sort()).toEqual([...ATLAS_SURFACE_IDS].sort())
    for (const id of ATLAS_SURFACE_IDS) expect(atlasSurface(id).id).toBe(id)
  })

  it('keeps the pinned ids', () => {
    for (const id of [
      'dashboard',
      'dashboard-new-project',
      'project-live',
      'project-history',
      'project-knowledge',
      'project-team',
      'project-settings-general',
      'project-settings-permissions',
      'app-settings-general',
      'app-settings-general-appearance',
      'app-settings-connections',
      'chat-start'
    ])
      expect(ids.has(id)).toBe(true)
  })

  it('has non-empty reach, known button parents and valid deep links', () => {
    const targets = new Set<string>([
      ...Object.values(APP_SETTINGS_SECTIONS),
      ...Object.values(PROJECT_SETTINGS_SECTIONS),
      ...Object.values(APP_SETTINGS_PANES),
      ...Object.values(PROJECT_SETTINGS_PANES)
    ])
    const actions = new Set<string>(MENU_ACTIONS)
    for (const s of ATLAS_SURFACES) {
      expect(s.reach.length, s.id).toBeGreaterThan(0)
      expect(s.path[s.path.length - 1], s.id).toBe(s.label)
      expect(s.summary.length, s.id).toBeGreaterThan(10)
      for (const r of s.reach) {
        if (r.via === 'button') expect(ids.has(r.on), `${s.id} button on ${r.on}`).toBe(true)
        if (r.via === 'deepLink') expect(targets.has(r.target), `${s.id} deep link ${r.target}`).toBe(true)
        if (r.via === 'menu') expect(actions.has(r.action), `${s.id} menu ${r.action}`).toBe(true)
      }
    }
  })

  it('names only documented settings', () => {
    for (const s of ATLAS_SURFACES) {
      for (const path of s.settings ?? []) {
        if (path.startsWith('project.')) expect(path.slice(8) in PROJECT_SETTING_DOCS, `${s.id}: ${path}`).toBe(true)
        else expect(path.split('.')[0] in APP_SETTING_DOCS, `${s.id}: ${path}`).toBe(true)
      }
    }
  })

  it('reaches every menu action', () => {
    const reached = new Set<string>()
    for (const s of ATLAS_SURFACES) for (const r of s.reach) if (r.via === 'menu') reached.add(r.action)
    for (const a of MENU_ACTIONS) {
      expect(reached.has(a) || typeof MENU_ACTION_DOCS[a] === 'string', a).toBe(true)
      expect(MENU_ACTION_DOCS[a].length, a).toBeGreaterThan(10)
    }
    expect(Object.keys(MENU_ACTION_DOCS).sort()).toEqual([...MENU_ACTIONS].sort())
  })

  it('points setting docs at real surfaces', () => {
    for (const d of [...Object.values(APP_SETTING_DOCS), ...Object.values(PROJECT_SETTING_DOCS)]) {
      expect(d.surface === 'none' || ids.has(d.surface)).toBe(true)
      expect(d.summary.length).toBeGreaterThan(5)
    }
  })

  it('marks exactly the proposable fields', () => {
    const appTop = new Set(APP_SETTINGS_PROPOSABLE_FIELDS.map((f) => f.split('.')[0]))
    for (const [k, d] of Object.entries(APP_SETTING_DOCS)) expect(d.proposable === true, `app ${k}`).toBe(appTop.has(k))
    for (const k of appTop) {
      expect(k in APP_SETTING_DOCS, k).toBe(true)
      const d = APP_SETTING_DOCS[k as keyof typeof APP_SETTING_DOCS]
      if (NO_SCREEN_PROPOSABLE.includes(k)) expect(d.surface, k).toBe('none')
      else expect(d.surface, k).not.toBe('none')
    }
    const proj = new Set<string>(PROJECT_SETTINGS_PROPOSABLE_FIELDS)
    for (const [k, d] of Object.entries(PROJECT_SETTING_DOCS)) expect(d.proposable === true, `project ${k}`).toBe(proj.has(k))
    for (const k of proj) expect(PROJECT_SETTING_DOCS[k as keyof typeof PROJECT_SETTING_DOCS].surface, k).not.toBe('none')
  })

  it('does not mark main-owned or deprecated fields proposable', () => {
    for (const d of [...Object.values(APP_SETTING_DOCS), ...Object.values(PROJECT_SETTING_DOCS)]) {
      if (d.control === 'main' || d.control === 'deprecated') expect(d.proposable).toBeUndefined()
    }
  })

  it('builds paths and checks ids', () => {
    expect(atlasPath('app-settings-general-appearance')).toBe('Settings › App › Appearance')
    expect(isAtlasSurfaceId('chat-start')).toBe(true)
    expect(isAtlasSurfaceId('')).toBe(false)
    expect(isAtlasSurfaceId('nope')).toBe(false)
    expect(isAtlasSurfaceId(5)).toBe(false)
    expect(isAtlasSurfaceId(undefined)).toBe(false)
  })

  it('has no hidden characters anywhere', () => {
    const all = [...strings(ATLAS_SURFACES), ...strings(APP_SETTING_DOCS), ...strings(PROJECT_SETTING_DOCS), ...strings(MENU_ACTION_DOCS), ...strings(SHORTCUTS)]
    expect(all.length).toBeGreaterThan(100)
    for (const s of all) expect(hasHidden(s), JSON.stringify(s)).toBe(false)
  })
})

describe('deep-link tables', () => {
  it('map sections to panes', () => {
    expect(appPaneForSection(APP_SETTINGS_SECTIONS.costs)).toBe('connections')
    expect(appPaneForSection('about')).toBe('about')
    expect(appPaneForSection('nope')).toBeUndefined()
    expect(ADVANCED_SECTIONS[APP_SETTINGS_SECTIONS.modelPrices]).toBe('app-connections')
  })
})

describe('project settings panes (six panes, app redesign A8)', () => {
  it('lists the six panes in nav order', () => {
    expect(Object.values(PROJECT_SETTINGS_PANES)).toEqual(['general', 'models', 'permissions', 'limits', 'runs', 'maintenance'])
  })

  it('puts every section in the pane the spec names', () => {
    const expected: Record<string, string> = {
      [PROJECT_SETTINGS_SECTIONS.engagementPlan]: 'general',
      [PROJECT_SETTINGS_SECTIONS.contextNotes]: 'general',
      [PROJECT_SETTINGS_SECTIONS.connection]: 'models',
      [PROJECT_SETTINGS_SECTIONS.permissions]: 'permissions',
      [PROJECT_SETTINGS_SECTIONS.allowedFolders]: 'permissions',
      [PROJECT_SETTINGS_SECTIONS.rules]: 'permissions',
      [PROJECT_SETTINGS_SECTIONS.teamAssistant]: 'runs',
      [PROJECT_SETTINGS_SECTIONS.maintenance]: 'maintenance',
      [PROJECT_SETTINGS_SECTIONS.planGuard]: 'limits',
      [PROJECT_SETTINGS_SECTIONS.periodLimits]: 'limits',
      [PROJECT_SETTINGS_SECTIONS.staffing]: 'models',
      [PROJECT_SETTINGS_SECTIONS.runSize]: 'runs',
      [PROJECT_SETTINGS_SECTIONS.folderTrust]: 'permissions'
    }
    expect(Object.keys(expected).sort()).toEqual(Object.values(PROJECT_SETTINGS_SECTIONS).sort())
    for (const [section, pane] of Object.entries(expected)) expect(projectPaneForSection(section), section).toBe(pane)
    expect(projectPaneForSection('nope')).toBeUndefined()
    // Pane ids are not section ids.
    expect(projectPaneForSection('models')).toBeUndefined()
  })

  it('keeps every section id stable, so a link, a test id or an agent-supplied id written before still resolves', () => {
    expect(PROJECT_SETTINGS_SECTIONS.connection).toBe('settings-section-connection')
    expect(PROJECT_SETTINGS_SECTIONS.teamAssistant).toBe('settings-section-team-assistant')
    expect(projectPaneForSection('settings-section-connection')).toBe('models')
    expect(projectPaneForSection('settings-section-team-assistant')).toBe('runs')
  })

  it('maps old stored pane ids to the pane that now holds them', () => {
    expect(normalizeProjectPane('agents')).toBe('permissions')
    expect(normalizeProjectPane('connection')).toBe('models')
    expect(normalizeProjectPane('tools')).toBe('general')
  })

  it('keeps every current pane id, and falls back to Basics for nothing or junk', () => {
    for (const pane of Object.values(PROJECT_SETTINGS_PANES)) expect(normalizeProjectPane(pane)).toBe(pane)
    expect(normalizeProjectPane('models')).toBe('models')
    expect(normalizeProjectPane('runs')).toBe('runs')
    for (const junk of [undefined, null, '', 'junk', 'Models', '__proto__', 'constructor', 'toString']) expect(normalizeProjectPane(junk as string | null | undefined), String(junk)).toBe('general')
  })

  it('resolves a stored section id to its pane too', () => {
    expect(normalizeProjectPane(PROJECT_SETTINGS_SECTIONS.connection)).toBe('models')
    expect(normalizeProjectPane(PROJECT_SETTINGS_SECTIONS.teamAssistant)).toBe('runs')
    expect(normalizeProjectPane(PROJECT_SETTINGS_SECTIONS.rules)).toBe('permissions')
    expect(normalizeProjectPane(PROJECT_SETTINGS_SECTIONS.maintenance)).toBe('maintenance')
  })

  it('has a surface for each pane and keeps the old surface ids, now under their new pane', () => {
    // Basics is reached by the tab, menu and shortcut (pinned id); every other pane by a deep link to its id.
    expect(atlasSurface('project-settings-general').kind).toBe('pane')
    for (const pane of ['models', 'permissions', 'limits', 'runs', 'maintenance']) {
      const s = ATLAS_SURFACES.find((x) => x.kind === 'pane' && x.reach.some((r) => r.via === 'deepLink' && r.target === pane))
      expect(s, pane).toBeDefined()
    }
    expect(atlasPath('project-settings-models')).toBe('Project › Settings › Models')
    expect(atlasPath('project-settings-runs')).toBe('Project › Settings › Runs')
    expect(atlasPath('project-settings-connection')).toBe('Project › Settings › Models › Connection')
    expect(atlasPath('project-settings-team-assistant')).toBe('Project › Settings › Runs › Team assistant')
    // The old surface ids an agent may still send are all still known.
    for (const id of ['project-settings-general', 'project-settings-connection', 'project-settings-permissions', 'project-settings-team-assistant', 'project-settings-limits', 'project-settings-plan-guard', 'project-settings-maintenance'])
      expect(isAtlasSurfaceId(id), id).toBe(true)
  })

  it('points the moved settings at the new panes', () => {
    expect(PROJECT_SETTING_DOCS.provider.surface).toBe('project-settings-connection')
    expect(PROJECT_SETTING_DOCS.teamReview.surface).toBe('project-settings-team-assistant')
    for (const k of ['runMessaging', 'autoContinue', 'maxAutoContinues'] as const) expect(PROJECT_SETTING_DOCS[k].surface, k).toBe('project-settings-runs')
    for (const k of ['isolateWriters', 'reviewMerges'] as const) expect(PROJECT_SETTING_DOCS[k].surface, k).toBe('project-settings-maintenance')
    // Nothing is said to sit under an Advanced disclosure of Permissions any more.
    const permissionsAndRuns = ['project-settings-permissions', 'project-settings-runs', 'project-settings-models', 'project-settings-team-assistant'] as const
    for (const id of permissionsAndRuns) expect(atlasSurface(id).path.includes('Advanced'), id).toBe(false)
  })

  it('keeps a pane\'s listed settings under the pane: each setting\'s doc surface is the pane or one of its sections', () => {
    for (const s of ATLAS_SURFACES) {
      if (!s.id.startsWith('project-settings-') || s.kind !== 'pane') continue
      for (const path of s.settings ?? []) {
        const field = path.slice(8) as keyof typeof PROJECT_SETTING_DOCS
        const doc = PROJECT_SETTING_DOCS[field]
        const owner = ATLAS_SURFACES.find((x) => x.id === doc.surface)
        expect(owner && (owner.id === s.id || owner.path.slice(0, s.path.length).join('/') === s.path.join('/')), `${s.id}: ${path} -> ${doc.surface}`).toBe(true)
      }
    }
  })
})
