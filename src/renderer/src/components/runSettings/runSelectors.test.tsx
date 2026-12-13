import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PERMISSION_MODES } from '@shared/types'
import { SettingsBarContext, settingsBarClass } from '../ui/SettingsBar'
import { flattenGroups } from '../ui/selectorNav'
import { EffortControl, EffortReadOnly } from './EffortControl'
import { GoalControl, GoalReadOnly } from './GoalControl'
import { PlanningControl } from './PlanningControl'
import { PermissionModeControl, permissionValueText } from './PermissionModeControl'
import { NoteSlot, RunSettingsRow } from './RunSettingsRow'
import { EFFORT_DEFAULT_VALUE, effortGroups, goalGroups, permissionGroups, permissionOptionDescription, planningGroups } from './selectorOptions'
import { PERMISSION_TITLE } from '../../lib/permissionWords'
import { GOAL_HELP, GOAL_LABEL } from '../../lib/runGoal'
import { PLANNING_HELP, PLANNING_LABEL, permissionModeHelp, permissionTone } from '../../lib/runSettings'

const dock = { up: true, dock: true }
const row = { up: false, dock: false }
const inBar = (ctx: { up: boolean; dock: boolean }, node: React.ReactElement): string => renderToStaticMarkup(<SettingsBarContext.Provider value={ctx}>{node}</SettingsBarContext.Provider>)

describe('effortGroups', () => {
  it('offers Model default first, then the levels of the adapter, least first', () => {
    const o = flattenGroups(effortGroups({ adapter: 'claude', offerUnset: true }))
    expect(o.map((x) => x.value)).toEqual([EFFORT_DEFAULT_VALUE, 'low', 'medium', 'high', 'xhigh', 'max'])
    expect(o[0].label).toBe('Model default')
    expect(o.slice(1).map((x) => x.label)).toEqual(['Low', 'Medium', 'High', 'Extra high', 'Max'])
  })
  it('Codex takes three levels', () => {
    expect(flattenGroups(effortGroups({ adapter: 'codex', offerUnset: false })).map((x) => x.value)).toEqual(['low', 'medium', 'high'])
  })
  it('the live menu has concrete levels only (main refuses "no effort" mid-session)', () => {
    const values = flattenGroups(effortGroups({ adapter: undefined, offerUnset: false })).map((x) => x.value)
    expect(values).not.toContain(EFFORT_DEFAULT_VALUE)
    expect(values).toHaveLength(5)
  })
  it('marks the project default level', () => {
    const o = flattenGroups(effortGroups({ adapter: 'claude', defaultEffort: 'high', offerUnset: false }))
    expect(o.find((x) => x.value === 'high')?.description).toBe('Project default')
    expect(o.filter((x) => x.description).length).toBe(1)
  })
})

describe('permissionGroups', () => {
  const groups = permissionGroups(PERMISSION_MODES, 'default', 'Project default')
  const options = flattenGroups(groups)
  it('lists every mode given, by its full title, with the exact mode name in the description', () => {
    expect(options.map((o) => o.value)).toEqual([...PERMISSION_MODES])
    for (const mode of PERMISSION_MODES) {
      const o = options.find((x) => x.value === mode)!
      expect(o.label.startsWith(PERMISSION_TITLE[mode])).toBe(true)
      expect(o.description).toBe(permissionOptionDescription(mode))
      expect(o.description).toContain(permissionModeHelp(mode))
      expect(o.description).toMatch(/Mode name: .+\.$/)
      expect(o.testId).toBe('run-permission-choice')
    }
  })
  it('marks the project default in the label', () => {
    expect(options.find((o) => o.value === 'default')?.label).toBe('Ask before risky actions · Project default')
    expect(options.filter((o) => o.label.includes('Project default'))).toHaveLength(1)
  })
  it('every option has an icon, and a mode that asks less carries its tone (never colour alone)', () => {
    for (const o of options) {
      expect(o.icon).toBeTruthy()
      expect(o.tone ?? null).toBe(permissionTone(o.value as never))
    }
    expect(options.find((o) => o.value === 'bypassPermissions')?.tone).toBe('danger')
    expect(options.find((o) => o.value === 'auto')?.tone).toBe('warning')
    expect(options.find((o) => o.value === 'plan')?.tone).toBeUndefined()
  })
  it('respects the modes a run accepts (Chat: three modes)', () => {
    expect(flattenGroups(permissionGroups(['default', 'dontAsk', 'plan'], undefined, 'x')).map((o) => o.value)).toEqual(['default', 'dontAsk', 'plan'])
  })
})

describe('planningGroups and goalGroups', () => {
  it('planning has the three choices and their help lines', () => {
    const o = flattenGroups(planningGroups())
    expect(o.map((x) => x.value)).toEqual(['quick', 'thorough', 'approve'])
    for (const x of o) {
      expect(x.label).toBe(PLANNING_LABEL[x.value as never])
      expect(x.description).toBe(PLANNING_HELP[x.value as never])
    }
    // The name of a permission mode never appears as a planning name.
    expect(o.some((x) => /plan only|plan mode/i.test(`${x.label} ${x.description}`))).toBe(false)
  })
  it('goal has Balanced, Faster and Cheaper with the goal help', () => {
    const o = flattenGroups(goalGroups())
    expect(o.map((x) => x.label)).toEqual(['Balanced', 'Faster', 'Cheaper'])
    for (const x of o) {
      expect(x.label).toBe(GOAL_LABEL[x.value as never])
      expect(x.description).toBe(GOAL_HELP[x.value as never])
    }
  })
})

describe('static settings (a value that cannot change in this run)', () => {
  it('the effort chip is a span with the selector look, no button, and says it cannot change in this run', () => {
    const html = inBar(dock, <EffortReadOnly effort="medium" />)
    expect(html).toContain('data-testid="run-effort-readonly"')
    expect(html).toContain('ui-sel compact run-sel-static')
    expect(html).not.toContain('<button')
    expect(html).toContain('Medium')
    expect(html).toContain('The effort cannot change in this run.')
  })
  it('an unset effort says Model default', () => {
    expect(inBar(dock, <EffortReadOnly effort={undefined} />)).toContain('Model default')
  })
  it('the goal chip says it cannot change during a run', () => {
    const html = inBar(dock, <GoalReadOnly goal="speed" />)
    expect(html).toContain('data-testid="run-goal-readonly"')
    expect(html).toContain('Faster')
    expect(html).toContain('cannot change during a run')
    expect(html).not.toContain('<button')
  })
  it('outside the dock the label is drawn', () => {
    const html = inBar(row, <EffortReadOnly effort="low" />)
    expect(html).toContain('<span class="ui-sel-label">Effort</span>')
  })
})

describe('the start selectors render as Selectors with their test ids', () => {
  it('effort: trigger, value, Changed note, a listbox popup, name and title', () => {
    const html = inBar(row, <EffortControl picked="high" defaultEffort={undefined} adapter="claude" onChange={() => undefined} />)
    expect(html).toContain('data-testid="run-effort-change"')
    expect(html).toContain('data-testid="run-effort-current"')
    expect(html).toContain('>High<')
    expect(html).toContain('>Changed<')
    expect(html).toContain('aria-haspopup="listbox"')
  })
  it('effort: an unset effort reads Model default and shows no Changed word', () => {
    const html = inBar(row, <EffortControl picked={null} defaultEffort={undefined} adapter="claude" onChange={() => undefined} />)
    expect(html).toContain('>Model default<')
    expect(html).not.toContain('>Changed<')
  })
  it('effort: a level the model does not take is shown fitted with a visible note and a status', () => {
    const html = inBar(row, <EffortControl picked="max" defaultEffort={undefined} adapter="codex" onChange={() => undefined} />)
    expect(html).toContain('data-testid="run-effort-fallback"')
    expect(html).toContain('role="status"')
    expect(html).toContain('>High<')
  })
  it('permissions: full title on the trigger, the whole mode name in its accessible name, tone on a permissive default', () => {
    const html = inBar(row, <PermissionModeControl value="auto" choices={PERMISSION_MODES} baseline="auto" isDefault defaultMode="auto" onChoose={() => undefined} />)
    expect(html).toContain('data-testid="run-permission-change"')
    expect(html).toContain('>Go ahead within the rules<')
    expect(html).toContain('aria-label="Permissions: Go ahead within the rules, mode name')
    expect(html).not.toContain('>Changed<')
  })
  it('permissions: a picked change says Changed and the next-message prefix is part of the value', () => {
    const html = inBar(row, <PermissionModeControl value="plan" choices={PERMISSION_MODES} baseline="default" isDefault={false} prefix="Next message: " onChoose={() => undefined} />)
    expect(html).toContain('>Next message: Plan only<')
    expect(html).toContain('>Changed<')
  })
  it('permissions in the dock: one word on the trigger, the full title and the mode name in its name and tooltip', () => {
    const html = inBar(dock, <PermissionModeControl value="plan" choices={PERMISSION_MODES} baseline="default" isDefault showState={false} prefix="Next message: " onChoose={() => undefined} />)
    expect(html).toContain('>Next message: Plan<')
    expect(html).toContain('aria-label="Permissions: Next message: Plan only, mode name')
    expect(html).toContain('title="Plan only (')
    expect(html).toContain('ui-sel compact')
  })
  it('permissionValueText is the title in a row and the one word in the dock, for every mode', () => {
    for (const mode of PERMISSION_MODES) {
      expect(permissionValueText(mode, false)).toBe(PERMISSION_TITLE[mode])
      expect(permissionValueText(mode, true)).toMatch(/^\S+$/)
    }
  })
  it('planning and goal keep their wrapper test ids', () => {
    expect(inBar(row, <PlanningControl value="thorough" onChange={() => undefined} />)).toContain('data-testid="new-run-planning"')
    const goal = inBar(row, <GoalControl goal="cost"isDefault={false} onChange={() => undefined} />)
    expect(goal).toContain('data-testid="new-run-goal"')
    expect(goal).toContain('>Cheaper<')
    expect(goal).toContain('>Changed<')
  })
})

describe('RunSettingsRow', () => {
  it('the start bar is the kit row, a named group, and does not open upward by default', () => {
    const html = renderToStaticMarkup(<RunSettingsRow surface="start">x</RunSettingsRow>)
    expect(html).toContain(`class="${settingsBarClass('row', false)}"`)
    expect(html).toContain('role="group"')
    expect(html).toContain('aria-label="Run settings"')
    expect(html).toContain('data-testid="run-settings"')
    expect(html).toContain('data-surface="start"')
    expect(html).not.toContain('run-settings-row')
    expect(html).not.toContain('run-settings-notes')
  })
  it('the start bar can open upward', () => {
    expect(renderToStaticMarkup(<RunSettingsRow surface="start" up>x</RunSettingsRow>)).toContain(`class="${settingsBarClass('row', true)}"`)
  })
  it('the live bar is the dock variant, opens upward and has a notes line after it, never inside it', () => {
    const html = renderToStaticMarkup(<RunSettingsRow surface="live">x</RunSettingsRow>)
    expect(html).toContain(`class="${settingsBarClass('dock', true)}"`)
    expect(html).toContain('data-surface="live"')
    const bar = html.indexOf('data-testid="run-settings"')
    const notes = html.indexOf('data-testid="run-settings-notes"')
    expect(notes).toBeGreaterThan(bar)
    expect(html.slice(bar, notes)).toContain('</div>')
  })
  it('a note slot renders in place on the start bar', () => {
    expect(renderToStaticMarkup(<RunSettingsRow surface="start"><NoteSlot><i>here</i></NoteSlot></RunSettingsRow>)).toContain('<i>here</i>')
  })
  it('a note slot renders nothing in the live bar until the notes line exists (it is portalled into it)', () => {
    expect(renderToStaticMarkup(<RunSettingsRow surface="live"><NoteSlot><i>here</i></NoteSlot></RunSettingsRow>)).not.toContain('<i>here</i>')
  })
})
