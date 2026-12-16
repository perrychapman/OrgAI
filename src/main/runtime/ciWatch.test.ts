import { describe, expect, it, vi } from 'vitest'
import { ciPoll, prepareCiWatch } from './ciWatch'
import { fakeCtx } from './testHelpers'
import { RepoCloneService, type RunFn } from '../repoClone'

const sha = 'a'.repeat(40)
const signal = new AbortController().signal
const response = (status: string, conclusion = '', headSha = sha) => ({
  code: 0, stdout: JSON.stringify({ databaseId: 42, status, conclusion, headSha }), stderr: ''
})

describe('GitHub Actions status', () => {
  it('validates the target and registers without a permission card', async () => {
    const ctx = fakeCtx()
    ctx.requestPermission = vi.fn()
    ctx.emit = vi.fn()
    const binary = vi.spyOn(RepoCloneService.prototype, 'resolveBinary').mockResolvedValue('gh')
    try {
      for (const repo of ['../repo', 'user/repo?token=x', 'host/owner/repo', 'owner/repo\n']) {
        expect(await prepareCiWatch(ctx, repo, 42, sha)).toContain('needs')
      }
      expect(binary).not.toHaveBeenCalled()
      const poll = await prepareCiWatch(ctx, 'owner/repo', 42, sha)
      if (typeof poll === 'string') throw Error(poll)
      expect(ctx.requestPermission).not.toHaveBeenCalled()
      for (const state of ['watching', 'running', 'running', 'success', 'stopped'] as const) poll.report(state)
      expect(ctx.emit).toHaveBeenCalledTimes(3)
      expect(ctx.emit).toHaveBeenLastCalledWith({ type: 'run.ci', runId: ctx.run.id, watch: { repo: 'owner/repo', runId: 42, sha, state: 'success' } })
    } finally {
      binary.mockRestore()
    }
  })

  it.each([undefined, ''])('retries a completed response with conclusion %s', async (conclusion) => {
    const poll = ciPoll('gh', 'owner/repo', 42, sha, async () => ({
      code: 0, stderr: '', stdout: JSON.stringify({ databaseId: 42, headSha: sha, status: 'completed', conclusion })
    }))
    expect(await poll(signal)).toBeUndefined()
    expect(await poll(signal)).toBeUndefined()
    expect(await poll(signal)).toContain('three failed checks')
  })

  it('retries malformed output without disclosing its contents', async () => {
    const poll = ciPoll('gh', 'owner/repo', 42, sha, async () => ({ code: 0, stderr: '', stdout: '{bad' }))
    expect(await poll(signal)).toBeUndefined()
    expect(await poll(signal)).toBeUndefined()
    expect(await poll(signal)).toContain('three failed checks')
  })

  it('pins the repository and run and only exposes fixed conclusions', async () => {
    const run = vi.fn<RunFn>()
    const poll = ciPoll('gh', 'owner/repo', 42, sha, run)
    for (const status of ['queued', 'waiting', 'in_progress']) {
      run.mockResolvedValueOnce(response(status))
      expect(await poll(signal)).toBeUndefined()
    }
    expect(run).toHaveBeenCalledWith('gh', ['run', 'view', '42', '--repo', 'github.com/owner/repo', '--json', 'databaseId,headSha,status,conclusion'], expect.objectContaining({ signal, timeoutMs: 15000 }))
    run.mockResolvedValueOnce(response('completed', 'success', 'b'.repeat(40)))
    expect(await poll(signal)).toContain('mismatch')
    run.mockResolvedValueOnce(response('completed', 'malicious text'))
    expect(await poll(signal)).toContain('Unknown')
    for (const result of ['success', 'failure', 'cancelled', 'timed_out']) {
      run.mockResolvedValueOnce(response('completed', result))
      expect(await poll(signal)).toContain(result)
    }
  })

  it('bounds failures without forwarding stderr', async () => {
    const poll = ciPoll('gh', 'owner/repo', 42, sha, async () => ({ code: 1, stderr: 'secret', stdout: '' }))
    expect(await poll(signal)).toBeUndefined()
    expect(await poll(signal)).toBeUndefined()
    expect(await poll(signal)).toBe('Status unknown after three failed checks. Verify GitHub CLI access.')
  })
})
