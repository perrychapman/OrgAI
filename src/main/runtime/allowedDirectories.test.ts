import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { allowedDirectoryRisk, holdsShellProfileFolder, isGrantableDirectory, isRealSpelling, revokedFolderOf } from './allowedDirectories'
import { isOfferableDirectory } from './permissionRules'

describe('allowedDirectoryRisk on darwin folds case (reviewer-3 M3)', () => {
  const mac = { platform: 'darwin' as const, home: '/Users/u', projectPath: '/Users/u/proj' }

  it('refuses another case spelling of a credential folder, home, the data folder or a folder containing the project', () => {
    for (const d of ['/Users/u/.SSH', '/Users/u/.Aws/x', '/users/u/Library/Keychains', '/USERS/U', '/Users/U/Documents/powershell']) {
      expect(allowedDirectoryRisk(d, mac), d).toBe('unsafe')
    }
    expect(allowedDirectoryRisk('/Users/u/Data/x', { ...mac, deniedDirs: ['/Users/u/data'] })).toBe('unsafe')
  })

  it('reads another case spelling of the project as the project', () => {
    expect(allowedDirectoryRisk('/Users/u/PROJ/sub', mac)).toBe('project')
    expect(allowedDirectoryRisk('/Users/u/notes', mac)).toBeNull()
  })

  it('linux stays case-sensitive', () => {
    const linux = { platform: 'linux' as const, home: '/home/u', projectPath: '/home/u/proj' }
    expect(allowedDirectoryRisk('/home/u/.SSH', linux)).toBeNull()
    expect(allowedDirectoryRisk('/home/u/.ssh', linux)).toBe('unsafe')
    expect(allowedDirectoryRisk('/home/u/PROJ', linux)).toBeNull()
  })
})

describe('review N4: the saved-folder rule is the one from before folder offers (folders the user typed in survive)', () => {
  it('keeps ~/Documents, ~/OneDrive, ~/AppData/Local, C:\\Program Files\\X, ~/Library, /usr/local/share, ~/.oh-my-zsh as before', () => {
    const win = { platform: 'win32' as const, home: 'C:\\Users\\u', projectPath: 'C:\\Users\\u\\proj' }
    const mac = { platform: 'darwin' as const, home: '/Users/u', projectPath: '/Users/u/proj' }
    for (const d of ['C:\\Users\\u\\Documents', 'C:\\Users\\u\\OneDrive', 'C:\\Users\\u\\OneDrive - Contoso\\Documents', 'C:\\Users\\u\\AppData\\Local', 'C:\\Program Files\\Tool', 'C:\\ProgramData', 'C:\\tools', 'D:\\Documents']) {
      expect(allowedDirectoryRisk(d, win), d).toBeNull()
    }
    for (const d of ['/Users/u/Library', '/Users/u/Documents', '/usr/local/share', '/opt/homebrew', '/Users/u/.oh-my-zsh/custom']) expect(allowedDirectoryRisk(d, mac), d).toBeNull()
    // What it refused before it still refuses.
    for (const d of ['C:\\Users\\u', 'C:\\Users\\u\\.ssh', 'C:\\Users\\u\\Documents\\PowerShell', 'C:\\Users\\u\\AppData\\Roaming\\x', 'C:\\']) expect(allowedDirectoryRisk(d, win), d).toBe('unsafe')
  })

  it('a card would never offer the same folders (isOfferableDirectory)', () => {
    const o = { platform: 'win32' as const, home: 'C:\\Users\\u', cwd: 'C:\\Users\\u\\proj', pathEntries: [], documentsDirs: [] }
    for (const d of ['C:\\Users\\u\\Documents', 'C:\\Users\\u\\OneDrive', 'C:\\Users\\u\\AppData\\Local', 'C:\\Program Files\\Tool', 'C:\\ProgramData']) {
      expect(isOfferableDirectory(d, o), d).toBe(false)
    }
  })
})

describe('isGrantableDirectory (review N1 / N2): real spelling, real path offerable, PowerShell backstop', () => {
  let root: string
  beforeEach(() => {
    // The real spelling: CI temp folders may be an 8.3 short name (Windows) or behind /var -> /private/var (macOS).
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-grantable-')))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const mk = (...parts: string[]): string => {
    const p = join(root, ...parts)
    mkdirSync(p, { recursive: true })
    return p
  }
  const opts = () => ({ cwd: join(root, 'proj'), pathEntries: [] as string[], documentsDirs: [] as string[] })

  it('grants an existing real-spelled folder; refuses a missing one', () => {
    mk('proj')
    expect(isGrantableDirectory(mk('proj-shared'), opts())).toBe(true)
    expect(isGrantableDirectory(join(root, 'nope'), opts())).toBe(false)
    expect(isGrantableDirectory(mk('proj-shared'), { ...opts(), platform: process.platform === 'win32' ? 'linux' : 'win32' })).toBe(false)
  })

  it('refuses a junction (or symlink) spelling, even to an ordinary folder', () => {
    const target = mk('target')
    const link = join(root, 'link')
    symlinkSync(target, link, 'junction')
    expect(isRealSpelling(link)).toBe(false)
    expect(isGrantableDirectory(link, opts())).toBe(false)
    expect(isGrantableDirectory(target, opts())).toBe(true)
  })

  it('N2 backstop: refuses a folder holding a PowerShell or WindowsPowerShell folder directly; a deeper folder stays grantable', () => {
    const docs = mk('Redirected', 'Docs')
    mk('Redirected', 'Docs', 'PowerShell')
    expect(holdsShellProfileFolder(docs)).toBe(true)
    expect(isGrantableDirectory(docs, opts())).toBe(false)
    const docs2 = mk('Other', 'Docs')
    mk('Other', 'Docs', 'WindowsPowerShell')
    expect(isGrantableDirectory(docs2, opts())).toBe(false)
    expect(isGrantableDirectory(mk('Redirected', 'Docs', 'Clients', 'Acme'), opts())).toBe(true)
    expect(holdsShellProfileFolder(mk('plain'))).toBe(false)
  })

  it('N2: a real Documents folder passed in (documentsDirs) refuses itself and its parents, not a client folder inside', () => {
    const docs = mk('D', 'Documents')
    expect(isGrantableDirectory(docs, { ...opts(), documentsDirs: [docs] })).toBe(false)
    expect(isGrantableDirectory(join(root, 'D'), { ...opts(), documentsDirs: [docs] })).toBe(false)
    expect(isGrantableDirectory(mk('D', 'Documents', 'Clients'), { ...opts(), documentsDirs: [docs] })).toBe(true)
  })

  it('N3: a folder that is, is inside or contains a PATH entry is refused', () => {
    const bin = mk('tools', 'bin')
    expect(isGrantableDirectory(bin, { ...opts(), pathEntries: [bin] })).toBe(false)
    expect(isGrantableDirectory(join(root, 'tools'), { ...opts(), pathEntries: [bin] })).toBe(false)
    expect(isGrantableDirectory(mk('tools', 'bin', 'sub'), { ...opts(), pathEntries: [bin] })).toBe(false)
    expect(isGrantableDirectory(mk('elsewhere'), { ...opts(), pathEntries: [bin] })).toBe(true)
  })

  it.skipIf(process.platform !== 'win32')('N1 (win32): a trailing-dot or 8.3 spelling of a real folder is refused', () => {
    mk('Docs', 'PowerShell')
    expect(isGrantableDirectory(`${join(root, 'Docs')}.\\PowerShell`, opts())).toBe(false)
    expect(isGrantableDirectory(`${join(root, 'Docs')}.`, opts())).toBe(false)
    expect(isGrantableDirectory(join(root, 'DOCUME~1'), opts())).toBe(false)
  })
})

describe('revokedFolderOf (RuntimeContext.revokedDirectories, review M2)', () => {
  const L = 'linux' as const
  it('names the removed folder a path lies in, unless a keep folder covers it', () => {
    expect(revokedFolderOf('/srv/x/a.md', ['/srv/x'], [], L)).toBe('/srv/x')
    expect(revokedFolderOf('/srv/x', ['/srv/x'], [], L)).toBe('/srv/x')
    expect(revokedFolderOf('/srv/y/a.md', ['/srv/x'], [], L)).toBeNull()
    expect(revokedFolderOf('/srv/x/sub/a.md', ['/srv/x'], ['/srv/x/sub'], L)).toBeNull()
    expect(revokedFolderOf('/srv/x/a.md', [], [], L)).toBeNull()
    expect(revokedFolderOf('/srv/x/a.md', undefined, [], L)).toBeNull()
    expect(revokedFolderOf('rel/a.md', ['/srv/x'], [], L)).toBeNull()
    expect(revokedFolderOf('C:\\SRV\\X\\a.md', ['C:\\srv\\x'], [], 'win32')).toBe('C:\\srv\\x')
  })

  it('review N5: a junction inside a kept folder pointing into a removed folder is still revoked', () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-revoked-')))
    try {
      const project = join(root, 'proj')
      const removed = join(root, 'removed')
      mkdirSync(project)
      mkdirSync(join(removed, 'sub'), { recursive: true })
      const link = join(project, 'link')
      symlinkSync(join(removed, 'sub'), link, 'junction')
      expect(revokedFolderOf(join(link, 'a.md'), [removed], [project])).toBe(removed)
      // A real file of the project stays kept; a path really inside a kept folder wins over the removed one.
      expect(revokedFolderOf(join(project, 'a.md'), [removed], [project])).toBeNull()
      expect(revokedFolderOf(join(removed, 'sub', 'a.md'), [removed], [join(removed, 'sub')])).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
