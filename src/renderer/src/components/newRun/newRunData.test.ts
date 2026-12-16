import { describe, expect, it } from 'vitest'
import type { RunSummary } from '@shared/types'
import { SPEND_CUSTOM, SPEND_DEFAULT, parseRunLimit, pickUpRuns, roleNamesLine, scheduleSeed, shortScheduleName, spendLimitChoice, spendLimitOptions, teamGroups, validExcluded, whoCountText } from './newRunData'

describe('schedule seed', () => {
  const base = { projectId: 'p', prompt: 'Check the dependencies for known problems and open a summary', single: false, projectMode: 'default' as const, pickedMode: null, pickedModel: null, limitUsd: null, excludedCount: 0, pickedEffort: false, pickedGoal: false }
  it('names the schedule with a short clamp of the first line', () => {
    expect(shortScheduleName('Fix the flaky test\nthen more')).toBe('Fix the flaky test')
    const name = shortScheduleName('Check the dependencies for known problems and open a summary of what needs an update')
    expect(name.length).toBeLessThanOrEqual(49)
    expect(name.endsWith('…')).toBe(true)
    expect(name).not.toMatch(/\s…$/)
  })
  it('carries the limit, the model and a narrower mode', () => {
    const s = scheduleSeed({ ...base, limitUsd: 0.25, pickedMode: 'plan', pickedModel: { model: 'm', connection: 'anthropic' } })
    expect(s).toMatchObject({ budgetUsd: 0.25, permissionMode: 'plan', model: { model: 'm', connection: 'anthropic' }, notKept: [] })
  })
  it('drops a wider mode and Bypass, and names what it cannot hold', () => {
    const wide = scheduleSeed({ ...base, pickedMode: 'auto', excludedCount: 2, pickedEffort: true, pickedGoal: true })
    expect(wide.permissionMode).toBeNull()
    expect(wide.notKept).toEqual(['the roles you left out', 'the effort you chose', 'the goal you chose', 'a permission mode that asks less than the project’s'])
    expect(scheduleSeed({ ...base, projectMode: 'bypassPermissions', pickedMode: 'bypassPermissions' }).permissionMode).toBeNull()
    expect(scheduleSeed({ ...base, projectMode: 'auto', pickedMode: 'bypassPermissions' }).permissionMode).toBeNull()
  })
})

const role = (id: string, name: string, reportsTo: string | null) => ({ id, name, color: '#123456', reportsTo })

describe('teamGroups', () => {
  it('makes one group per direct report of the root, counting everyone below', () => {
    const roles = [role('o', 'Orchestrator', null), role('b', 'Build lead', 'o'), role('i1', 'Implementer', 'b'), role('i2', 'Tester', 'b'), role('r', 'Researcher', 'o')]
    const groups = teamGroups(roles)
    expect(groups.map((g) => [g.name, g.count])).toEqual([['Build lead', 3], ['Researcher', 1]])
    expect(groups[0].roleNames).toEqual(['Build lead', 'Implementer', 'Tester'])
  })
  it('is empty with no root or no reports', () => {
    expect(teamGroups([])).toEqual([])
    expect(teamGroups([role('o', 'Orchestrator', null)])).toEqual([])
  })
  it('survives a loop in the saved tree', () => {
    expect(teamGroups([role('o', 'O', null), role('a', 'A', 'o'), role('b', 'B', 'a'), role('a2', 'A2', 'b')]).length).toBe(1)
  })
})

describe('roleNamesLine', () => {
  it('caps a long list', () => {
    expect(roleNamesLine(['a', 'b'])).toBe('a, b')
    expect(roleNamesLine(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c and 2 more')
  })
})

const run = (id: string, over: Partial<RunSummary> = {}): RunSummary =>
  ({ id, projectId: 'p', kind: 'work', prompt: id, status: 'finished', startedAt: Number(id.replace(/\D/g, '')) || 1, ...over }) as RunSummary

describe('teamGroups roleIds and agents', () => {
  const r = (id: string, reportsTo: string | null, maxConcurrent?: number) => ({ id, name: id, color: '#111111', reportsTo, ...(maxConcurrent ? { maxConcurrent } : {}) })
  it('lists every role of a group and sums caps only when each role has one', () => {
    const g = teamGroups([r('o', null), r('b', 'o', 1), r('i', 'b', 3), r('x', 'o')])
    expect(g[0].roleIds).toEqual(['b', 'i'])
    expect(g[0].agents).toBe(4)
    expect(g[1].agents).toBeNull()
  })
})

describe('whoCountText', () => {
  const r = (id: string, reportsTo: string | null, maxConcurrent?: number) => ({ id, name: id, color: '#111111', reportsTo, ...(maxConcurrent ? { maxConcurrent } : {}) })
  it('says roles when agents are not bounded', () => {
    expect(whoCountText([r('o', null), r('a', 'o'), r('b', 'a')], [])).toBe('3 roles')
    expect(whoCountText([r('o', null), r('a', 'o'), r('b', 'a')], ['a'])).toBe('up to 1 agent')
  })
  it('says agents when every role has a cap, or the project caps agents per run', () => {
    const roles = [r('o', null), r('a', 'o', 2), r('b', 'a', 3), r('c', 'o', 1)]
    expect(whoCountText(roles, [])).toBe('up to 7 agents')
    expect(whoCountText(roles, ['a'])).toBe('up to 2 agents')
    expect(whoCountText([r('o', null), r('a', 'o')], [], 4)).toBe('up to 5 agents')
    expect(whoCountText(roles, [], 2)).toBe('up to 3 agents')
  })
})

describe('validExcluded', () => {
  it('drops ids that are no group', () => {
    const g = teamGroups([role('o', 'O', null), role('a', 'A', 'o')])
    expect(validExcluded(g, ['a', 'gone'])).toEqual(['a'])
  })
})

describe('parseRunLimit', () => {
  it('treats empty as the project default', () => {
    expect(parseRunLimit('  ')).toEqual({ ok: true, usd: null })
  })
  it('accepts an amount up to the project limit and refuses more', () => {
    expect(parseRunLimit('2.5', 5)).toEqual({ ok: true, usd: 2.5 })
    expect(parseRunLimit('$5', 5)).toEqual({ ok: true, usd: 5 })
    expect(parseRunLimit('6', 5).ok).toBe(false)
  })
  it('refuses zero, negative and text', () => {
    for (const t of ['0', '-1', 'abc', '0.001']) expect(parseRunLimit(t).ok).toBe(false)
  })
})

describe('spendLimitOptions', () => {
  it('offers the project cap, amounts strictly below it and Custom, never No limit, for a capped project', () => {
    const o = spendLimitOptions(5)
    expect(o.map((x) => [x.value, x.label, x.text])).toEqual([
      [SPEND_DEFAULT, '$5.00', ''],
      ['1', '$1.00', '1'],
      ['2.5', '$2.50', '2.5'],
      [SPEND_CUSTOM, 'Custom', '']
    ])
    for (const x of o) if (x.text) expect(parseRunLimit(x.text, 5)).toEqual({ ok: true, usd: Number(x.text) })
    expect(o.some((x) => /no limit/i.test(x.label))).toBe(false)
  })
  it('never offers an amount at or above a small cap', () => {
    expect(spendLimitOptions(1).map((x) => x.label)).toEqual(['$1.00', '$0.50', 'Custom'])
    expect(spendLimitOptions(2).map((x) => x.label)).toEqual(['$2.00', '$1.00', 'Custom'])
    expect(spendLimitOptions(0.01).map((x) => x.label)).toEqual(['$0.01', 'Custom'])
    for (const cap of [0.01, 0.5, 1, 2, 3.33, 5, 100]) {
      for (const x of spendLimitOptions(cap)) if (x.text) expect(Number(x.text)).toBeLessThan(cap)
    }
  })
  it('never shows a cap above what it is', () => {
    expect(spendLimitOptions(10.005)[0].label).toBe('$10.00')
  })
  it('offers No limit only for a project without a cap', () => {
    for (const cap of [undefined, 0, -1, Number.NaN]) {
      expect(spendLimitOptions(cap).map((x) => x.label)).toEqual(['No limit', '$1.00', '$5.00', 'Custom'])
    }
  })
  it('reads the shown choice from the typed text', () => {
    const o = spendLimitOptions(5)
    expect(spendLimitChoice(o, '', false)).toBe(SPEND_DEFAULT)
    expect(spendLimitChoice(o, '2.50', false)).toBe('2.5')
    expect(spendLimitChoice(o, '$1', false)).toBe('1')
    expect(spendLimitChoice(o, '3', false)).toBe(SPEND_CUSTOM)
    expect(spendLimitChoice(o, '', true)).toBe(SPEND_CUSTOM)
  })
})

describe('pickUpRuns', () => {
  it('lists finished work runs newest first and skips open ones and other kinds', () => {
    const rows = pickUpRuns([run('r1'), run('r2'), run('r3', { status: 'running' }), run('r4', { kind: 'setup' })])
    expect(rows.map((r) => r.id)).toEqual(['r2', 'r1'])
  })
  it('limits the list', () => {
    expect(pickUpRuns([run('r1'), run('r2'), run('r3'), run('r4')], 2)).toHaveLength(2)
  })
})
