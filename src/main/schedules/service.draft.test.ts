import { afterEach, describe, expect, it, vi } from 'vitest'
import { DRAFT_TEXT_MAX_CHARS, SCHEDULE_DRAFT_SUMMARY_MAX_CHARS } from '@shared/types'
import type { ScheduleServiceDeps } from './service'
import { DRAFT_BYPASS_NOTE, DRAFT_UNAVAILABLE } from './service'
import { fakeEnv, fakeProject, type FakeEnv } from './testkit'

let env: FakeEnv
afterEach(() => env?.cleanup())

type Complete = NonNullable<ScheduleServiceDeps['complete']>
const reply = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({ name: 'Morning review', prompt: 'Review new pull requests.', summary: 'Reviews PRs every weekday at 09:00.', timing: { kind: 'daily', time: '09:00', days: [1, 2, 3, 4, 5] }, uses: [], ...over })
const answering = (text: string, extra: { model?: string; costUsd?: number | null } = {}) =>
  vi.fn<Complete>(async () => ({ text, model: 'haiku', costUsd: 0.002, ...extra }))
const live = (): AbortSignal => new AbortController().signal
const ask = (over: Record<string, unknown> = {}) => ({ text: 'Review PRs every weekday morning', target: { kind: 'team', projectId: 'p1' }, ...over })

function withLibrary(complete: Complete | undefined): FakeEnv {
  const e = fakeEnv(complete ? { complete } : {})
  e.library.skills.push({ id: 'lib_s1', name: 'PR review' })
  e.library.mcp.push({ id: 'lib_m1', name: 'GitHub' })
  return e
}

describe('ScheduleService.draft', () => {
  it('returns a draft for the caller\'s target with next runs, summary, notes, cost and model', async () => {
    const complete = answering(reply({ uses: ['lib_s1'] }))
    env = withLibrary(complete)
    const r = await env.service.draft(ask(), live())
    expect(r.draft).toEqual({
      name: 'Morning review',
      prompt: 'Review new pull requests.',
      target: { kind: 'team', projectId: 'p1' },
      timing: { kind: 'daily', time: '09:00', days: [1, 2, 3, 4, 5] },
      enabled: true,
      uses: [{ kind: 'skill', libraryId: 'lib_s1' }]
    })
    expect(r.draft).not.toHaveProperty('id')
    expect(r.summary).toBe('Reviews PRs every weekday at 09:00.')
    expect(r.nextRuns).toHaveLength(3)
    // 2026-11-12 is a Thursday, 10:00: the next weekday 09:00 is Friday the 13th.
    expect(r.nextRuns[0]).toBe(new Date(2026, 10, 13, 9, 0).getTime())
    expect(r.notes).toEqual([])
    expect(r.costUsd).toBe(0.002)
    expect(r.model).toBe('haiku')
    expect(complete).toHaveBeenCalledTimes(1)
    const [target, req] = complete.mock.calls[0]
    expect(target).toEqual({ kind: 'team', projectId: 'p1' })
    expect(req.prompt).toContain('Review PRs every weekday morning')
    expect(req.prompt).toContain('skill lib_s1 | name=PR review | in project=no')
    expect(req.system.length).toBeGreaterThan(50)
    expect(req.signal).toBeInstanceOf(AbortSignal)
  })

  it('does not call the model for a bad text, a bad target or a missing project', async () => {
    const complete = answering(reply())
    env = withLibrary(complete)
    for (const bad of [null, 'x', {}, { text: 5 }, { text: '   ' }, { text: 'x'.repeat(DRAFT_TEXT_MAX_CHARS + 1), target: { kind: 'ask' } }]) {
      await expect(env.service.draft(bad, live())).rejects.toThrow()
    }
    await expect(env.service.draft({ text: 'x' }, live())).rejects.toThrow('Choose what the schedule runs.')
    await expect(env.service.draft({ text: 'x', target: { kind: 'ask', allowEdits: 'yes' } }, live())).rejects.toThrow(/Allow edits/)
    await expect(env.service.draft(ask({ target: { kind: 'team', projectId: 'gone' } }), live())).rejects.toThrow('That project no longer exists. Choose another project.')
    await expect(env.service.draft(ask({ target: { kind: 'team', projectId: 'quick' } }), live())).rejects.toThrow('That project no longer exists.')
    env.folderProblems.set('/bad', 'That folder does not exist.')
    await expect(env.service.draft(ask({ target: { kind: 'ask', folder: '/bad' } }), live())).rejects.toThrow('That folder does not exist.')
    expect(complete).not.toHaveBeenCalled()
  })

  it('accepts exactly DRAFT_TEXT_MAX_CHARS characters', async () => {
    const complete = answering(reply())
    env = withLibrary(complete)
    await env.service.draft(ask({ text: 'x'.repeat(DRAFT_TEXT_MAX_CHARS) }), live())
    expect(complete).toHaveBeenCalledTimes(1)
  })

  it('says drafting is not available without a model call', async () => {
    env = withLibrary(undefined)
    await expect(env.service.draft(ask(), live())).rejects.toThrow(DRAFT_UNAVAILABLE)
    expect(DRAFT_UNAVAILABLE).toBe('Drafting a schedule is not available here.')
  })

  it('carries the caller\'s target and no bypass whatever the model asks for, and drops an unknown use', async () => {
    env = withLibrary(
      answering(
        reply({
          permissionMode: 'bypassPermissions',
          target: { kind: 'team', projectId: 'other' },
          projectId: 'other',
          budgetUsd: 999,
          modelSelection: { model: 'opus', connection: 'anthropic' },
          uses: ['lib_s1', 'lib_unknown']
        })
      )
    )
    const r = await env.service.draft(ask(), live())
    expect(r.draft.target).toEqual({ kind: 'team', projectId: 'p1' })
    expect(r.draft.permissionMode).toBeUndefined()
    expect(r.draft).not.toHaveProperty('budgetUsd')
    expect(r.draft).not.toHaveProperty('modelSelection')
    expect(r.draft).not.toHaveProperty('expiresAt')
    expect(r.draft.uses).toEqual([{ kind: 'skill', libraryId: 'lib_s1' }])
    expect(r.notes).toEqual(['A skill or tool the assistant named is not in your library, so it was left out.'])
  })

  it('narrows a bypass project to Default with a note', async () => {
    env = withLibrary(answering(reply()))
    env.projects.set('p1', fakeProject('p1', { permissionMode: 'bypassPermissions' }))
    const r = await env.service.draft(ask(), live())
    expect(r.draft.permissionMode).toBe('default')
    expect(r.notes).toEqual([DRAFT_BYPASS_NOTE])
    expect(DRAFT_BYPASS_NOTE).toBe('This project runs without permission checks, so the draft asks as usual (Default). Change it in Edit details.')
    // Another project mode is left alone (inherited at save).
    env.projects.set('p1', fakeProject('p1', { permissionMode: 'plan' }))
    expect((await env.service.draft(ask(), live())).draft.permissionMode).toBeUndefined()
  })

  it('drafts a Chat schedule with no uses and no library lines', async () => {
    const complete = answering(reply({ uses: ['lib_s1'] }))
    env = withLibrary(complete)
    const r = await env.service.draft({ text: 'Summarise my day', target: { kind: 'ask', folder: '/ok', allowEdits: false } }, live())
    expect(r.draft.target).toEqual({ kind: 'ask', folder: '/ok', allowEdits: false })
    expect(r.draft.uses).toBeUndefined()
    expect(r.notes).toHaveLength(1)
    expect(complete.mock.calls[0][1].prompt).not.toContain('lib_s1')
  })

  it('refuses an answer that is not JSON, with the sentence', async () => {
    env = withLibrary(answering('I would suggest a daily review, hope that helps!'))
    await expect(env.service.draft(ask(), live())).rejects.toThrow("The assistant's answer could not be read. Try again, or write the schedule yourself.")
  })

  it('refuses a draft the save would refuse, quoting the save sentence', async () => {
    env = withLibrary(answering(reply({ timing: { kind: 'cron', expression: '* * * * *' } })))
    await expect(env.service.draft(ask(), live())).rejects.toThrow(/^The draft could not be used: That cron expression can fire .*Try rewording, or write it yourself\.$/)
    env = withLibrary(answering(reply({ timing: { kind: 'interval', everyMinutes: 5 } })))
    await expect(env.service.draft(ask(), live())).rejects.toThrow('The draft could not be used: The shortest interval is 15 minutes. Try rewording, or write it yourself.')
    env = withLibrary(answering(reply({ timing: { kind: 'once', at: '2020-01-01T09:00' } })))
    await expect(env.service.draft(ask(), live())).rejects.toThrow('The draft could not be used: That time has already passed. Choose a time in the future. Try rewording, or write it yourself.')
    env = withLibrary(answering(reply({ timing: { kind: 'once', at: 'next tuesday' } })))
    await expect(env.service.draft(ask(), live())).rejects.toThrow(/^The draft could not be used: Choose a date and time for the single run\./)
    env = withLibrary(answering(reply({ timing: 'daily at nine' })))
    await expect(env.service.draft(ask(), live())).rejects.toThrow(/^The draft could not be used: Choose when the schedule runs\./)
    env = withLibrary(answering(reply({ name: '', prompt: '   ' })))
    await expect(env.service.draft(ask(), live())).rejects.toThrow(/^The draft could not be used: Give the schedule a name\./)
    env = withLibrary(answering(reply({ prompt: 'p'.repeat(9000) })))
    await expect(env.service.draft(ask(), live())).rejects.toThrow(/^The draft could not be used: The instructions can be at most/)
  })

  it('accepts a once time in the future, in local time', async () => {
    env = withLibrary(answering(reply({ timing: { kind: 'once', at: '2026-12-24T08:30' } })))
    const r = await env.service.draft(ask(), live())
    expect(r.draft.timing).toEqual({ kind: 'once', at: new Date(2026, 11, 24, 8, 30).getTime() })
    expect(r.nextRuns).toEqual([new Date(2026, 11, 24, 8, 30).getTime()])
  })

  it('lets complete\'s own refusal reach the caller unchanged', async () => {
    const refusal = 'The daily spend limit for this project is reached, so no draft was made.'
    const complete = vi.fn<Complete>(async () => {
      throw new Error(refusal)
    })
    env = withLibrary(complete)
    await expect(env.service.draft(ask(), live())).rejects.toThrow(new RegExp(`^${refusal.replace(/[.]/g, '\\.')}$`))
  })

  it('stores nothing and pushes no change', async () => {
    env = withLibrary(answering(reply({ uses: ['lib_s1'] })))
    const saved = env.service.save({ name: 'Existing', prompt: 'p', target: { kind: 'team', projectId: 'p1' }, timing: { kind: 'daily', time: '01:00' } })
    const before = JSON.stringify({ schedules: env.store.list(), history: env.store.history(saved.id) })
    const pushes = env.changed.length
    await env.service.draft(ask(), live())
    await env.service.draft(ask(), live())
    expect(JSON.stringify({ schedules: env.store.list(), history: env.store.history(saved.id) })).toBe(before)
    expect(env.store.list()).toHaveLength(1)
    expect(env.changed).toHaveLength(pushes)
    expect(env.starts).toEqual([])
  })

  it('passes a cost of null through (never zero) and omits an unknown model', async () => {
    env = withLibrary(answering(reply(), { costUsd: null, model: '' }))
    const r = await env.service.draft(ask(), live())
    expect(r.costUsd).toBeNull()
    expect(r).not.toHaveProperty('model')
    env.cleanup()
    env = withLibrary(vi.fn<Complete>(async () => ({ text: reply(), costUsd: Number.NaN })))
    expect((await env.service.draft(ask(), live())).costUsd).toBeNull()
  })

  it('falls back to a main-written summary when the model gave none, and clamps a long one', async () => {
    env = withLibrary(answering(reply({ summary: '' })))
    const r = await env.service.draft(ask(), live())
    expect(r.summary).toBe('Morning review: Weekdays at 09:00')
    env.cleanup()
    env = withLibrary(answering(reply({ summary: 's'.repeat(1000) })))
    expect((await env.service.draft(ask(), live())).summary.length).toBeLessThanOrEqual(SCHEDULE_DRAFT_SUMMARY_MAX_CHARS)
  })

  it('a draft that passes is one the save accepts', async () => {
    env = withLibrary(answering(reply({ uses: ['lib_s1', 'lib_m1'] })))
    const r = await env.service.draft(ask(), live())
    const saved = env.service.save(r.draft)
    expect(saved.uses).toEqual([{ kind: 'skill', libraryId: 'lib_s1' }, { kind: 'mcp', libraryId: 'lib_m1' }])
    expect(saved.nextRunAt).toBe(r.nextRuns[0])
  })

  it('reports a cancelled call as cancelled', async () => {
    const controller = new AbortController()
    env = withLibrary(
      vi.fn<Complete>(async () => {
        controller.abort()
        return { text: reply(), costUsd: 0.001 }
      })
    )
    await expect(env.service.draft(ask(), controller.signal)).rejects.toThrow('The draft was cancelled.')
  })
})
