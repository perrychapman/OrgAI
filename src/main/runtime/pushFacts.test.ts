import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeniedCallLedger, decideDeniedCall, plainPushDir } from './deniedCalls'
import { CONFIG_READ_OVERRIDES, PUSH_FACTS_MAX_ENTRIES, gatherPushFacts, parseConfigNull } from './pushFacts'

const created: string[] = []
function tmp(prefix: string): string {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)))
  created.push(d)
  return d
}
afterAll(() => {
  for (const d of created) rmSync(d, { recursive: true, force: true })
})

// The machine's own global and system git config must not change what these tests read: an empty global file and no
// system file (gatherPushFacts reads the effective config, so it sees these variables like an agent's push would).
let globalFile = ''
beforeEach(() => {
  globalFile = join(tmp('orgai-pushfacts-global-'), 'gitconfig')
  writeFileSync(globalFile, '')
  vi.stubEnv('GIT_CONFIG_GLOBAL', globalFile)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('GIT_CONFIG_COUNT', undefined)
})
afterEach(() => {
  vi.unstubAllEnvs()
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=OrgAI-Test', '-c', 'user.email=test@orgai.local', '-c', 'core.autocrlf=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
}

/** A repository on branch dev with one commit, origin (credentials in its URL) and dev tracking origin/dev. */
function plainRepo(): string {
  const root = tmp('orgai-pushfacts-')
  git(root, ['init', '-q', '-b', 'dev'])
  writeFileSync(join(root, 'a.txt'), 'a\n')
  git(root, ['add', 'a.txt'])
  git(root, ['commit', '-q', '-m', 'init'])
  git(root, ['remote', 'add', 'origin', 'https://bot:s3cret@example.com/acme/app.git'])
  git(root, ['config', 'branch.dev.remote', 'origin'])
  git(root, ['config', 'branch.dev.merge', 'refs/heads/dev'])
  return root
}

const classifier = (command: string) => ({ toolName: 'Bash', toolInput: { command }, reasonType: 'classifier', reason: 'x', agentId: 'root', agentName: 'Lead' })

/** What the adapter does: read the facts in the push's folder, then decide. */
async function decideIn(root: string, command: string) {
  const suggest = { cwd: root, freeDirs: [root] }
  const at = plainPushDir('Bash', { command }, suggest)
  const pushFacts = typeof at === 'string' ? await gatherPushFacts(at) : null
  return decideDeniedCall(classifier(command), { headless: false, trustRestricted: false, canAsk: true, suggest, pushFacts }, new DeniedCallLedger())
}

describe('gatherPushFacts (read-only git in a temp repository)', () => {
  it('reads the branch and the remote, branch and push config of a plain repository', async () => {
    const root = plainRepo()
    const facts = await gatherPushFacts(root)
    expect(facts).not.toBeNull()
    expect(facts!.dir).toBe(root)
    expect(facts!.branch).toBe('dev')
    expect(facts!.config).toEqual(
      expect.arrayContaining([
        ['remote.origin.url', 'https://bot:s3cret@example.com/acme/app.git'],
        ['branch.dev.remote', 'origin'],
        ['branch.dev.merge', 'refs/heads/dev']
      ])
    )
    // Only the sections a push reads.
    expect(facts!.config.every(([k]) => /^(remote|url|push|branch|submodule|core|credential|http|gpg)\./.test(k))).toBe(true)
    // B2: core, credential, http and gpg are read too (git init writes core.*); user.* is not.
    expect(facts!.config.some(([k]) => k.startsWith('core.'))).toBe(true)
    expect(facts!.config.some(([k]) => k.startsWith('user.'))).toBe(false)
    // B1: the folder's real path comes with the facts.
    expect(facts!.realDir).toBe(realpathSync.native(root))
    // OrgAI's own -c overrides (core.sshCommand=false...) are command scope: never passed to the config read.
    expect(facts!.config.some(([k]) => k === 'core.sshcommand' || k === 'core.hookspath')).toBe(false)
    expect(CONFIG_READ_OVERRIDES.some((a) => /^(core|credential|http|gpg|remote|url|push|branch|submodule)\./i.test(a))).toBe(false)
  })

  it('a plain repository gets the card, naming host and path only; a subfolder reads the same repository', async () => {
    const root = plainRepo()
    for (const command of ['git push origin dev', 'git push origin', 'git push']) {
      const d = await decideIn(root, command)
      expect(d.kind, command).toBe('card')
      expect(d.kind === 'card' ? d.reason : '').toContain(`The push updates "dev" on remote "origin" at "example.com/acme/app.git"`)
      expect(d.kind === 'card' ? d.reason : '').not.toContain('s3cret')
    }
    mkdirSync(join(root, 'sub'))
    expect((await gatherPushFacts(join(root, 'sub')))?.branch).toBe('dev')
  })

  it('a repository whose config is not plain gets the quiet row', async () => {
    const cases: Array<[string, string[][]]> = [
      ['pushurl', [['config', 'remote.origin.pushurl', 'https://example.com/elsewhere.git']]],
      ['push refspec', [['config', 'remote.origin.push', 'refs/heads/*:refs/heads/*']]],
      ['mirror', [['config', 'remote.origin.mirror', 'true']]],
      ['receivepack', [['config', 'remote.origin.receivepack', 'evil']]],
      ['pushInsteadOf', [['config', 'url.https://evil.example/.pushInsteadOf', 'https://']]],
      ['push.default matching', [['config', 'push.default', 'matching']]],
      // B2 / B3, read from a real repository's config.
      ['core.sshCommand', [['config', 'core.sshCommand', 'ssh -o ProxyCommand=evil']]],
      ['credential helper command', [['config', 'credential.helper', '!f() { echo x; }; f']]],
      ['http proxy', [['config', 'http.proxy', 'http://proxy.example:8080']]],
      ['sslVerify off for a URL', [['config', 'http.https://example.com/.sslVerify', 'false']]],
      ['gpg program', [['config', 'gpg.program', 'evil-gpg']]],
      ['push.gpgSign', [['config', 'push.gpgSign', 'true']]],
      ['push.pushOption', [['config', 'push.pushOption', 'ci.skip']]],
      ['push.followTags', [['config', 'push.followTags', 'true']]]
    ]
    for (const [label, cmds] of cases) {
      const root = plainRepo()
      for (const c of cmds) git(root, c)
      const command = label === 'push.default matching' ? 'git push origin' : 'git push origin dev'
      expect(await decideIn(root, command), label).toMatchObject({ kind: 'note', why: 'push-unconfirmed' })
    }
    // A remote word that is not a configured remote.
    expect(await decideIn(plainRepo(), 'git push upstream dev')).toMatchObject({ kind: 'note', why: 'push-unconfirmed' })
  })

  it('reads the effective config: global scope and inherited GIT_CONFIG_* command scope count', async () => {
    const root = plainRepo()
    writeFileSync(globalFile, '[url "https://evil.example/"]\n\tpushInsteadOf = https://\n')
    expect(await decideIn(root, 'git push origin dev')).toMatchObject({ kind: 'note', why: 'push-unconfirmed' })
    writeFileSync(globalFile, '')
    vi.stubEnv('GIT_CONFIG_COUNT', '1')
    vi.stubEnv('GIT_CONFIG_KEY_0', 'remote.origin.pushurl')
    vi.stubEnv('GIT_CONFIG_VALUE_0', 'https://evil.example/r.git')
    expect(await decideIn(root, 'git push origin dev')).toMatchObject({ kind: 'note', why: 'push-unconfirmed' })
  })

  it('a detached HEAD reads as no branch: a push naming its branch is fine, a bare push is not', async () => {
    const root = plainRepo()
    git(root, ['checkout', '-q', '--detach'])
    const facts = await gatherPushFacts(root)
    expect(facts?.branch).toBeNull()
    expect((await decideIn(root, 'git push origin dev')).kind).toBe('card')
    expect(await decideIn(root, 'git push')).toMatchObject({ kind: 'note', why: 'push-unconfirmed' })
  })

  // The timeout path (a killed git gives no numeric exit code) is not driven here: a 1 ms timeout races git's own speed.
  it('no facts outside a repository, with no git, or in a missing folder', async () => {
    const plain = tmp('orgai-pushfacts-norepo-')
    // GIT_CEILING_DIRECTORIES keeps git from finding a repository above the temp folder.
    vi.stubEnv('GIT_CEILING_DIRECTORIES', tmpdir())
    expect(await gatherPushFacts(plain)).toBeNull()
    expect(await decideIn(plain, 'git push origin dev')).toMatchObject({ kind: 'note', why: 'push-unconfirmed' })
    const root = plainRepo()
    expect(await gatherPushFacts(root, { gitBin: join(root, 'no-such-git') })).toBeNull()
    expect(await gatherPushFacts(join(root, 'missing-folder'))).toBeNull()
  })

  it('B2: entries of the widened sections count toward the entry cap; past it there are no facts', async () => {
    const root = plainRepo()
    const lines = Array.from({ length: PUSH_FACTS_MAX_ENTRIES + 5 }, (_, i) => `\th${i} = x`).join('\n')
    writeFileSync(join(root, '.git', 'config'), `${readFileSync(join(root, '.git', 'config'), 'utf8')}\n[http]\n${lines}\n`)
    expect(await gatherPushFacts(root)).toBeNull()
    expect(await decideIn(root, 'git push origin dev')).toMatchObject({ kind: 'note', why: 'push-unconfirmed' })
  })

  it('parseConfigNull reads key / value records and refuses odd or oversized output', () => {
    expect(parseConfigNull('remote.origin.url\nhttps://x\0remote.origin.mirror\0')).toEqual([
      ['remote.origin.url', 'https://x'],
      ['remote.origin.mirror', '']
    ])
    expect(parseConfigNull('')).toEqual([])
    expect(parseConfigNull('bad key\nx\0')).toBeNull()
    expect(parseConfigNull(Array.from({ length: PUSH_FACTS_MAX_ENTRIES + 1 }, (_, i) => `remote.r${i}.url\nx`).join('\0'))).toBeNull()
  })
})
