import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  REFERENCE_EDIT_TOOLS,
  commandControlScan,
  commandReferenceTouch,
  commandTouchesReference,
  editTargetOf,
  expandShellGlobAlternatives,
  globMayStartWith,
  localDrivePathOf,
  matchGlobTokens,
  type GlobToken,
  pathAtOrUnder,
  referenceCommandMessage,
  referenceEditDenial,
  referenceFolderMessage,
  referenceFolderOf,
  referenceRefusalEntry,
  referenceTouchOf,
  searchReaches
} from './referenceDirectories'

let root: string
let ref: string
let work: string

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-ref-')))
  ref = join(root, 'client-material')
  work = join(root, 'work')
  mkdirSync(join(ref, 'sub'), { recursive: true })
  mkdirSync(work, { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('referenceFolderOf', () => {
  it('finds the folder for a path inside it, existing or not', () => {
    expect(referenceFolderOf(join(ref, 'sub', 'a.docx'), [ref])).toBe(ref)
    expect(referenceFolderOf(join(ref, 'new', 'deep', 'b.md'), [ref])).toBe(ref)
    expect(referenceFolderOf(ref, [ref])).toBe(ref)
  })
  it('ignores paths outside and sibling prefixes', () => {
    expect(referenceFolderOf(join(work, 'a.md'), [ref])).toBeNull()
    expect(referenceFolderOf(`${ref}-copy${'/'}a.md`, [ref])).toBeNull()
  })
  it('resolves a relative path against cwd', () => {
    expect(referenceFolderOf(join('..', 'client-material', 'x.txt'), [ref], work)).toBe(ref)
    expect(referenceFolderOf('x.txt', [ref], work)).toBeNull()
  })
  it('sees through a link into the folder', () => {
    const link = join(work, 'shortcut')
    try {
      symlinkSync(ref, link, process.platform === 'win32' ? 'junction' : 'dir')
    } catch {
      return // no link support here
    }
    expect(referenceFolderOf(join(link, 'sub', 'a.docx'), [ref])).toBe(ref)
  })
  it('returns null for junk targets and refs', () => {
    expect(referenceFolderOf(undefined, [ref])).toBeNull()
    expect(referenceFolderOf('', [ref])).toBeNull()
    expect(referenceFolderOf(join(ref, 'a'), ['', 'relative/dir'])).toBeNull()
  })
})

describe('referenceEditDenial', () => {
  it('denies the four edit tools under a reference folder with the shared message', () => {
    for (const tool of REFERENCE_EDIT_TOOLS) {
      const key = tool === 'NotebookEdit' ? 'notebook_path' : 'file_path'
      expect(referenceEditDenial(tool, { [key]: join(ref, 'a.md') }, [ref])).toBe(referenceFolderMessage(ref))
    }
    expect(referenceFolderMessage('/x')).toBe('/x is a reference folder: agents may read it, not change it')
  })
  it('allows edits elsewhere, other tools and runs without reference folders', () => {
    expect(referenceEditDenial('Write', { file_path: join(work, 'a.md') }, [ref])).toBeNull()
    expect(referenceEditDenial('Read', { file_path: join(ref, 'a.md') }, [ref])).toBeNull()
    expect(referenceEditDenial('Bash', { command: `echo x > ${join(ref, 'a.md')}` }, [ref])).toBeNull()
    expect(referenceEditDenial('Write', { file_path: join(ref, 'a.md') }, [])).toBeNull()
    expect(referenceEditDenial('Write', {}, undefined)).toBeNull()
  })
  it('fails closed on a missing or non-string path when reference folders exist', () => {
    expect(referenceEditDenial('Edit', {}, [ref])).toContain('reference folder')
    expect(referenceEditDenial('Write', { file_path: 42 }, [ref])).toContain('names no file path')
    expect(referenceEditDenial('Write', { file_path: `${join(work, 'a.md')}\0x` }, [ref])).toContain('NUL')
    expect(referenceEditDenial('MultiEdit', null, [ref])).toContain('reference folder')
  })
  it('reads notebook_path for NotebookEdit', () => {
    expect(editTargetOf('NotebookEdit', { notebook_path: 'a', file_path: 'b' })).toBe('a')
    expect(editTargetOf('Edit', { notebook_path: 'a', file_path: 'b' })).toBe('b')
  })
})

describe('commandTouchesReference (shell guard)', () => {
  const WREF = 'C:\\Clients\\Acme'
  const WCWD = 'C:\\Clients\\Proj'
  const PREF = '/srv/acme'
  const PCWD = '/srv/proj'
  const w = (command: string, shell?: 'bash' | 'powershell', cwd: string | undefined = WCWD) =>
    commandTouchesReference(command, cwd, [WREF], { platform: 'win32', shell, home: 'C:\\Users\\me' })
  const x = (command: string, cwd: string | undefined = PCWD) => commandTouchesReference(command, cwd, [PREF], { platform: 'linux', home: '/srv' })

  it('catches commands that name a path inside the folder (Windows)', () => {
    expect(w('del "C:\\Clients\\Acme\\brief.md"')).toBe(WREF)
    expect(w("Remove-Item -Path 'C:\\Clients\\Acme\\a.txt'", 'powershell')).toBe(WREF)
    expect(w('echo x > C:\\Clients\\Acme\\out.txt')).toBe(WREF)
    expect(w('type C:\\Clients\\Acme\\a.txt')).toBe(WREF)
    expect(w('node tool.js --out=C:\\Clients\\Acme\\r.csv')).toBe(WREF)
    expect(w('del C:/Clients/Acme/x')).toBe(WREF)
  })

  it('catches commands that name a path inside the folder (POSIX)', () => {
    expect(x('rm -rf /srv/acme/x')).toBe(PREF)
    expect(x('mv /srv/acme/a ./b')).toBe(PREF)
    expect(x('echo x>/srv/acme/o')).toBe(PREF)
    expect(x('cat /srv/acme/a')).toBe(PREF)
    expect(x('cd ../acme && rm x')).toBe(PREF)
    expect(x('cat ~/acme/x')).toBe(PREF)
  })

  it('compares whole path parts, folds case on win32 and not on linux', () => {
    expect(w('del C:\\Clients\\Acme2\\x')).toBeNull()
    expect(x('cat /srv/acme2/x')).toBeNull()
    expect(w('del c:\\clients\\ACME\\x')).toBe(WREF)
    expect(x('cat /srv/ACME/x')).toBeNull()
    expect(w('del C:\\Clients\\Acme.\\x')).toBe(WREF)
  })

  it('reads MSYS /c/ paths in bash but not in PowerShell', () => {
    expect(w('cat /c/Clients/Acme/x', 'bash')).toBe(WREF)
    expect(w('cat /c/Clients/Acme/x', 'powershell')).toBeNull()
  })

  it('resolves relative words against the tracked cwd and follows cd', () => {
    expect(w('type ..\\Acme\\x')).toBe(WREF)
    expect(w('cd .. && del Acme\\x')).toBe(WREF)
    // A cd to a sibling's parent is an ancestor of the folder: it asks (accepted).
    expect(w('cd .. && del Other\\x')).toBe(WREF)
    expect(commandTouchesReference('cd .. && del Other\\x', 'C:\\Work\\Proj', [WREF], { platform: 'win32' })).toBeNull()
    expect(commandTouchesReference('del Acme\\x', undefined, [WREF], { platform: 'win32' })).toBeNull()
    expect(w('cd $X && del Acme\\x')).toBe(WREF)
    expect(w('cd Acme', 'powershell', 'C:\\Clients')).toBe(WREF)
    expect(commandReferenceTouch('cd /srv/acme', PCWD, [PREF], { platform: 'linux' })).toEqual({ folder: PREF, how: 'names' })
  })

  it('catches an ancestor and a glob over the folder', () => {
    expect(w('rm -rf ..')).toBe(WREF)
    expect(w('del /s C:\\Clients')).toBe(WREF)
    expect(w('rm C:\\Clients\\Ac*')).toBe(WREF)
    expect(w('rm C:\\Clients\\Acme\\*.txt')).toBe(WREF)
    expect(x('rm -rf ..')).toBe(PREF)
    expect(x('rm /srv/a*')).toBe(PREF)
    expect(x('rm *.log')).toBeNull()
  })

  it('reports runs-in when the cwd is inside the folder, names otherwise', () => {
    expect(commandReferenceTouch('npm test', 'C:\\Clients\\Acme\\sub', [WREF], { platform: 'win32' })).toEqual({ folder: WREF, how: 'runs-in' })
    expect(commandReferenceTouch('del C:\\Clients\\Acme\\x', WCWD, [WREF], { platform: 'win32' })).toEqual({ folder: WREF, how: 'names' })
    expect(commandTouchesReference('npm test', '/srv/acme/sub', [PREF], { platform: 'linux' })).toBe(PREF)
    expect(referenceCommandMessage(PREF, 'names')).toBe(`${referenceFolderMessage(PREF)}; this command names it`)
    expect(referenceCommandMessage(PREF, 'runs-in')).toBe(`${referenceFolderMessage(PREF)}; this command runs inside it`)
  })

  it('sees inside a wrapped shell and ignores unrelated commands, empty refs and URLs', () => {
    expect(x("bash -lc 'rm /srv/acme/x'")).toBe(PREF)
    expect(x("./tools/sh -c 'rm /srv/acme/x'")).toBe(PREF)
    expect(x('npm test')).toBeNull()
    expect(w('npm test -- --reporter=dot')).toBeNull()
    expect(x('git clone https://srv/acme/x.git')).toBeNull()
    expect(commandTouchesReference('rm /srv/acme/x', PCWD, [], { platform: 'linux' })).toBeNull()
    expect(commandTouchesReference('rm /srv/acme/x', PCWD, ['relative'], { platform: 'linux' })).toBeNull()
  })

  it('fails closed past the word budget', () => {
    expect(x(`echo ${'a '.repeat(2100)}`)).toBe(PREF)
  })

  it('sees through a real link on this platform', () => {
    const link = join(work, 'shortcut')
    try {
      symlinkSync(ref, link, process.platform === 'win32' ? 'junction' : 'dir')
    } catch {
      return
    }
    expect(commandTouchesReference(`cat ${join(link, 'sub', 'a.md')}`, work, [ref])).toBe(ref)
    expect(commandTouchesReference('cat other.md', work, [ref])).toBeNull()
  })
})

describe('referenceTouchOf', () => {
  it('routes shell, edit, Read, Glob and Grep calls', () => {
    const f = join(ref, 'sub', 'a.md')
    expect(referenceTouchOf('Bash', { command: `cat ${f}` }, [ref], work)).toBe(ref)
    expect(referenceTouchOf('PowerShell', { command: `Get-Content '${f}'` }, [ref], work)).toBe(ref)
    expect(referenceTouchOf('Write', { file_path: f }, [ref], work)).toBe(ref)
    expect(referenceTouchOf('Read', { file_path: f }, [ref], work)).toBe(ref)
    expect(referenceTouchOf('Read', { file_path: join(work, 'a.md') }, [ref], work)).toBeNull()
    expect(referenceTouchOf('Glob', { pattern: '*.md', path: ref }, [ref], work)).toBe(ref)
    expect(referenceTouchOf('Glob', { pattern: '*.md' }, [ref], ref)).toBe(ref)
    expect(referenceTouchOf('Glob', { pattern: join(ref, '**', '*.md') }, [ref], work)).toBe(ref)
    expect(referenceTouchOf('Glob', { pattern: '*.md' }, [ref], work)).toBeNull()
    expect(referenceTouchOf('Grep', { pattern: 'x', path: ref }, [ref], work)).toBe(ref)
    expect(referenceTouchOf('Grep', { pattern: 'x' }, [ref], ref)).toBe(ref)
    expect(referenceTouchOf('Grep', { pattern: 'x' }, [ref], work)).toBeNull()
  })
  it('is null for other tools, empty refs and bad input', () => {
    expect(referenceTouchOf('WebFetch', { url: 'x' }, [ref], work)).toBeNull()
    expect(referenceTouchOf('Bash', { command: `cat ${join(ref, 'a')}` }, [], work)).toBeNull()
    expect(referenceTouchOf('Bash', {}, [ref], work)).toBeNull()
    expect(referenceTouchOf('Read', null, [ref], work)).toBeNull()
  })
})

describe('referenceRefusalEntry', () => {
  it('names the file and carries the path and the folder message', () => {
    const e = referenceRefusalEntry('C:\\Clients\\Acme\\sub\\brief.md', 'C:\\Clients\\Acme')
    expect(e.text).toBe('Refused: brief.md is in a reference folder (read only)')
    expect(e.detail).toBe(`C:\\Clients\\Acme\\sub\\brief.md\n${referenceFolderMessage('C:\\Clients\\Acme')}`)
    expect(referenceRefusalEntry('/srv/acme/a.md', '/srv/acme').text).toContain('a.md')
  })
  it('handles a missing path and strips hidden characters', () => {
    for (const t of [undefined, '', 42, '\u202e\u200b']) {
      const e = referenceRefusalEntry(t, '/srv/acme')
      expect(e.text).toBe('Refused: an edit that names no file (reference folders are read only)')
      expect(e.detail).toBe(referenceFolderMessage('/srv/acme'))
    }
    const e = referenceRefusalEntry('/srv/acme/a\u202eb\u0000.md', '/srv/acme')
    expect(e.text).toBe('Refused: ab.md is in a reference folder (read only)')
    expect(e.detail.split('\n')[0]).toBe('/srv/acme/ab.md')
  })
  it('clamps the name and the path', () => {
    const e = referenceRefusalEntry(`/srv/acme/${'n'.repeat(1200)}`, '/srv/acme')
    expect(e.text.length).toBeLessThan(200)
    expect(e.text).toContain('…')
    expect(e.detail.split('\n')[0].length).toBe(1024)
    expect(referenceRefusalEntry({ file: 1 }, '/srv/acme').detail).toBe(referenceFolderMessage('/srv/acme'))
  })
})

describe('prefix protection (definite mode, selfControlGate.ts Wave 7)', () => {
  it('globMayStartWith runs the prefix through the glob', () => {
    for (const g of ['*', 'v*', 'vault*', '*.json', '*.json*', 'v?ult.json.tmp', '[uv]ault.json', '[!x]ault*', '*.tmp', '*corrupt*', 'vault.json', 'vault.json.reset-*', 'vault.jso[n]x']) {
      expect(globMayStartWith(g, 'vault.json'), g).toBe(true)
    }
    for (const g of ['p*', 'x*', 'w*.json', 'vault', 'vault.js', '[!v]*', 'valut*', '?', 'vault.jsox*']) {
      expect(globMayStartWith(g, 'vault.json'), g).toBe(false)
    }
  })

  it('reads POSIX bracket classes and treats malformed or ambiguous ranges as broad matches', () => {
    for (const [glob, prefix] of [
      ['[[:alpha:]]', 'v'],
      ['[]v]ault*', 'vault.json'],
      ['[!]z]ault*', 'vault.json'],
      ['[z-\\]v]ault*', 'vault.json'],
      ['[!z-a]ault*', 'vault.json'],
      ['[v', 'vault.json']
    ]) {
      expect(globMayStartWith(glob, prefix), glob).toBe(true)
    }

    const linuxRoot = '/tmp/orgai-reference-posix-fixture'
    const linuxWork = posix.join(linuxRoot, 'work')
    const dir = posix.join(linuxRoot, 'security', 'orgai', 'data')
    const protectedRun = posix.join(dir, 'run')
    for (const pattern of ['r[[:alpha:]]n/daemon.secret', 'r[z-\\]u]n/daemon.secret']) {
      expect(searchReaches(dir, pattern, [protectedRun], linuxWork, { platform: 'linux' }), pattern).toBe(protectedRun)
      expect(commandControlScan(`cat '${dir}'/${pattern}`, linuxWork, [protectedRun], { platform: 'linux' })).toBe('touch')
    }

    const cafe = posix.join(linuxRoot, 'café')
    const cafeRun = posix.join(cafe, 'run')
    expect(searchReaches(linuxRoot, 'caf[[:alpha:]]/run/daemon.secret', [cafeRun], linuxWork, { platform: 'linux' })).toBe(cafeRun)
    expect(commandControlScan(`cat '${linuxRoot}'/caf[[:alpha:]]/run/daemon.secret`, linuxWork, [cafeRun], { platform: 'linux' })).toBe('touch')

    const emojiRun = posix.join(linuxRoot, 'data😀', 'run')
    expect(searchReaches(linuxRoot, 'data[😀]/run/daemon.secret', [emojiRun], linuxWork, { platform: 'linux' })).toBe(emojiRun)
    expect(commandControlScan(`cat '${linuxRoot}'/data[😀]/run/daemon.secret`, linuxWork, [emojiRun], { platform: 'linux' })).toBe('touch')
  })

  it('keeps repeated ambiguous classes bounded while still refusing protected paths', () => {
    const linuxRoot = '/tmp/orgai-reference-posix-fixture'
    const linuxWork = posix.join(linuxRoot, 'work')
    const component = `${'[z-a]'.repeat(80)}x`
    const protectedRun = posix.join(linuxRoot, `${'a'.repeat(80)}y`, 'run')
    const pattern = `${component}/run/daemon.secret`
    expect(searchReaches(linuxRoot, pattern, [protectedRun], linuxWork, { platform: 'linux' })).toBe(protectedRun)
    expect(commandControlScan(`cat '${linuxRoot}'/${pattern}`, linuxWork, [protectedRun], { platform: 'linux' })).toBe('touch')
  })

  it('matches glob components without backtracking (PR 47 review M2)', () => {
    const tokens = (glob: string): GlobToken[] => [...glob].map((ch) => (ch === '*' ? { star: true } : { star: false, test: (x: string) => x === ch }))
    // A RegExp `.*` per star backtracks combinatorially here; the state set is linear in name length times stars.
    expect(matchGlobTokens(tokens(`${'*'.repeat(5_000)}x`), 'a'.repeat(200))).toBe(false)
    expect(matchGlobTokens(tokens(`${'*a'.repeat(2_000)}x`), 'a'.repeat(200))).toBe(false)
    expect(matchGlobTokens(tokens('*a*b'), 'xxaxxb')).toBe(true)
    expect(matchGlobTokens(tokens('a*'), 'b')).toBe(false)
    expect(matchGlobTokens(tokens(''), '')).toBe(true)
    expect(matchGlobTokens(tokens('**'), '')).toBe(true)
    const linuxRoot = '/tmp/orgai-reference-posix-fixture'
    const protectedRun = posix.join(linuxRoot, 'data', 'run')
    for (const pattern of [`${'*'.repeat(5_000)}a/run/x`, `d${'*'.repeat(5_000)}a/run/x`]) {
      expect(searchReaches(linuxRoot, pattern, [protectedRun], linuxRoot, { platform: 'linux' }), pattern.slice(0, 8)).toBe(protectedRun)
    }
    // A mismatching component (the case a backtracking RegExp explodes on) leaves the command unmatched.
    expect(commandControlScan(`cat ${linuxRoot}/${'*'.repeat(5_000)}z/run/x`, linuxRoot, [protectedRun], { platform: 'linux' })).toBeNull()
  })

  it('expands bounded zsh and optional extglob path groups before scanning protected paths', () => {
    const linuxRoot = '/tmp/orgai-reference-posix-fixture'
    const linuxWork = posix.join(linuxRoot, 'work')
    const data = posix.join(linuxRoot, 'data')
    const protectedRun = posix.join(data, 'run')
    for (const command of [
      `cat '${linuxRoot}'/data/(run|x)/daemon.secret`,
      `cat '${linuxRoot}'/data/?(r)un/daemon.secret`,
      `cat '${linuxRoot}'/(data|x)/run/daemon.secret`
    ]) {
      expect(commandControlScan(command, linuxWork, [protectedRun], { platform: 'linux' }), command).toBe('touch')
    }
  })

  it('resolves Windows fixtures when the win32 path model is selected', () => {
    const data = 'C:\\security\\orgai\\data'
    const protectedRun = win32.join(data, 'run')
    const workdir = 'C:\\work'
    expect(searchReaches(data, 'run/daemon.secret', [protectedRun], workdir, { platform: 'win32' })).toBe(protectedRun)
    expect(commandControlScan(`cat "${win32.join(protectedRun, 'daemon.secret')}"`, workdir, [protectedRun], { platform: 'win32' })).toBe('touch')
  })

  it('bounds work on deeply nested and unmatched shell glob groups', () => {
    const deep = `x(a|${'('.repeat(8_000)}b${')'.repeat(8_000)})`
    const unmatched = `x(a|${'('.repeat(16_000)}`
    expect(expandShellGlobAlternatives(deep)).toBeNull()
    expect(expandShellGlobAlternatives(unmatched)).toBeNull()
  })

  it('never reads zsh =(...) process substitution as a glob group', () => {
    expect(expandShellGlobAlternatives('=(orgai|cat)')).toEqual(['=(orgai|cat)'])
    expect(expandShellGlobAlternatives('x=(a|b)')).toEqual(['x=(a|b)'])
    expect(expandShellGlobAlternatives('orga(i|x)')?.sort()).toEqual(['orgai', 'orgax'])
  })

  it('pathAtOrUnder / searchReaches / commandControlScan honour `prefixed`, and only in definite mode', () => {
    const prefixed = [{ dir: '/d', prefixes: ['vault.json'], safeExtensions: new Set(['md']) }]
    const opts = { platform: 'linux' as const, home: '/h', prefixed }
    expect(pathAtOrUnder('/d/vault.json.tmp', [], undefined, opts)).toBe('/d')
    expect(pathAtOrUnder('/d/vault.json/x', [], undefined, opts)).toBe('/d')
    expect(pathAtOrUnder('/d', [], undefined, opts)).toBeNull()
    expect(pathAtOrUnder('/d/other.json', [], undefined, opts)).toBeNull()
    expect(pathAtOrUnder('/d/sub/vault.json', [], undefined, opts)).toBeNull()
    expect(searchReaches('/d', 'v*', [], undefined, opts)).toBe('/d')
    expect(searchReaches('/d', '*.md', [], undefined, opts)).toBeNull()
    expect(searchReaches('/', undefined, [], undefined, opts)).toBe('/d')
    expect(commandControlScan('cat /d/vault.json.corrupt-1', '/w', [], opts)).toBe('touch')
    expect(commandControlScan('cat /d/*', '/w', [], opts)).toBe('touch')
    expect(commandControlScan('cat /d/*.md /d/p*', '/w', [], opts)).toBeNull()
    expect(commandControlScan('cd /d && cat vault.json', '/w', [], opts)).toBe('touch')
    // Reference mode ignores it.
    expect(commandReferenceTouch('cat /d/vault.json', '/w', ['/r'], { platform: 'linux', prefixed })).toBeNull()
  })

  it('owner report 2026-12: a trailing `**` reads one level, and a subshell holds no glob group', () => {
    // A protected path on another platform than the host's: lexical only (a `**` with components after it fails closed).
    const opts = { platform: 'win32' as const, home: 'C:\\h' }
    const run = 'C:\\h\\data\\run'
    const secrets = 'C:\\h\\data\\secrets.json'
    expect(commandControlScan('ls /**', 'C:\\w', [run, secrets], opts)).toBeNull()
    expect(commandControlScan('cat C:/h/data/**', 'C:\\w', [run, secrets], opts)).toBe('touch')
    expect(commandControlScan('cat C:/h/data/run/**', 'C:\\w', [run, secrets], opts)).toBe('touch')
    expect(commandControlScan('cat /**/data/secrets.json', 'C:\\w', [run, secrets], opts)).toBe('touch')
    // `$(...)` is never a group: a jq filter inside it is no unreadable class.
    expect(expandShellGlobAlternatives(`J=$(gh x --jq '.jobs[] | select(.name=="c (m)")')`)).not.toBeNull()
    expect(commandControlScan(`J=$(gh x --jq '.jobs[] | select(.name=="c (m)")'); echo $J`, 'C:\\w', [run], opts)).toBeNull()
    // Quoted text inside a real group is literal.
    expect(expandShellGlobAlternatives("orga(i|'x[')")?.sort()).toEqual(["orgai", "orga'x['"].sort())
  })

  it('owner report 2026-12: groupsAsWritten reads an unreadable group as written (the gate\'s extra spellings)', () => {
    const opts = { platform: 'linux' as const, home: '/h' }
    expect(commandControlScan("jq .jobs[]|[.id .name]|@tsv x", '/w', ['/d/run'], opts)).toBe('limit')
    expect(commandControlScan("jq .jobs[]|[.id .name]|@tsv x", '/w', ['/d/run'], { ...opts, groupsAsWritten: true })).toBeNull()
    expect(commandControlScan('cat /d/run/x .jobs[]|[', '/w', ['/d/run'], { ...opts, groupsAsWritten: true })).toBe('touch')
  })

  it('owner report 2026-12: a `**` with components after it counts when an entry under the protected folder ends with them', () => {
    const base = root
    const run = join(base, 'data', 'run')
    mkdirSync(join(run, 'sub'), { recursive: true })
    writeFileSync(join(run, 'sub', 'daemon.secret'), '')
    const sep = process.platform === 'win32' ? '\\' : '/'
    const scan = (glob: string): string | null => commandControlScan(`cat ${base}${sep}${glob}`, base, [run])
    expect(scan(`**${sep}n`)).toBeNull()
    expect(scan(`**${sep}daemon.secret`)).toBe('touch')
    expect(scan(`**${sep}sub${sep}daemon.secret`)).toBe('touch')
    expect(scan(`**${sep}*.secret`)).toBe('touch')
    expect(scan(`**${sep}data${sep}run`)).toBe('touch')
    expect(scan(`**${sep}data`)).toBeNull()
  })
})

describe('localDrivePathOf (review round 2)', () => {
  it('reads device paths and local admin shares as the drive, lexically', () => {
    expect(localDrivePathOf('\\\\?\\C:\\Users\\me\\x')).toBe('C:\\Users\\me\\x')
    expect(localDrivePathOf('\\\\.\\c:\\x')).toBe('C:\\x')
    expect(localDrivePathOf('//?/d:/a/b')).toBe('D:\\a\\b')
    expect(localDrivePathOf('\\\\localhost\\c$\\Users')).toBe('C:\\Users')
    expect(localDrivePathOf('\\\\127.0.0.1\\D$\\x')).toBe('D:\\x')
    expect(localDrivePathOf('\\\\?\\UNC\\LOCALHOST\\c$\\x')).toBe('C:\\x')
    expect(localDrivePathOf('\\\\?\\C:')).toBe('C:\\')
  })

  it('gives null for remote hosts, other shares and non-UNC paths', () => {
    for (const p of ['\\\\server\\c$\\x', '\\\\localhost\\share\\x', '\\\\?\\Volume{0}\\x', '\\\\.\\pipe\\x', '\\\\?\\UNC\\server\\c$\\x', 'C:\\x', '/tmp/x', '\\\\localhost']) {
      expect(localDrivePathOf(p), p).toBeNull()
    }
  })
})

// Disk-read counts and gate-level answers through links: referenceDirectories.memo.test.ts.
describe('realCache (one real-path memo per self-control gate call, docs/design/perf-benchmark-main.md)', () => {
  it('answers from the memo it is given (so a memo must never outlive its call)', () => {
    // A memo that says the work folder really is the protected one: the check believes it, as it would a link.
    const realCache = new Map<string, string>([[join(work, 'notes.md'), join(ref, 'notes.md')]])
    expect(pathAtOrUnder(join(work, 'notes.md'), [ref], undefined, { realCache })).toBe(ref)
    // Without the memo the disk is read and the path is outside.
    expect(pathAtOrUnder(join(work, 'notes.md'), [ref], undefined)).toBeNull()
  })

  it('gives the same answers with and without a shared memo', () => {
    const cases: [string, string | undefined][] = [
      [join(ref, 'sub', 'a.txt'), undefined],
      [join(work, 'b.txt'), undefined],
      ['sub/a.txt', ref],
      ['../client-material/x', work]
    ]
    const shared = new Map<string, string>()
    for (const [target, cwd] of cases) {
      expect(pathAtOrUnder(target, [ref], cwd, { realCache: shared }), target).toBe(pathAtOrUnder(target, [ref], cwd))
      expect(commandControlScan(`cat ${target}`, cwd ?? work, [ref], { realCache: shared }), target).toBe(commandControlScan(`cat ${target}`, cwd ?? work, [ref]))
    }
  })
})
