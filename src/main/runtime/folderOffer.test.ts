import { describe, expect, it } from 'vitest'
import { FOLDER_OFFER_DECLINES_MAX, FOLDER_OFFER_TARGETS_MAX, newFolderOfferState, recordAndOffer, recordDecline } from './folderOffer'
import { chooseSuggestions, deriveSuggestions, folderSuggestionFor, isOfferableDirectory, permissionTargetOf } from './permissionRules'
import { folderEditOf } from './hostChange'

// Pure folder-offer logic: target extraction and suggestions (permissionRules.ts), the per-run count (folderOffer.ts) and
// the allowed-folder edit of a save (hostChange.ts). POSIX paths with an explicit home, so it runs the same on every OS.

const P = 'linux' as const
const HOME = '/home/u'
const PROJECT = '/home/u/work/app'
const opts = { platform: P, home: HOME, cwd: PROJECT, freeDirs: [PROJECT] }
const env = (free: string[] = [PROJECT]) => ({ free, platform: P, offerable: (d: string) => isOfferableDirectory(d, { platform: P, home: HOME, cwd: PROJECT }) })

describe('permissionTargetOf', () => {
  it('reads the folder of each tool kind', () => {
    expect(permissionTargetOf('Read', { file_path: '/srv/x/a.md' }, opts)).toEqual({ dir: '/srv/x', access: 'read' })
    expect(permissionTargetOf('Edit', { file_path: '/srv/x/sub/a.md' }, opts)).toEqual({ dir: '/srv/x/sub', access: 'edit' })
    expect(permissionTargetOf('NotebookEdit', { notebook_path: '/srv/n/a.ipynb' }, opts)).toEqual({ dir: '/srv/n', access: 'edit' })
    expect(permissionTargetOf('Glob', { pattern: '**/*.md', path: '/srv/x' }, opts)).toEqual({ dir: '/srv/x', access: 'read' })
    expect(permissionTargetOf('Glob', { pattern: '/srv/x/**/*.md' }, opts)).toEqual({ dir: '/srv/x', access: 'read' })
    expect(permissionTargetOf('Grep', { pattern: 'TODO', path: '/srv/x' }, opts)).toEqual({ dir: '/srv/x', access: 'read' })
    expect(permissionTargetOf('Grep', { pattern: 'TODO', path: '/srv/x/a.ts' }, opts)).toEqual({ dir: '/srv/x', access: 'read' })
    expect(permissionTargetOf('Bash', { command: 'cd /srv/x && npm test' }, opts)).toEqual({ dir: '/srv/x', access: 'edit' })
    expect(permissionTargetOf('Bash', { command: 'npm test' }, { ...opts, effectiveCwd: '/srv/y' })).toEqual({ dir: '/srv/y', access: 'edit' })
  })

  it('has no target for unknown, relative-without-base, UNC, NUL or variable paths', () => {
    expect(permissionTargetOf('Grep', { pattern: 'x' }, opts)).toBeNull()
    expect(permissionTargetOf('Read', { file_path: 'a.md' }, { platform: P })).toBeNull()
    expect(permissionTargetOf('Read', { file_path: '/srv/a\0b' }, opts)).toBeNull()
    expect(permissionTargetOf('Read', { file_path: '//server/share/a' }, opts)).toBeNull()
    expect(permissionTargetOf('Bash', { command: 'cd $HOME && ls' }, opts)).toBeNull()
    expect(permissionTargetOf('Bash', { command: 'ls' }, opts)).toBeNull()
    expect(permissionTargetOf('WebFetch', { url: 'https://x' }, opts)).toBeNull()
    expect(permissionTargetOf('Read', { file_path: 'C:\\x\\a.md' }, { platform: 'win32', cwd: 'C:\\p' })).toEqual({ dir: 'C:\\x', access: 'read' })
    expect(permissionTargetOf('Read', { file_path: 'C:x\\a.md' }, { platform: 'win32', cwd: 'C:\\p' })).toBeNull()
  })
})

describe('folder suggestions', () => {
  it('an outside Read / Grep offers only its folder, never a whole-tool rule', () => {
    expect(deriveSuggestions('Read', { file_path: '/srv/x/a.md' }, opts)).toEqual([{ type: 'addDirectories', directories: ['/srv/x'], destination: 'session' }])
    expect(chooseSuggestions('Grep', { pattern: 'x', path: '/srv/x' }, undefined, false, opts)).toEqual([{ type: 'addDirectories', directories: ['/srv/x'], destination: 'session' }])
  })

  it('a folder that may not be offered gets no suggestion at all (allow once only)', () => {
    expect(deriveSuggestions('Read', { file_path: '/home/u/.ssh/id_rsa' }, opts)).toEqual([])
    expect(deriveSuggestions('Read', { file_path: '/home/u/a.txt' }, opts)).toEqual([])
    expect(deriveSuggestions('Glob', { pattern: '*', path: '/home/u/work' }, opts)).toEqual([])
    expect(deriveSuggestions('Read', { file_path: '/srv/refs/a.md' }, { ...opts, readOnlyDirs: ['/srv/refs'] })).toEqual([])
    expect(folderSuggestionFor('Read', { file_path: '/data/orgai/a.json' }, { ...opts, deniedDirs: ['/data/orgai'] })).toBeNull()
  })

  it('inside the free folders keeps the old behaviour', () => {
    expect(deriveSuggestions('Read', { file_path: `${PROJECT}/a.md` }, opts)).toEqual([{ type: 'addRules', rules: [{ toolName: 'Read' }], behavior: 'allow', destination: 'session' }])
    expect(folderSuggestionFor('Read', { file_path: `${PROJECT}/a.md` }, { ...opts, freeDirs: [] })).toBeNull()
  })

  it('a shell call in an outside folder gets its rules plus the folder; with no rule, the folder alone', () => {
    const s = chooseSuggestions('Bash', { command: 'cd /srv/x && npm test' }, undefined, false, opts)
    // (The outside `cd` segment keeps its existing `cd:*` rule.)
    expect(s).toEqual([
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'cd:*' }, { toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'session' },
      { type: 'addDirectories', directories: ['/srv/x'], destination: 'session' }
    ])
    expect(chooseSuggestions('Bash', { command: 'cd /srv/x && curl http://x' }, undefined, false, opts)).toEqual([{ type: 'addDirectories', directories: ['/srv/x'], destination: 'session' }])
    // Inside the project nothing changes.
    expect(chooseSuggestions('Bash', { command: 'npm test' }, undefined, false, { ...opts, effectiveCwd: PROJECT })).toEqual([
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'session' }
    ])
  })
})

describe('recordAndOffer', () => {
  it('offers the deepest offerable folder once the threshold is reached, counting this request', () => {
    const st = newFolderOfferState()
    expect(recordAndOffer(st, { dir: '/srv/x', access: 'read' }, env())).toBeNull()
    expect(recordAndOffer(st, { dir: '/srv/x', access: 'read' }, env())).toBeNull()
    expect(recordAndOffer(st, { dir: '/srv/x', access: 'read' }, env())).toEqual({ folder: '/srv/x', access: 'read', asked: 3 })
    expect(recordAndOffer(st, { dir: '/srv/x/sub', access: 'edit' }, env())).toEqual({ folder: '/srv/x', access: 'edit', asked: 4 })
  })

  it('climbs to a common offerable ancestor, never to one containing the project or home', () => {
    const st = newFolderOfferState()
    recordAndOffer(st, { dir: '/srv/a', access: 'read' }, env())
    recordAndOffer(st, { dir: '/srv/b', access: 'read' }, env())
    expect(recordAndOffer(st, { dir: '/srv/c', access: 'read' }, env())).toEqual({ folder: '/srv', access: 'read', asked: 3 })
    const sib = newFolderOfferState()
    recordAndOffer(sib, { dir: '/home/u/work/one', access: 'read' }, env())
    recordAndOffer(sib, { dir: '/home/u/work/two', access: 'read' }, env())
    // /home/u/work contains the project; /home/u is home; / is a root: nothing to offer.
    expect(recordAndOffer(sib, { dir: '/home/u/work/three', access: 'read' }, env())).toBeNull()
  })

  it('never counts free targets or relative / missing ones', () => {
    const st = newFolderOfferState()
    for (let i = 0; i < 5; i++) expect(recordAndOffer(st, { dir: `${PROJECT}/src`, access: 'edit' }, env())).toBeNull()
    for (let i = 0; i < 5; i++) expect(recordAndOffer(st, { dir: '/srv/x', access: 'edit' }, env([PROJECT, '/srv']))).toBeNull()
    expect(recordAndOffer(st, null, env())).toBeNull()
    expect(recordAndOffer(st, { dir: 'rel', access: 'read' }, env())).toBeNull()
    expect(st.targets).toEqual([])
  })

  it('stops offering a folder (and folders inside or around it) after two declines', () => {
    expect(FOLDER_OFFER_DECLINES_MAX).toBe(2)
    const st = newFolderOfferState()
    for (let i = 0; i < 3; i++) recordAndOffer(st, { dir: '/srv/x', access: 'read' }, env())
    recordDecline(st, '/srv/x', P)
    expect(recordAndOffer(st, { dir: '/srv/x', access: 'read' }, env())?.folder).toBe('/srv/x')
    recordDecline(st, '/srv/x', P)
    expect(recordAndOffer(st, { dir: '/srv/x', access: 'read' }, env())).toBeNull()
    expect(recordAndOffer(st, { dir: '/srv/x/deep', access: 'read' }, env())).toBeNull()
    // Another folder is unaffected.
    for (let i = 0; i < 2; i++) recordAndOffer(st, { dir: '/opt/y', access: 'read' }, env())
    expect(recordAndOffer(st, { dir: '/opt/y', access: 'read' }, env())?.folder).toBe('/opt/y')
  })

  it('keeps at most FOLDER_OFFER_TARGETS_MAX targets', () => {
    const st = newFolderOfferState()
    for (let i = 0; i < FOLDER_OFFER_TARGETS_MAX + 20; i++) recordAndOffer(st, { dir: `/srv/t${i}`, access: 'read' }, { ...env(), offerable: () => false })
    expect(st.targets.length).toBe(FOLDER_OFFER_TARGETS_MAX)
  })
})

describe('review H1 / M3: folders containing a home config folder, and system / PATH folders, are never offered', () => {
  const WIN_HOME = 'C:\\Users\\u'
  const WIN_PROJECT = 'C:\\Users\\u\\work\\app'
  const MAC_HOME = '/Users/u'
  const MAC_PROJECT = '/Users/u/work/app'
  const winOpts = { platform: 'win32' as const, home: WIN_HOME, cwd: WIN_PROJECT, freeDirs: [WIN_PROJECT] }
  const macOpts = { platform: 'darwin' as const, home: MAC_HOME, cwd: MAC_PROJECT, freeDirs: [MAC_PROJECT] }
  const offerEnv = (o: { platform: NodeJS.Platform; home: string; cwd: string }) => ({ free: [o.cwd], platform: o.platform, offerable: (d: string) => isOfferableDirectory(d, o) })
  const threeUnder = (o: { platform: NodeJS.Platform; home: string; cwd: string }, dirs: string[]) => {
    const st = newFolderOfferState()
    return dirs.map((d) => recordAndOffer(st, { dir: d, access: 'edit' }, offerEnv(o))).at(-1)
  }

  it('three targets under ~/Documents/{a,b,c}, ~/Library/{a,b,c} or ~/AppData/Local/{a,b,c} give no offer of the container', () => {
    expect(threeUnder(winOpts, ['a', 'b', 'c'].map((x) => `C:\\Users\\u\\Documents\\${x}`))).toBeNull()
    expect(threeUnder(winOpts, ['a', 'b', 'c'].map((x) => `C:\\Users\\u\\AppData\\Local\\${x}`))).toBeNull()
    expect(threeUnder(macOpts, ['a', 'b', 'c'].map((x) => `/Users/u/Library/${x}`))).toBeNull()
    expect(threeUnder(macOpts, ['a', 'b', 'c'].map((x) => `/Users/u/Documents/${x}`))).toBeNull()
    for (const d of ['/home/u/.local', '/home/u/.cargo', '/home/u/go', '/home/u/Documents', '/home/u/Library']) expect(isOfferableDirectory(d, opts)).toBe(false)
    expect(isOfferableDirectory('c:\\users\\U\\appdata\\local', winOpts)).toBe(false)
    expect(isOfferableDirectory('/users/U/LIBRARY', macOpts)).toBe(false)
  })

  it('a deeper non-sensitive folder is still offerable, and is what the climb offers', () => {
    expect(isOfferableDirectory('C:\\Users\\u\\Documents\\Clients\\Acme', winOpts)).toBe(true)
    expect(isOfferableDirectory('/Users/u/Documents/Clients/Acme', macOpts)).toBe(true)
    expect(isOfferableDirectory('C:\\Users\\u\\AppData\\Local\\Temp\\x', winOpts)).toBe(true)
    expect(threeUnder(winOpts, ['a', 'b', 'c'].map((x) => `C:\\Users\\u\\Documents\\Clients\\Acme\\${x}`))?.folder).toBe('C:\\Users\\u\\Documents\\Clients\\Acme')
  })

  it('an edit or read in ~/Documents suggests no ~/Documents folder', () => {
    const edit = deriveSuggestions('Edit', { file_path: 'C:\\Users\\u\\Documents\\x.txt', old_string: 'a', new_string: 'b' }, winOpts)
    expect(edit.some((s) => s.type === 'addDirectories')).toBe(false)
    expect(deriveSuggestions('Read', { file_path: '/Users/u/Documents/x.txt' }, macOpts)).toEqual([])
    expect(chooseSuggestions('Bash', { command: 'cd /home/u/Documents && npm test' }, undefined, false, opts).some((s) => s.type === 'addDirectories')).toBe(false)
    // PowerShell profile folders at any depth (OneDrive-redirected Documents too).
    expect(isOfferableDirectory('C:\\Users\\u\\OneDrive - Org\\Documents\\PowerShell', winOpts)).toBe(false)
    expect(isOfferableDirectory('C:\\Users\\u\\OneDrive\\Documents', winOpts)).toBe(false)
  })

  it('system and PATH folders, inside or containing, per platform', () => {
    for (const d of ['C:\\Program Files', 'C:\\Program Files\\A', 'D:\\Program Files (x86)\\B', 'C:\\ProgramData', 'C:\\Windows\\System32', 'c:\\windows', 'C:\\Users\\u\\AppData\\Local\\Programs\\Python']) {
      expect(isOfferableDirectory(d, winOpts), d).toBe(false)
    }
    for (const d of ['/usr/local/bin', '/usr/local', '/usr', '/opt/homebrew/bin', '/opt', '/etc', '/etc/nginx', '/Library', '/Library/LaunchDaemons', '/Applications', '/System/x', '/private/etc']) {
      expect(isOfferableDirectory(d, macOpts), d).toBe(false)
    }
    for (const d of ['/usr/local/bin', '/etc', '/bin', '/sbin', '/lib64', '/snap/x', '/home/u/bin', '/home/u/.local/share/x']) {
      expect(isOfferableDirectory(d, opts), d).toBe(d === '/home/u/.local/share/x')
    }
    expect(threeUnder(winOpts, ['A', 'B', 'C'].map((x) => `C:\\Program Files\\${x}`))).toBeNull()
    expect(threeUnder(opts, ['a', 'b', 'c'].map((x) => `/usr/local/${x}`))).toBeNull()
    // Ordinary folders elsewhere stay offerable.
    expect(isOfferableDirectory('D:\\work\\shared', winOpts)).toBe(true)
    expect(isOfferableDirectory('/opt/myapp', opts)).toBe(true)
    expect(isOfferableDirectory('/srv/shared', opts)).toBe(true)
  })
})

describe('folderEditOf', () => {
  it('names only what the request added or removed, confirmed by the saved list', () => {
    expect(folderEditOf(['/a'], ['/a', '/b'], ['/a', '/b'], P)).toEqual({ added: ['/b'], removed: [] })
    expect(folderEditOf(['/a', '/b'], ['/b'], ['/b'], P)).toEqual({ added: [], removed: ['/a'] })
    // The store dropped the addition (unsafe folder): nothing added.
    expect(folderEditOf([], ['/'], [], P)).toEqual({ added: [], removed: [] })
    // A folder only the saved list has (another session's grant) is not this save's edit.
    expect(folderEditOf([], [], ['/c'], P)).toEqual({ added: [], removed: [] })
    expect(folderEditOf(['C:\\A'], ['c:\\a\\'], ['c:\\a'], 'win32')).toEqual({ added: [], removed: [] })
    expect(folderEditOf(undefined, undefined, undefined, P)).toEqual({ added: [], removed: [] })
  })
})
