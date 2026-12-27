import { describe, expect, it } from 'vitest'
import { isRankReason, rankLabel, rankWork, type WorkSignals } from './workOrder'

const minute = 60_000
const now = 1_800_000_000_000

interface Task {
  id: string
  title?: string
  work?: WorkSignals
  after?: readonly string[]
  waitingSince?: number
}

function rank(tasks: readonly Task[], clock = now): string[] {
  return rankWork(tasks, clock).map(({ task }) => task.id)
}

// The orchestration caller checks readiness. Keep that set fixed in tests that change only the rank.
function rankedRoots(tasks: readonly Task[], clock = now): string[] {
  const ids = new Set(tasks.map(({ id }) => id))
  return rankWork(tasks, clock)
    .filter(({ task }) => !task.after?.some((parent) => ids.has(parent)))
    .map(({ task }) => task.id)
}

describe('rankWork', () => {
  it('preserves existing order and object identity without useful priority signals', () => {
    const tasks: readonly Task[] = Object.freeze([
      Object.freeze({ id: 'z', after: Object.freeze(['unknown']) }),
      Object.freeze({ id: 'a', work: Object.freeze({ complexity: 'critical', impact: 'high' } as const) }),
      Object.freeze({ id: 'b', after: Object.freeze(['z']) })
    ])
    const ranked = rankWork(tasks, now)
    expect(ranked.map(({ reason }) => reason)).toEqual(['plan-order', 'plan-order', 'plan-order'])
    ranked.forEach(({ task }, index) => expect(task).toBe(tasks[index]))
  })

  it('promotes the blocker of a changed goal with the same ready set', () => {
    const tasks: Task[] = [
      { id: 'first', work: { focus: true } },
      { id: 'prerequisite' },
      { id: 'goal', after: ['prerequisite'] }
    ]
    expect(rankedRoots(tasks)).toEqual(['first', 'prerequisite'])
    const revised = tasks.map((task) => ({ ...task, work: { focus: task.id === 'goal' } }))
    expect(rankedRoots(revised)).toEqual(['prerequisite', 'first'])
    expect(rankWork(revised, now).find(({ task }) => task.id === 'prerequisite')?.reason).toBe('focus')
  })

  it('waits until a commitment has tight slack, including time needed by its dependent', () => {
    const tasks: Task[] = [
      { id: 'earlier' },
      { id: 'prerequisite', work: { minutes: 3 } },
      { id: 'commitment', after: ['prerequisite'], work: { dueAt: now + 55 * minute, minutes: 22 } }
    ]
    expect(rankedRoots(tasks)).toEqual(['earlier', 'prerequisite'])
    expect(rankedRoots(tasks, now + 16 * minute)).toEqual(['prerequisite', 'earlier'])
    expect(rankWork(tasks, now + 16 * minute)[0]).toEqual({ task: tasks[1], reason: 'deadline' })
  })

  it('honors explicit focus alongside deadlines and distinguishes nearby short commitments', () => {
    const tasks: Task[] = [
      { id: 'later', work: { dueAt: now + 5 * minute, minutes: 1 } },
      { id: 'sooner', work: { dueAt: now + 3 * minute, minutes: 1 } },
      { id: 'prerequisite' },
      { id: 'goal', after: ['prerequisite'], work: { focus: true, dueAt: now + 3 * minute } }
    ]
    expect(rankedRoots(tasks)).toEqual(['prerequisite', 'sooner', 'later'])
    expect(rankWork(tasks, now)[0]).toEqual({ task: tasks[2], reason: 'focus' })
  })

  it('accounts for serial work without charging a parallel branch to its siblings', () => {
    const tasks: Task[] = [
      { id: 'ordinary' },
      { id: 'short', work: { minutes: 2 } },
      { id: 'long', work: { minutes: 20 } },
      { id: 'followup', after: ['long'], work: { minutes: 18 } },
      { id: 'commitment', after: ['short', 'followup'], work: { dueAt: now + 60 * minute, minutes: 10 } }
    ]
    expect(rankedRoots(tasks)).toEqual(['long', 'ordinary', 'short'])
  })

  it('promotes an untagged prerequisite with material fan-out and counts each descendant once', () => {
    const tasks: Task[] = [
      { id: 'ordinary' },
      { id: 'flat' },
      { id: 'diamond' },
      { id: 'flat-left', after: ['flat', 'flat'] },
      { id: 'flat-middle', after: ['flat'] },
      { id: 'flat-right', after: ['flat'] },
      { id: 'diamond-left', after: ['diamond'] },
      { id: 'diamond-right', after: ['diamond'] },
      { id: 'join', after: ['diamond-left', 'diamond-right'] }
    ]
    expect(rankedRoots(tasks)).toEqual(['flat', 'diamond', 'ordinary'])
  })

  it('promotes a single high-impact dependent over a broad ordinary branch', () => {
    const tasks: Task[] = [
      { id: 'ordinary-blocker' },
      ...Array.from({ length: 8 }, (_, index) => ({ id: `ordinary-${index}`, after: ['ordinary-blocker'] })),
      { id: 'important-blocker' },
      { id: 'important', after: ['important-blocker'], work: { impact: 'high' } }
    ]
    expect(rankWork(tasks, now)[0]).toEqual({ task: tasks[9], reason: 'unlock' })
  })

  it('advances a short check that avoids material rework until its evidence is confirmed', () => {
    const tasks: Task[] = [
      { id: 'ordinary' },
      { id: 'incidental-uncertainty', work: { evidence: 'conflicting' } },
      { id: 'check', work: { evidence: 'missing', minutes: 2 } },
      { id: 'implementation', after: ['check'], work: { minutes: 35 } }
    ]
    expect(rankWork(tasks, now)[0]).toEqual({ task: tasks[2], reason: 'uncertainty' })
    const revised = [...tasks]
    revised[2] = { ...tasks[2], work: { ...tasks[2].work, evidence: 'confirmed' } }
    expect(rankedRoots(revised)).toEqual(['ordinary', 'incidental-uncertainty', 'check'])
  })

  it('favors older work in a tie while retaining meaningful priorities', () => {
    const tasks: Task[] = [
      { id: 'newer', waitingSince: now - minute },
      { id: 'oldest', waitingSince: now - 40 * minute },
      { id: 'goal', work: { focus: true } },
      { id: 'also-newer', waitingSince: now - minute }
    ]
    expect(rank(tasks)).toEqual(['goal', 'oldest', 'newer', 'also-newer'])
    expect(rankWork(tasks, now)[1].reason).toBe('waiting')
  })

  it('ignores priority trapped behind cycles and still propagates independent goals', () => {
    const tasks: Task[] = [
      { id: 'ordinary' },
      { id: 'cycle-prerequisite' },
      { id: 'cycle-a', after: ['cycle-b', 'cycle-prerequisite'] },
      { id: 'cycle-b', after: ['cycle-a'] },
      { id: 'cycle-goal', after: ['cycle-b'], work: { focus: true, dueAt: now } },
      { id: 'self', after: ['self'], work: { impact: 'high', dueAt: now } },
      { id: 'prerequisite' },
      { id: 'goal', after: ['prerequisite'], work: { focus: true } }
    ]
    expect(rank(tasks)).toEqual(['prerequisite', 'goal', 'ordinary', 'cycle-prerequisite', 'cycle-a', 'cycle-b', 'cycle-goal', 'self'])
  })

  it('uses structure and signals even when every task identifier and industry term changes', () => {
    const tasks: Task[] = [
      { id: 'title', title: 'Review deed' },
      { id: 'check', title: 'Check survey', work: { minutes: 5 } },
      { id: 'permit', title: 'File construction permit', after: ['check'], work: { focus: true } },
      { id: 'report', title: 'File inspection report', after: ['check'] }
    ]
    const names = new Map(tasks.map((task, index) => [task.id, `asset-${tasks.length - index}`]))
    const renamed = tasks.map((task, index) => ({
      ...task,
      id: names.get(task.id)!,
      title: `Calibrate chamber ${index}`,
      after: task.after?.map((id) => names.get(id)!)
    }))
    const original = rankWork(tasks, now).map(({ task, reason }) => [names.get(task.id), reason])
    expect(rankWork(renamed, now).map(({ task, reason }) => [task.id, reason])).toEqual(original)
  })

  it('handles a thousand nodes without recursive traversal', () => {
    const tasks: Task[] = [{ id: 'ordinary' }, ...Array.from({ length: 999 }, (_, index): Task => ({
      id: String(index),
      after: index > 0 ? [String(index - 1)] : [],
      work: index === 998 ? { focus: true } : undefined
    }))]
    const ranked = rankWork(tasks, now)
    expect(ranked).toHaveLength(tasks.length)
    expect(ranked[0]).toEqual({ task: tasks[1], reason: 'focus' })
  })

  it('ignores malformed time signals and validates only bounded display reasons', () => {
    const tasks: Task[] = [
      { id: 'x', work: { dueAt: NaN, minutes: -2 }, waitingSince: Infinity },
      { id: 'y', work: { dueAt: Infinity, minutes: Infinity } }
    ]
    expect(rank(tasks)).toEqual(['x', 'y'])
    expect(isRankReason('deadline')).toBe(true)
    expect(isRankReason('constructor')).toBe(false)
    expect(isRankReason({})).toBe(false)
    expect(rankLabel('deadline')).toBe('Time is tight')
  })
})
