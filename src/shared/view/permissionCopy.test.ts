import { describe, expect, it } from 'vitest'
import type { PermissionSuggestion } from '@shared/types'
import {
  PERMISSION_MODE_TRADEOFF,
  SINGLE_SLASH_REASON,
  allowedFolderDraftProblem,
  checkRuleDraft,
  collapseRules,
  noRuleLine,
  droppedFolderNotice,
  droppedFolders,
  folderOfferCopy,
  folderOfferOf,
  isAbsolutePath,
  isInsidePath,
  mcpServerOf,
  normalizePath,
  parentPath,
  permissionLocation,
  REFERENCE_EFFECT,
  permissionOffer,
  autoDenialReason,
  AUTO_DENIED_MAX,
  referenceEffect,
  referenceLocation,
  ruleChip,
  ruleInfo,
  ruleSubject,
  projectScopeSentence,
  rulesApplyInMode,
  scopeCopy
} from './permissionCopy'

const WIN = { projectPath: 'C:\\Users\\me\\notes-app' }
const POSIX = { projectPath: '/home/me/notes-app' }

describe('paths', () => {
  it('normalizes separators, dots and trailing slashes', () => {
    expect(normalizePath('C:\\a\\.\\b\\..\\c\\')).toBe('C:/a/c')
    expect(normalizePath('/a//b/../../..')).toBe('/')
    expect(normalizePath('C:\\')).toBe('C:/')
    expect(normalizePath('a/../../b')).toBe('../b')
    expect(normalizePath('\\\\srv\\share\\x')).toBe('//srv/share/x')
  })
  it('tells absolute paths', () => {
    expect(isAbsolutePath('C:\\x')).toBe(true)
    expect(isAbsolutePath('/x')).toBe(true)
    expect(isAbsolutePath('\\\\srv\\s')).toBe(true)
    expect(isAbsolutePath('x/y')).toBe(false)
    expect(isAbsolutePath('C:')).toBe(false)
  })
  it('compares Windows paths case-insensitively and by whole segments', () => {
    expect(isInsidePath('c:/users/ME/notes-app/src', 'C:\\Users\\me\\notes-app')).toBe(true)
    expect(isInsidePath('C:\\Users\\me\\notes-app2', 'C:\\Users\\me\\notes-app')).toBe(false)
    expect(isInsidePath('/home/Me/x', '/home/me')).toBe(false)
    expect(parentPath('C:\\a\\b.txt')).toBe('C:/a')
    expect(parentPath('C:\\b.txt')).toBe('C:/')
  })
})

describe('referenceLocation', () => {
  it('names the folder and says read only', () => {
    const loc = referenceLocation('C:\\Clients\\acme\\inputs')
    expect(loc).toMatchObject({ kind: 'reference', attention: false, full: 'C:\\Clients\\acme\\inputs' })
    expect(loc.label).toBe('Touches a reference folder (read only): C:\\Clients\\acme\\inputs')
  })
  it('makes hidden characters visible and keeps one line', () => {
    const loc = referenceLocation('/mnt/a\u202eb\nc')
    expect(loc.label).not.toMatch(/[\u202e\n]/)
    expect(loc.full).not.toMatch(/\u202e/)
  })
  it('has an effect sentence that promises nothing is saved', () => {
    expect(REFERENCE_EFFECT).toMatch(/only read/)
    expect(REFERENCE_EFFECT).toMatch(/nothing is saved/)
  })
  it('words the effect by tool', () => {
    expect(referenceEffect('Bash')).toBe(REFERENCE_EFFECT)
    expect(referenceEffect('PowerShell')).toBe(REFERENCE_EFFECT)
    expect(referenceEffect('Read')).toBe('This call reads a folder agents may only read. Allow once allows this one call; nothing is saved.')
    expect(referenceEffect('Grep')).not.toMatch(/command/)
  })
  it('hides scope buttons, chips and the settings link even when suggestions arrive', () => {
    const suggestions = [{ type: 'addRules', behavior: 'allow', rules: [{ toolName: 'Read' }] }]
    expect(permissionOffer({ referenceFolder: '/mnt/ref', suggestions })).toMatchObject({ referenceFolder: '/mnt/ref', canScope: false, showRuleChips: false, showSettingsLink: false })
    expect(permissionOffer({ suggestions })).toMatchObject({ referenceFolder: undefined, canScope: true, showRuleChips: true, showSettingsLink: true })
    expect(permissionOffer({ referenceFolder: '  ', suggestions }).canScope).toBe(true)
  })
  it('offers Allow once and Deny only for an auto mode denial, with or without maxScope or suggestions', () => {
    const suggestions = [{ type: 'addRules', behavior: 'allow', rules: [{ toolName: 'Read' }] }]
    const autoModeDenial = { reason: 'Auto mode blocked this: "no force push"' }
    expect(permissionOffer({ autoModeDenial, suggestions })).toMatchObject({ autoDenied: autoModeDenial.reason, canScope: false, showRuleChips: false, showSettingsLink: false })
    expect(permissionOffer({ autoModeDenial, suggestions, maxScope: 'once' } as never)).toMatchObject({ canScope: false, showRuleChips: false, showSettingsLink: false })
    expect(permissionOffer({ autoModeDenial })).toMatchObject({ canScope: false, showSettingsLink: false })
    expect(permissionOffer({ autoModeDenial: { reason: '  ' }, suggestions })).toMatchObject({ autoDenied: undefined, canScope: true, showSettingsLink: true })
  })
})

describe('autoDenialReason', () => {
  it('returns plain one-paragraph text, capped', () => {
    expect(autoDenialReason(undefined)).toBeUndefined()
    expect(autoDenialReason({ reason: 5 })).toBeUndefined()
    expect(autoDenialReason({ reason: 'a\n\n  b\tc ' })).toBe('a b c')
    const long = autoDenialReason({ reason: 'x'.repeat(900) }) as string
    expect(long).toHaveLength(AUTO_DENIED_MAX)
    expect(long.endsWith('…')).toBe(true)
  })
  it('keeps markup and links as inert text', () => {
    expect(autoDenialReason({ reason: '<b>hi</b> [x](http://e.com)' })).toBe('<b>hi</b> [x](http://e.com)')
  })
})

describe('permissionLocation', () => {
  it('places an edit in the project with its relative path', () => {
    expect(permissionLocation('Edit', { file_path: 'src/example.ts' }, WIN)).toMatchObject({ kind: 'project', label: 'In the project', detail: 'src/example.ts', attention: false })
    expect(permissionLocation('Write', { file_path: '/home/me/notes-app/a.md' }, POSIX)).toMatchObject({ kind: 'project', detail: 'a.md' })
  })
  it('names a worktree', () => {
    const loc = permissionLocation('Bash', { command: 'cd C:\\Users\\me\\notes-app\\.claude\\worktrees\\agent-a1b2 && npm test' }, WIN)
    expect(loc).toMatchObject({ kind: 'worktree', label: 'Starts in worktree agent-a1b2 (inside the project)', attention: false })
    // A report working in its worktree, relative file path.
    const agentCwd = 'C:\\Users\\me\\notes-app\\.claude\\worktrees\\agent-x'
    expect(permissionLocation('Edit', { file_path: 'src/a.ts' }, { ...WIN, agentCwd })).toMatchObject({ kind: 'worktree', label: 'In worktree agent-x (inside the project)', detail: 'src/a.ts' })
    expect(permissionLocation('Bash', { command: 'npm test' }, { ...WIN, agentCwd })).toMatchObject({ kind: 'worktree', label: 'Starts in worktree agent-x (inside the project)' })
  })
  it('flags a folder outside the project', () => {
    const loc = permissionLocation('Edit', { file_path: 'C:\\Users\\me\\shared-lib\\index.js' }, WIN)
    expect(loc).toMatchObject({ kind: 'outside', attention: true, detail: 'index.js' })
    expect(loc?.label).toBe('Outside the project: C:\\Users\\me\\shared-lib')
    expect(permissionLocation('Edit', { file_path: '../shared-lib/index.js' }, POSIX)?.label).toBe('Outside the project: /home/me/shared-lib')
    expect(permissionLocation('Bash', { command: 'cd .. && ls' }, POSIX)).toMatchObject({ kind: 'outside', label: 'Starts outside the project: /home/me' })
  })
  it('fails closed on commands it cannot follow (review H1)', () => {
    const unknown = (cmd: string, ctx = POSIX): void => {
      const loc = permissionLocation('Bash', { command: cmd }, ctx)
      expect(loc?.kind, cmd).toBe('unknown')
      expect(loc?.attention, cmd).toBe(true)
    }
    unknown('cd -- ~/.ssh && cat id_rsa')
    unknown('cd -P /etc && cat passwd')
    unknown("cd ''/etc && cat passwd")
    unknown('cd "/etc" x && ls')
    unknown('cd $HOME && ls')
    unknown('cd *.d && ls')
    unknown('cd && ls')
    unknown('cd - && ls')
    unknown('(cd / && rm -rf x)')
    unknown('bash -c "cd / && rm -rf x"')
    unknown('sh -lc "cd /; ls"')
    unknown('bash --norc -c "cd / && rm x"')
    unknown('cd "%TEMP%" && dir', WIN)
    unknown('eval "cd /" && ls')
    unknown('npm test\ncd / && rm -rf x')
    unknown('cd a\\b && ls')
    unknown('pushd /x && popd && ls')
    unknown('cd D: && dir', WIN)
    unknown('cd C:..\\..\\Windows && dir', WIN)
    unknown('cd \\Windows && dir', WIN)
    unknown('cd\\ ; dir', WIN)
    unknown('Set-Location -Path $env:TEMP; ls', WIN)
  })
  it('understands the cd forms it can follow exactly', () => {
    expect(permissionLocation('PowerShell', { command: 'cd..; ls' }, WIN)).toMatchObject({ kind: 'outside', label: 'Starts outside the project: C:\\Users\\me' })
    expect(permissionLocation('Bash', { command: 'cd/d C:\\Users\\me\\notes-app\\src && dir' }, WIN)).toMatchObject({ kind: 'project', detail: 'src' })
    expect(permissionLocation('PowerShell', { command: 'Set-Location -Path C:\\Windows; ls' }, WIN)).toMatchObject({ kind: 'outside' })
    expect(permissionLocation('Bash', { command: 'cd "/home/me/notes-app/my dir" && ls' }, POSIX)).toMatchObject({ kind: 'project', detail: 'my dir' })
  })
  it('treats drive-relative and odd file paths as unclear', () => {
    expect(permissionLocation('Edit', { file_path: 'C:..\\..\\Windows\\x' }, WIN)?.kind).toBe('unknown')
    expect(permissionLocation('Edit', { file_path: '\\Windows\\x' }, WIN)?.kind).toBe('unknown')
    expect(permissionLocation('Edit', { file_path: '/home/me/notes-app\\x' }, POSIX)?.kind).toBe('unknown')
    expect(permissionLocation('Bash', { command: 'ls', cwd: 'D:x' }, WIN)?.kind).toBe('unknown')
  })
  it('replaces invisible characters in the tooltip path', () => {
    expect(permissionLocation('Edit', { file_path: '/home/me/notes-app/a\u202Eb.js' }, POSIX)?.full).not.toMatch(/\u202E/)
  })
  it('names an allowed folder', () => {
    const loc = permissionLocation('Edit', { file_path: '/home/me/shared-lib/x/y.js' }, { ...POSIX, allowedDirectories: ['/home/me/shared-lib'] })
    expect(loc).toMatchObject({ kind: 'allowed', label: 'In an allowed folder: /home/me/shared-lib', detail: 'x/y.js', attention: false })
  })
  it('names a reference folder as read only, ahead of allowed ones', () => {
    const posix = permissionLocation('Read', { file_path: '/home/me/refs/a/b.md' }, { ...POSIX, referenceDirectories: ['/home/me/refs'], allowedDirectories: ['/home/me/shared-lib'] })
    expect(posix).toMatchObject({ kind: 'reference', label: 'In a reference folder (read only): /home/me/refs', detail: 'a/b.md', attention: false })
    const win = permissionLocation('Read', { file_path: 'D:\\Refs\\notes\\x.txt' }, { ...WIN, referenceDirectories: ['d:\\refs'] })
    expect(win).toMatchObject({ kind: 'reference', label: 'In a reference folder (read only): d:\\refs', detail: 'notes/x.txt' })
    expect(permissionLocation('Bash', { command: 'cd /home/me/refs/a && ls' }, { ...POSIX, referenceDirectories: ['/home/me/refs'] })).toMatchObject({
      kind: 'reference',
      label: 'Starts in a reference folder (read only): /home/me/refs'
    })
    // A nested allowed folder inside the reference folder still reads as the reference folder; others are unchanged.
    expect(permissionLocation('Edit', { file_path: '/home/me/shared-lib/x.js' }, { ...POSIX, referenceDirectories: ['/home/me/refs'], allowedDirectories: ['/home/me/shared-lib'] })?.kind).toBe('allowed')
    expect(permissionLocation('Read', { file_path: '/home/me/refs-other/x' }, { ...POSIX, referenceDirectories: ['/home/me/refs'] })?.kind).toBe('outside')
  })
  it('follows relative cd steps and cwd, and stops at an unknown target', () => {
    expect(permissionLocation('Bash', { command: 'cd packages/api && npm test' }, POSIX)).toMatchObject({ kind: 'project', label: 'Starts in the project', detail: 'packages/api' })
    expect(permissionLocation('Bash', { command: 'npm test', cwd: '/tmp' }, POSIX)).toMatchObject({ kind: 'outside' })
    expect(permissionLocation('Bash', { command: 'cd "$HOME" && rm x' }, POSIX)).toMatchObject({ kind: 'unknown', attention: true })
    expect(permissionLocation('Bash', { command: 'cd ~ && ls' }, POSIX)?.kind).toBe('unknown')
    expect(permissionLocation('Bash', { command: 'cd /d D:\\work && dir' }, WIN)).toMatchObject({ kind: 'outside', label: 'Starts outside the project: D:\\work' })
    expect(permissionLocation('Bash', { command: "cd '/home/me/notes-app/src' && ls" }, POSIX)).toMatchObject({ kind: 'project', detail: 'src' })
    // A trailing cd does not move the real step.
    expect(permissionLocation('Bash', { command: 'npm test && cd /tmp' }, POSIX)?.kind).toBe('project')
  })
  it('gives no line for tools without a place, or a bad project path', () => {
    expect(permissionLocation('WebSearch', { query: 'x' }, POSIX)).toBeNull()
    expect(permissionLocation('Edit', {}, POSIX)).toBeNull()
    expect(permissionLocation('Edit', { file_path: 'a' }, { projectPath: 'relative' })).toBeNull()
    expect(permissionLocation('Edit', null, POSIX)).toBeNull()
  })
  it('strips control and bidi characters from labels', () => {
    const loc = permissionLocation('Edit', { file_path: '/evil\u202Edir/x.js' }, POSIX)
    expect(loc?.label).not.toMatch(/\u202E/)
  })
})

const rules = (...r: string[]): PermissionSuggestion => ({
  type: 'addRules',
  behavior: 'allow',
  destination: 'session',
  rules: r.map((x) => {
    const m = /^([\w-]+)\((.*)\)$/.exec(x)
    return m ? { toolName: m[1], ruleContent: m[2] } : { toolName: x }
  })
})

describe('scopeCopy', () => {
  it('has only the once line without suggestions', () => {
    expect(scopeCopy(undefined)).toEqual({ once: 'Allow once: this call only.' })
    expect(scopeCopy([])).toEqual({ once: 'Allow once: this call only.' })
  })
  it('explains a prefix rule', () => {
    const c = scopeCopy([rules('Bash(npm test:*)')], 'auto')
    expect(c.session).toBe('Allow for session: stops asking for "npm test" commands until you end this session.')
    expect(c.project).toBe('Always allow for project: stops asking for "npm test" commands in this project.')
  })
  it('joins rules, folders and a mode', () => {
    const c = scopeCopy(
      [rules('Bash(git status)', 'WebSearch'), { type: 'addDirectories', directories: ['/home/me/shared-lib'], destination: 'session' }, { type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
      'default'
    )
    expect(c.session).toBe('Allow for session: auto-accepts file edits, allows edits and reads in /home/me/shared-lib and stops asking for the command "git status" and every WebSearch call until you end this session.')
    expect(c.project).toBe(
      "Always allow for project: switches this project to Edit freely, ask for commands, adds /home/me/shared-lib to this project's allowed folders and stops asking for the command \"git status\" and every WebSearch call in this project."
    )
  })
  it('names a server-level MCP rule as every tool of the server', () => {
    expect(scopeCopy([rules('mcp__github')], 'auto').project).toBe('Always allow for project: stops asking for every github tool in this project.')
  })
  it('switches the mode only from Ask before risky actions', () => {
    const mode: PermissionSuggestion = { type: 'setMode', mode: 'acceptEdits', destination: 'session' }
    // No project sentence at all (the card drops the button) rather than "saves nothing ... works like Allow for session".
    const auto = scopeCopy([mode], 'auto')
    expect(auto.project).toBeUndefined()
    expect(auto.session).toBe('Allow for session: auto-accepts file edits until you end this session.')
    expect(JSON.stringify(auto)).not.toContain('saves nothing')
    expect(scopeCopy([mode], 'default').project).toBe('Always allow for project: switches this project to Edit freely, ask for commands.')
    // An unknown mode (real project missing from the store) keeps the button with wording that promises no save; virtual projects pass no flag.
    expect(scopeCopy([mode], undefined, true).project).toBe("Always allow for project: may switch this project's permission mode.")
    expect(scopeCopy([mode], undefined).project).toBeUndefined()
    expect(scopeCopy([mode], 'auto', true).project).toBeUndefined()
  })
  it('ignores deny rules and malformed entries', () => {
    const deny: PermissionSuggestion = { type: 'addRules', behavior: 'deny', destination: 'session', rules: [{ toolName: 'Bash' }] }
    expect(scopeCopy([deny, null as unknown as PermissionSuggestion])).toEqual({ once: 'Allow once: this call only.' })
  })
})

describe('rule words', () => {
  it('says what a rule covers', () => {
    expect(ruleSubject('Bash(npm test *)')).toBe('"npm test" commands')
    expect(ruleSubject('mcp__github')).toBe('every github tool')
    expect(ruleSubject('mcp__github__*')).toBe('every github tool')
    expect(ruleSubject('Bash')).toBe('every shell command')
    expect(ruleSubject('Read(src/**)')).toBe('Read calls matching src/**')
  })
  it('marks whole-tool and broad chips', () => {
    expect(ruleChip('Edit')).toEqual({ text: 'Edit', wholeTool: true, broad: true })
    expect(ruleChip('Bash(npm test:*)')).toMatchObject({ wholeTool: false, broad: false })
    expect(ruleChip('mcp__github')).toMatchObject({ wholeTool: false, broad: true })
    expect(ruleChip('All tools of github')).toMatchObject({ wholeTool: false, broad: true })
    expect(ruleChip('Edits and reads in /x')).toMatchObject({ wholeTool: false, broad: false })
  })
  it('explains a card without rules, for shell commands only', () => {
    expect(noRuleLine('Bash', false)).toBe('No rule can cover this command (pipes, redirects and $(…) always ask).')
    expect(noRuleLine('Bash', true)).toBeNull()
    expect(noRuleLine('Edit', false)).toBeNull()
  })
  it('collapses duplicate saved rules with a count', () => {
    expect(collapseRules(['Bash(cd:*)', 'WebSearch', 'Bash(cd:*)', 'Bash(cd:*)'])).toEqual([
      { rule: 'Bash(cd:*)', count: 3 },
      { rule: 'WebSearch', count: 1 }
    ])
  })
  it('names the kind of a saved rule', () => {
    expect(ruleInfo('Bash(npm test:*)')).toMatchObject({ kind: 'prefix', label: 'command prefix', live: true })
    expect(ruleInfo('Bash(npm test *)')).toMatchObject({ kind: 'prefix', live: true })
    expect(ruleInfo('Bash(git status)')).toMatchObject({ kind: 'exact', label: 'exact command', live: true })
    expect(ruleInfo('WebSearch')).toMatchObject({ kind: 'wholeTool', label: 'whole tool', live: true })
    expect(ruleInfo('mcp__linear__*')).toMatchObject({ kind: 'server', label: 'all tools of linear', live: true })
    expect(ruleInfo('Edit(/x/**)')).toMatchObject({ kind: 'pattern', live: false })
    expect(ruleInfo('Bash(cd * && ls)')).toMatchObject({ kind: 'pattern', live: false })
  })
  it('never treats the harness server as a server rule', () => {
    expect(mcpServerOf('mcp__orgai')).toBeNull()
    expect(mcpServerOf('mcp__a__b')).toBeNull()
    expect(mcpServerOf('mcp__a_')).toBeNull()
  })
})

describe('checkRuleDraft', () => {
  it('accepts the supported forms', () => {
    for (const r of ['Bash(npm test:*)', 'Bash(npm test *)', 'Bash(git status)', 'WebSearch', 'mcp__github', 'mcp__github__*', ' Read(src/**) ']) {
      expect(checkRuleDraft(r).ok).toBe(true)
    }
  })
  it('refuses whole-tool shell and edit rules with a reason', () => {
    for (const r of ['Bash', 'PowerShell', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit']) {
      const c = checkRuleDraft(r)
      expect(c.ok).toBe(false)
      if (!c.ok) expect(c.reason).toMatch(/whole-tool/)
    }
    const all = checkRuleDraft('Bash(*)')
    expect(all.ok).toBe(false)
  })
  it('refuses malformed drafts', () => {
    expect(checkRuleDraft('').ok).toBe(false)
    expect(checkRuleDraft('a\nb').ok).toBe(false)
    expect(checkRuleDraft('mcp__*').ok).toBe(false)
    expect(checkRuleDraft('mcp__orgai__*').ok).toBe(false)
    expect(checkRuleDraft('mcp__orgai').ok).toBe(false)
    expect(checkRuleDraft('Bash(').ok).toBe(false)
    expect(checkRuleDraft('1abc').ok).toBe(false)
    expect(checkRuleDraft(`Bash(${'x'.repeat(600)})`).ok).toBe(false)
    for (const r of ['Bash(*:*)', 'Bash(* *)', 'Bash( )', 'Bash(:*)']) expect(checkRuleDraft(r).ok, r).toBe(false)
  })
  it('refuses a single leading slash on file rules', () => {
    const c = checkRuleDraft('Edit(/Users/me/docs/**)')
    expect(c.ok).toBe(false)
    if (!c.ok) expect(c.reason).toBe(SINGLE_SLASH_REASON)
    expect(checkRuleDraft('Read(/etc/hosts)').ok).toBe(false)
    expect(checkRuleDraft('Edit(//Users/me/docs/**)').ok).toBe(true)
    expect(checkRuleDraft('Edit(src/**)').ok).toBe(true)
  })
  it('warns on destructive prefixes and server-wide rules', () => {
    const rm = checkRuleDraft('Bash(rm -rf:*)')
    expect(rm.ok && rm.warning).toMatch(/Careful/)
    const push = checkRuleDraft('Bash(git push:*)')
    expect(push.ok && push.warning).toMatch(/Careful/)
    const srv = checkRuleDraft('mcp__github')
    expect(srv.ok && srv.warning).toMatch(/every tool of github/)
    const ok = checkRuleDraft('Bash(npm test:*)')
    expect(ok.ok && ok.warning).toBeFalsy()
  })
})

describe('modes', () => {
  it('has a trade-off for every mode and knows where rules apply', () => {
    expect(PERMISSION_MODE_TRADEOFF.auto).toMatch(/Fewest prompts/)
    expect(PERMISSION_MODE_TRADEOFF.default).toMatch(/Most prompts/)
    expect(rulesApplyInMode('acceptEdits')).toBe(true)
    expect(rulesApplyInMode('plan')).toBe(false)
    expect(rulesApplyInMode('bypassPermissions')).toBe(false)
  })
})

describe('allowed folders', () => {
  it('checks a draft', () => {
    expect(allowedFolderDraftProblem('  ', [])).toMatch(/Enter/)
    expect(allowedFolderDraftProblem('C:\\A\\b\\', ['c:/a/b'])).toMatch(/already/)
    expect(allowedFolderDraftProblem('/x', Array.from({ length: 20 }, (_, i) => `/d${i}`))).toMatch(/at most 20/)
    expect(allowedFolderDraftProblem('/x'.repeat(600), [])).toMatch(/too long/)
    expect(allowedFolderDraftProblem('/x', ['/y'])).toBeNull()
  })
  it('finds folders main dropped', () => {
    expect(droppedFolders(['/a', 'rel', 'C:\\X\\'], ['/a', 'C:\\X'])).toEqual(['rel'])
    expect(droppedFolders(['/a', '/a'], ['/a'])).toEqual([])
    expect(droppedFolders(['rel'], undefined)).toEqual(['rel'])
    expect(droppedFolderNotice('rel')).toBe("rel was not saved: must be an absolute folder, not a drive root, not OrgAI's data folder, not the working folder or a folder inside or containing it, and not the same folder as one already listed.")
  })
})

describe('projectScopeSentence', () => {
  const mode: PermissionSuggestion = { type: 'setMode', mode: 'acceptEdits', destination: 'session' }
  it('is the scopeCopy project sentence when the mode is known', () => {
    expect(projectScopeSentence([rules('Bash(npm test:*)')], 'auto')).toBe(scopeCopy([rules('Bash(npm test:*)')], 'auto').project)
    expect(projectScopeSentence([mode], 'default')).toBe('Always allow for project: switches this project to Edit freely, ask for commands.')
    expect(projectScopeSentence([mode], 'acceptEdits')).toBeUndefined()
  })
  it('words the mode switch as a maybe when the mode is unknown', () => {
    expect(projectScopeSentence([mode])).toBe('Always allow for project: may switch this project to Edit freely, ask for commands.')
    expect(projectScopeSentence([mode, rules('Bash(npm test:*)')])).toContain('may switch this project to Edit freely')
  })
  it('keeps a rule sentence exact when the mode is unknown and is absent without anything to save', () => {
    expect(projectScopeSentence([rules('Bash(npm test:*)')])).toBe('Always allow for project: stops asking for "npm test" commands in this project.')
    expect(projectScopeSentence(undefined)).toBeUndefined()
    expect(projectScopeSentence([{ type: 'setMode', mode: 'plan', destination: 'session' }])).toBeUndefined()
  })
})

describe('folder offer', () => {
  const dirs = (d: string): PermissionSuggestion[] => [{ type: 'addDirectories', directories: [d], destination: 'projectSettings' } as PermissionSuggestion]
  const req = (extra: Record<string, unknown> = {}) => ({
    folderOffer: { folder: '/data/shared', access: 'read' as const, asked: 3 },
    suggestions: dirs('/data/shared'),
    ...extra
  })

  it('accepts a well-formed offer with its suggestion', () => {
    expect(folderOfferOf(req())).toEqual({ folder: '/data/shared', shortFolder: '/data/shared', access: 'read', asked: 3, extras: false })
  })

  it('matches the suggestion by path, not spelling', () => {
    expect(folderOfferOf(req({ folderOffer: { folder: 'C:\\Data\\Shared', access: 'edit', asked: 5 }, suggestions: dirs('c:/data/shared/') }))?.access).toBe('edit')
  })

  it('is absent without an offer and ignored under every guard', () => {
    expect(folderOfferOf({})).toBeUndefined()
    expect(folderOfferOf(req({ referenceFolder: '/ref' }))).toBeUndefined()
    expect(folderOfferOf(req({ autoModeDenial: { reason: 'x' } }))).toBeUndefined()
    expect(folderOfferOf(req({ maxScope: 'session' }))).toBeUndefined()
    expect(folderOfferOf(req({ maxScope: 'once' }))).toBeUndefined()
  })

  it('fails closed when the answer would save any other folder, and shows the saved text', () => {
    expect(folderOfferOf(req({ suggestions: [...dirs('/data/shared'), ...dirs('/data/other')] }))).toBeUndefined()
    expect(folderOfferOf(req({ suggestions: [{ type: 'addDirectories', directories: ['/data/shared', '/data/other'], destination: 'projectSettings' } as PermissionSuggestion] }))).toBeUndefined()
    expect(folderOfferOf(req({ folderOffer: { folder: '/data/x/../shared', access: 'read', asked: 3 }, suggestions: dirs('/data/shared') }))?.folder).toBe('/data/shared')
    expect(folderOfferOf(req({ suggestions: [...dirs('/data/shared'), ...dirs('/data/shared')] }))?.folder).toBe('/data/shared')
  })

  it('flags other suggestions saved by the same answer', () => {
    expect(folderOfferOf(req())?.extras).toBe(false)
    expect(folderOfferOf(req({ suggestions: [...dirs('/data/shared'), { type: 'setMode', mode: 'acceptEdits', destination: 'session' }] }))?.extras).toBe(true)
  })

  it('shows non-space whitespace as escapes', () => {
    const f = '/data/a b'
    expect(folderOfferOf(req({ folderOffer: { folder: f, access: 'read', asked: 3 }, suggestions: dirs(f) }))?.folder).toBe('/data/a\\u00a0b')
  })

  it('fails closed on malformed values or a missing suggestion', () => {
    expect(folderOfferOf(req({ folderOffer: { folder: '', access: 'read', asked: 3 } }))).toBeUndefined()
    expect(folderOfferOf(req({ folderOffer: { folder: 'relative/dir', access: 'read', asked: 3 } }))).toBeUndefined()
    expect(folderOfferOf(req({ folderOffer: { folder: '/data/shared', access: 'write', asked: 3 } }))).toBeUndefined()
    expect(folderOfferOf(req({ folderOffer: { folder: '/data/shared', access: 'read', asked: NaN } }))).toBeUndefined()
    expect(folderOfferOf(req({ suggestions: dirs('/elsewhere') }))).toBeUndefined()
    expect(folderOfferOf(req({ suggestions: undefined }))).toBeUndefined()
  })

  it('makes hidden and bidi characters visible and keeps one line', () => {
    const f = '/data/a\u202eb\nc\u0007'
    const v = folderOfferOf(req({ folderOffer: { folder: f, access: 'read', asked: 3 }, suggestions: dirs(f) }))
    expect(v?.folder).toBe('/data/a\\u202eb\\u000ac\\u0007')
    expect(v?.folder).not.toMatch(/[\u202e\n\u0007]/)
  })

  it('cuts a long path from the middle and keeps the full one', () => {
    const f = `/${'deep/'.repeat(30)}end`
    const v = folderOfferOf(req({ folderOffer: { folder: f, access: 'read', asked: 3 }, suggestions: dirs(f) }))
    expect(v?.folder).toBe(f)
    expect(v?.shortFolder.length).toBeLessThan(f.length)
    expect(v?.shortFolder).toContain('…')
    expect(v?.shortFolder.endsWith('end')).toBe(true)
  })

  it('says read and change whatever the access, and engagement for an engagement', () => {
    const offer = { access: 'read' as const, asked: 3, shortFolder: '/data/shared' }
    const code = folderOfferCopy(offer)
    expect(code.headline).toBe('This run has asked 3 times to read files in')
    expect(code.effect).toBe("Allowing the folder lets every agent in this project read and change files there, under the project's permission mode.")
    expect(code.allowProject).toBe('Allow this folder for the project')
    expect(code.allowRun).toBe('Allow for this run')
    expect(folderOfferCopy({ ...offer, access: 'edit' }).headline).toBe('This run has asked 3 times to change files in')
    const eng = folderOfferCopy(offer, { engagement: true })
    expect(eng.effect).toContain('this engagement')
    expect(eng.allowProject).toBe('Allow this folder for the engagement')
    expect(eng.confirm).toContain('/data/shared')
    for (const s of Object.values(code)) expect(s).not.toContain('\u2014')
  })
})
