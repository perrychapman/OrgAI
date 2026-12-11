import { describe, expect, it } from 'vitest'
import { allowedDirectoryRisk, revokedFolderOf } from './allowedDirectories'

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

describe('review H1 / M3: saved folders that contain a home config folder or touch a system folder are unsafe', () => {
  it('drops ~/Documents, ~/Library, ~/AppData/Local, C:\\Program Files and /usr/local; keeps a deeper ordinary folder', () => {
    const win = { platform: 'win32' as const, home: 'C:\\Users\\u', projectPath: 'C:\\Users\\u\\proj' }
    const mac = { platform: 'darwin' as const, home: '/Users/u', projectPath: '/Users/u/proj' }
    for (const d of ['C:\\Users\\u\\Documents', 'C:\\Users\\u\\AppData\\Local', 'C:\\Program Files\\Tool', 'C:\\ProgramData']) expect(allowedDirectoryRisk(d, win), d).toBe('unsafe')
    for (const d of ['/Users/u/Library', '/Users/u/Documents', '/usr/local/share', '/opt/homebrew']) expect(allowedDirectoryRisk(d, mac), d).toBe('unsafe')
    expect(allowedDirectoryRisk('C:\\Users\\u\\Documents\\Clients\\Acme', win)).toBeNull()
    expect(allowedDirectoryRisk('/Users/u/Documents/Clients/Acme', mac)).toBeNull()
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
})
