import { describe, expect, it } from 'vitest'
import type { Role } from '@shared/types'
import { addResponsibility, choiceControl, reportState, ROLE_TABS, saveStatusText, TIER_COST_RANK, withReportState } from './rolePanel'
import { teamCountText } from './TeamHeader'
import { groupSwitchLabel } from './RoleToolGroups'
import { suggestionLine } from './CapabilityCard'
import { suggestionsLabel } from './TeamAssistantBar'

const role = (over: Partial<Role> = {}): Role =>
  ({ id: 'lead', slug: 'lead', name: 'Lead', description: '', responsibilities: [], prompt: '', tools: [], model: 'inherit', canSpawn: true, spawnable: [], reportsTo: null, position: { x: 0, y: 0 }, color: '#88aaff', ...over }) as Role

describe('role panel tabs', () => {
  it('has About, Model, Access and Teamwork', () => {
    expect(ROLE_TABS.map((t) => t.label)).toEqual(['About', 'Model', 'Access', 'Teamwork'])
  })
})

describe('choiceControl (the control rule)', () => {
  it('two to five options are a segmented row, more a selector', () => {
    expect(choiceControl(4)).toBe('segmented') // Codex effort: Default, low, medium, high
    expect(choiceControl(3)).toBe('segmented') // a report: Off, Can use, Always
    expect(choiceControl(2)).toBe('segmented') // another branch: Off, Can use
    expect(choiceControl(6)).toBe('select') // Claude effort: Default, low, medium, high, xhigh, max
    expect(choiceControl(1)).toBe('select')
  })
})

describe('a report as one three-way row', () => {
  it('reads Off, Can use and Always from spawnable and requiredReports', () => {
    expect(reportState(role(), 'r')).toBe('off')
    expect(reportState(role({ spawnable: ['r'] }), 'r')).toBe('use')
    expect(reportState(role({ spawnable: ['r'], requiredReports: ['r'] }), 'r')).toBe('always')
  })
  it('writes both lists the way the two checkboxes did', () => {
    const always = withReportState(role(), 'r', 'always')
    expect(always.spawnable).toEqual(['r'])
    expect(always.requiredReports).toEqual(['r'])
    expect(always.canSpawn).toBe(true)
    const use = withReportState(role({ spawnable: ['r'], requiredReports: ['r'] }), 'r', 'use')
    expect(use.spawnable).toEqual(['r'])
    expect(use.requiredReports ?? []).toEqual([])
    const off = withReportState(role({ spawnable: ['r', 'q'], requiredReports: ['r'] }), 'r', 'off')
    expect(off.spawnable).toEqual(['q'])
    expect(off.requiredReports ?? []).toEqual([])
  })
  it('never touches another report', () => {
    const next = withReportState(role({ spawnable: ['q'], requiredReports: ['q'] }), 'r', 'use')
    expect(next.spawnable).toEqual(['q', 'r'])
    expect(next.requiredReports).toEqual(['q'])
  })
})

describe('responsibilities as a list', () => {
  it('adds a trimmed line with a leading dash or bullet stripped, never a blank one', () => {
    expect(addResponsibility([], '  - Run the tests ')).toEqual(['Run the tests'])
    expect(addResponsibility(['a'], '• b')).toEqual(['a', 'b'])
    const same = ['a']
    expect(addResponsibility(same, '   ')).toBe(same)
    expect(addResponsibility(same, '- ')).toBe(same)
  })
})

describe('footer and labels', () => {
  it('says the save status truthfully', () => {
    expect(saveStatusText({ state: 'idle' })).toBe('')
    expect(saveStatusText({ state: 'saving' })).toBe('Saving…')
    expect(saveStatusText({ state: 'saved' })).toBe('Saved')
    expect(saveStatusText({ state: 'error', message: 'disk full' })).toBe('Save failed: disk full')
  })
  it('ranks tier cost 1 to 4 with no figure', () => {
    expect([TIER_COST_RANK.fast, TIER_COST_RANK.everyday, TIER_COST_RANK.deep, TIER_COST_RANK.top]).toEqual([1, 2, 3, 4])
  })
  it('counts roles and groups in words', () => {
    expect(teamCountText(1, 0)).toEqual({ roles: '1 role', groups: null })
    expect(teamCountText(4, 1)).toEqual({ roles: '4 roles', groups: 'in 1 group' })
    expect(teamCountText(5, 2).groups).toBe('in 2 groups')
  })
  it('names a mixed tool group "some on"', () => {
    expect(groupSwitchLabel({ label: 'Change files' }, 'mixed')).toBe('Change files, some on')
    expect(groupSwitchLabel({ label: 'Change files' }, 'on')).toBe('Change files')
  })
  it('the Suggestions button names its count', () => {
    expect(suggestionsLabel(0)).toBe('Suggestions')
    expect(suggestionsLabel(3)).toBe('Suggestions, 3 waiting')
  })
  it('a suggestion line names its roles and clamps untrusted text', () => {
    expect(suggestionLine(['Reviewer'], 'Reviews a change')).toBe('For Reviewer · Reviews a change')
    expect(suggestionLine(['A', 'B'], undefined)).toBe('For A and B')
    expect(suggestionLine([], undefined)).toBe('No role yet')
    expect(suggestionLine(['R'], 'x'.repeat(200)).length).toBeLessThan(110)
  })
})
