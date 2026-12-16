import { beforeEach, describe, expect, it } from 'vitest'
import { ACTIVITY_KINDS } from '@shared/types'
import { TOOL_KINDS, toolKindOf } from '@shared/view/activityKind'
import { humanizeToolUse } from '@shared/view/transcriptRows'
import { ACTIVITY_KIND_MEMO_MAX, activityKindFor, describeTool, harnessToolActivity, resetActivityKindsForTest, settleAgent, skillActivity } from './activity'

describe('activity kinds (F5 A9)', () => {
  beforeEach(() => resetActivityKindsForTest())

  it('the kind comes from the same decision that wrote the activity string', () => {
    const cases: [string, unknown, ActivityKindLike][] = [
      ['Read', { file_path: '/a/b/memos.ts' }, 'read'],
      ['Edit', { file_path: 'src/x.ts' }, 'edit'],
      ['Write', { file_path: 'src/y.ts' }, 'edit'],
      ['Bash', { command: 'npm test' }, 'run'],
      ['Grep', { pattern: 'foo' }, 'search'],
      ['WebFetch', { url: 'https://example.com' }, 'read'],
      ['Agent', { subagent_type: 'tester' }, 'agent'],
      ['SendMessage', { to: 'impl-1' }, 'message'],
      ['TodoWrite', {}, 'plan'],
      ['mcp__github__create_issue', {}, 'other']
    ]
    for (const [name, input, kind] of cases) {
      const activity = describeTool(name, input)
      expect(activityKindFor({ activity, state: 'tool' }), name).toBe(kind)
    }
  })

  it('harness tools and skills get their kinds', () => {
    expect(activityKindFor({ activity: describeTool('ask_user', {}, { harness: true }), state: 'waiting' })).toBe('ask')
    expect(activityKindFor({ activity: describeTool('set_plan', {}, { harness: true }), state: 'tool' })).toBe('plan')
    expect(activityKindFor({ activity: describeTool('todo_list', { action: 'add', title: 'x' }, { harness: true }), state: 'tool' })).toBe('plan')
    expect(activityKindFor({ activity: describeTool('delegate_agent', { role: 'Tester' }, { harness: true }), state: 'delegating' })).toBe('agent')
    expect(activityKindFor({ activity: harnessToolActivity('request_permission_rules'), state: 'waiting' })).toBe('permission')
    expect(activityKindFor({ activity: harnessToolActivity('propose_org_chart'), state: 'tool' })).toBe('propose')
    expect(activityKindFor({ activity: skillActivity('frontend-design'), state: 'tool' })).toBe('skill')
  })

  it('unknown activity is neutral, never guessed from the text; thinking comes from the state', () => {
    expect(activityKindFor({ activity: 'Reading the room', state: 'tool' })).toBe('other')
    expect(activityKindFor({ activity: 'Editing 3 files', state: 'tool' })).toBe('other')
    expect(activityKindFor({ activity: 'Thinking…', state: 'thinking' })).toBe('thinking')
    expect(activityKindFor({ activity: '', state: 'starting' })).toBe('thinking')
    expect(activityKindFor({ activity: 'Finished', state: 'done' })).toBe('other')
  })

  it('keeps the previous kind while the activity string is unchanged', () => {
    const activity = describeTool('Edit', { file_path: 'a.ts' })
    resetActivityKindsForTest()
    expect(activityKindFor({ activity, state: 'tool' }, { activity, activityKind: 'edit' })).toBe('edit')
    expect(activityKindFor({ activity: 'Other', state: 'tool' }, { activity, activityKind: 'edit' })).toBe('other')
    // A junk stored kind is not carried.
    expect(activityKindFor({ activity, state: 'tool' }, { activity, activityKind: 'bogus' as never })).toBe('other')
  })

  it('a settled agent reads its terminal kind', () => {
    const live = { id: 'root', roleId: null, roleSlug: 'x', name: 'x', parentId: null, spawnToolUseId: null, state: 'tool' as const, activity: describeTool('Bash', { command: 'ls' }), activityKind: 'run' as const, inputTokens: 0, outputTokens: 0, costUsd: 0, startedAt: 1 }
    const settled = settleAgent(live, true, 'finished', 'root')
    expect(activityKindFor(settled, live)).toBe('other')
  })

  it('the memo is bounded', () => {
    for (let i = 0; i < ACTIVITY_KIND_MEMO_MAX + 50; i++) describeTool('Read', { file_path: `f${i}.ts` })
    expect(activityKindFor({ activity: describeTool('Read', { file_path: 'f0.ts' }), state: 'tool' })).toBe('read')
    resetActivityKindsForTest()
    for (let i = 0; i < ACTIVITY_KIND_MEMO_MAX + 1; i++) describeTool('Read', { file_path: `g${i}.ts` })
    // The oldest string fell out: neutral, not guessed.
    expect(activityKindFor({ activity: 'Reading g0.ts', state: 'tool' })).toBe('other')
    expect(activityKindFor({ activity: `Reading g${ACTIVITY_KIND_MEMO_MAX}.ts`, state: 'tool' })).toBe('read')
  })

  it('one table: the transcript row kind agrees with toolKindOf for every name in it', () => {
    for (const name of Object.keys(TOOL_KINDS)) {
      expect(humanizeToolUse(name, {}).kind, name).toBe(toolKindOf(name))
      expect(humanizeToolUse(`mcp__orgai__${name}`, {}).kind, name).toBe(toolKindOf(name))
    }
    expect(toolKindOf('propose_anything')).toBe('propose')
    expect(toolKindOf('constructor')).toBe('other')
    expect(toolKindOf('__proto__')).toBe('other')
    for (const k of Object.values(TOOL_KINDS)) expect(ACTIVITY_KINDS).toContain(k)
  })
})

type ActivityKindLike = (typeof ACTIVITY_KINDS)[number]
