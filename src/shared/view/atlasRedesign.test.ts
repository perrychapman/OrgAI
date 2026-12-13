import { describe, expect, it } from 'vitest'
import {
  ADVANCED_SECTIONS,
  APP_SETTINGS_SECTIONS,
  APP_SETTING_DOCS,
  ATLAS_SURFACES,
  PROJECT_SETTINGS_SECTIONS,
  PROJECT_SETTING_DOCS,
  appPaneForSection,
  atlasSurface,
  isAtlasSurfaceId,
  projectPaneForSection
} from './atlas'
import { SHORTCUTS } from './shortcuts'

/** The way the renderer's settings search matches (lib/settingsSearch.ts): every word in label, summary or path. */
function search(query: string, scope: 'app' | 'project' | 'any' = 'any'): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return ATLAS_SURFACES.filter((s) => (scope === 'any' ? s.scope === 'app' || s.scope === 'project' : s.scope === scope))
    .filter((s) => {
      const hay = `${s.label} ${s.summary} ${s.path.join(' ')}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    })
    .map((s) => s.id)
}

describe('atlas after the settings redesign', () => {
  it('keeps every id that resolved before', () => {
    for (const id of [
      'app-settings-general-terminal',
      'app-settings-general-new-projects-advanced',
      'app-settings-general-assistant-models',
      'app-settings-connections-costs',
      'app-settings-connections-model-prices',
      'project-settings-plan-guard',
      'project-settings-limits'
    ])
      expect(isAtlasSurfaceId(id), id).toBe(true)
    // The Advanced tables stay so older callers resolve; the sections they name still map to a pane.
    expect(ADVANCED_SECTIONS[APP_SETTINGS_SECTIONS.assistantModels]).toBe('app-general')
    expect(appPaneForSection(APP_SETTINGS_SECTIONS.assistantModels)).toBe('general')
    expect(appPaneForSection(APP_SETTINGS_SECTIONS.costs)).toBe('connections')
  })

  it('maps the new section ids to their panes', () => {
    expect(appPaneForSection(APP_SETTINGS_SECTIONS.spending)).toBe('general')
    expect(appPaneForSection('appsettings-section-spending')).toBe('general')
    expect(appPaneForSection(APP_SETTINGS_SECTIONS.terminal)).toBe('about')
    expect(projectPaneForSection('settings-section-plan-guard')).toBe('limits')
    expect(projectPaneForSection('settings-section-staffing')).toBe('models')
    expect(projectPaneForSection('settings-section-run-size')).toBe('runs')
    expect(projectPaneForSection('settings-section-folder-trust')).toBe('permissions')
    expect(PROJECT_SETTINGS_SECTIONS.periodLimits).toBe('settings-section-period-limits')
  })

  it('puts the orgai command in About and updates, not General', () => {
    const s = atlasSurface('app-settings-general-terminal')
    expect(s.path.slice(0, 3)).toEqual(['Settings', 'App', 'About and updates'])
    expect(s.reach).toEqual([{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.terminal }])
    expect(s.summary).not.toMatch(/General >/)
  })

  it('shows no Advanced step on AI providers, Spending limits or Plan guard', () => {
    for (const id of ['app-settings-connections-costs', 'app-settings-connections-model-prices', 'project-settings-limits', 'project-settings-plan-guard'] as const)
      expect(atlasSurface(id).path.includes('Advanced'), id).toBe(false)
    for (const s of ATLAS_SURFACES) for (const r of s.reach) if (r.via === 'button') expect(r.label, s.id).not.toBe('Advanced settings')
    expect(atlasSurface('project-settings-plan-guard').reach[0]).toEqual({ via: 'deepLink', target: PROJECT_SETTINGS_SECTIONS.planGuard })
  })

  it('points the moved project fields at the panes that show them', () => {
    for (const k of ['maxSubagentDepth', 'maxConcurrentSubagents', 'keepRuns', 'maxAgentsPerRun'] as const) expect(PROJECT_SETTING_DOCS[k].surface, k).toBe('project-settings-runs')
    for (const k of ['staffing', 'staffingGoal', 'reviewPolicy', 'askBeforeStrongerModel'] as const) {
      expect(PROJECT_SETTING_DOCS[k].surface, k).toBe('project-settings-models')
      expect(PROJECT_SETTING_DOCS[k].summary, k).not.toMatch(/No screen shows it yet/)
    }
    for (const k of ['maxDailyUsd', 'maxMonthlyUsd', 'onSpendLimit', 'maxBudgetUsd', 'maxWindowShare'] as const) expect(PROJECT_SETTING_DOCS[k].surface, k).toBe('project-settings-limits')
    expect(PROJECT_SETTING_DOCS.mainBranch.surface).toBe('project-settings-maintenance')
    expect(APP_SETTING_DOCS.spendWarnPercent.surface).toBe('app-settings-general-spending')
    expect(atlasSurface('project-settings-permissions').testIds).toEqual(['permission-mode-tradeoff', 'permission-mode-cards'])
  })

  it('lets settings search find the words a user types', () => {
    expect(search('warn me at')).toContain('app-settings-general-spending')
    expect(search('warn')).toContain('app-settings-general-spending')
    expect(search('github')).toContain('app-settings-connectors-github')
    expect(search('monthly')).toEqual(expect.arrayContaining(['app-settings-general-spending', 'project-settings-limits']))
    expect(search('daily')).toContain('project-settings-limits')
    for (const w of ['limit', 'cap', 'spend', 'spending limit']) {
      const hits = search(w)
      expect(hits, w).toContain('project-settings-limits')
    }
    expect(search('spending limit')).toContain('app-settings-general-spending')
    expect(search('cap')).toContain('app-settings-general-spending')
    expect(search('terminal')).toContain('app-settings-general-terminal')
    expect(search('orgai command')).toContain('app-settings-general-terminal')
  })
})

describe('shortcuts after the shell redesign', () => {
  const find = (label: string) => SHORTCUTS.find((s) => s.label === label)
  it('lists Back, Forward and moving a project', () => {
    expect(find('Back')?.combos).toEqual([['Alt', 'Left']])
    expect(find('Back')?.note).toMatch(/Cmd\+\[/)
    expect(find('Forward')?.combos).toEqual([['Alt', 'Right']])
    expect(find('Forward')?.note).toMatch(/Cmd\+\]/)
    expect(find('Move a project up the sidebar list')?.combos).toEqual([['Alt', 'Up']])
    expect(find('Move a project down the sidebar list')?.combos).toEqual([['Alt', 'Down']])
  })
  it('keeps labels unique (the dialog keys rows by label)', () => {
    const labels = SHORTCUTS.map((s) => s.label)
    expect(new Set(labels).size).toBe(labels.length)
  })
})
