import { describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, symlinkSync, linkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ciPoll, prepareCiWatch, projectCiOrigin } from './ciWatch'
import { fakeCtx } from './testHelpers'
import { RepoCloneService, type RunFn } from '../repoClone'

const sha = 'a'.repeat(40)
const signal = new AbortController().signal
const response = (status: string, conclusion = '', headSha = sha) => ({
  code: 0, stdout: JSON.stringify({ databaseId: 42, status, conclusion, headSha }), stderr: ''
})

describe('GitHub Actions status', () => {
  it.each([
    ['https://github.com/Owner/Repo.git\n', 'owner/repo'],
    ['git@github.com:Owner/Repo.git', 'owner/repo'],
    ['ssh://git@github.com/Owner/Repo', 'owner/repo'],
    ['https://github.com.evil.test/owner/repo', undefined],
    ['https://github.com/a/b\nhttps://github.com/c/d', undefined]
  ])('pins only an unambiguous origin %s', async (stdout, expected) => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'ci-origin-')))
    try {
      mkdirSync(join(root, '.git'))
      writeFileSync(join(root, '.git', 'config'), '[remote "origin"]\n' + stdout.trim().split('\n').map(url => 'url = ' + url).join('\n'))
      expect(await projectCiOrigin(root)).toBe(expected)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('refuses redirected Git metadata, junctions, and linked configs', async () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'ci-link-')))
    try {
      const external = join(root, 'external')
      mkdirSync(external)
      const config = join(external, 'config')
      writeFileSync(config, '[remote "origin"]\nurl = https://github.com/private/repo.git\n')
      for (const kind of ['file', 'directory', 'hardlink']) {
        const project = join(root, kind)
        const git = join(project, '.git')
        mkdirSync(project)
        if (kind === 'file') writeFileSync(git, 'gitdir: ' + external)
        else if (kind === 'directory') symlinkSync(external, git, 'junction')
        else {
          mkdirSync(git)
          linkSync(config, join(git, 'config'))
        }
        expect(await projectCiOrigin(project)).toBeUndefined()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  it('validates the target and registers without a permission card', async () => {
    const ctx = fakeCtx()
    ctx.requestPermission = vi.fn()
    ctx.ciOrigin = Promise.resolve('owner/repo')
    ctx.publishCi = vi.fn()
    const binary = vi.spyOn(RepoCloneService.prototype, 'resolveBinary').mockResolvedValue('gh')
    try {
      for (const repo of ['../repo', 'user/repo?token=x', 'host/owner/repo', 'owner/repo\n']) {
        expect(await prepareCiWatch(ctx, repo, 42, sha)).toContain('needs')
      }
      expect(await prepareCiWatch(ctx, 'other/private', 42, sha)).toContain('origin')
      expect(binary).not.toHaveBeenCalled()
      const poll = await prepareCiWatch(ctx, 'owner/repo', 42, sha)
      if (typeof poll === 'string') throw Error(poll)
      expect(ctx.requestPermission).not.toHaveBeenCalled()
      for (const state of ['watching', 'running', 'running', 'success', 'stopped'] as const) poll.report(state)
      expect(ctx.publishCi).toHaveBeenCalledTimes(3)
      expect(ctx.publishCi).toHaveBeenLastCalledWith({ repo: 'owner/repo', runId: 42, sha, state: 'success' })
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
