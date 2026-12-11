import { describe, expect, it } from 'vitest'
import { resolveDocumentsDirs } from './documentsFolder'

// Folder offer review N2: the real Documents folder for the card rule, without Electron. Test seams only, no registry.

describe('resolveDocumentsDirs', () => {
  it('win32: reads the redirected Personal folder (OneDrive for Business) and expands %VARS%', () => {
    const out = resolveDocumentsDirs({
      platform: 'win32',
      home: 'C:\\Users\\u',
      env: { USERPROFILE: 'C:\\Users\\u' },
      regQuery: () => '\r\nHKEY_CURRENT_USER\\...\\User Shell Folders\r\n    Personal    REG_EXPAND_SZ    %USERPROFILE%\\OneDrive - Contoso\\Documents\r\n'
    })
    expect(out).toEqual(['C:\\Users\\u\\Documents', 'C:\\Users\\u\\OneDrive - Contoso\\Documents'])
  })

  it('win32: a plain D:\\Documents redirection; an unknown variable or a failing query is left out (fails soft)', () => {
    expect(resolveDocumentsDirs({ platform: 'win32', home: 'C:\\Users\\u', env: {}, regQuery: () => '    Personal    REG_SZ    D:\\Documents\r\n' })).toEqual(['C:\\Users\\u\\Documents', 'D:\\Documents'])
    expect(resolveDocumentsDirs({ platform: 'win32', home: 'C:\\Users\\u', env: {}, regQuery: () => '    Personal    REG_EXPAND_SZ    %NOPE%\\Docs\r\n' })).toEqual(['C:\\Users\\u\\Documents'])
    expect(
      resolveDocumentsDirs({
        platform: 'win32',
        home: 'C:\\Users\\u',
        env: {},
        regQuery: () => {
          throw new Error('no reg')
        }
      })
    ).toEqual(['C:\\Users\\u\\Documents'])
  })

  it("Electron's answer is used as is and nothing else is read", () => {
    const out = resolveDocumentsDirs({
      platform: 'win32',
      home: 'C:\\Users\\u',
      known: 'E:\\Docs',
      regQuery: () => {
        throw new Error('must not be called')
      }
    })
    expect(out).toEqual(['E:\\Docs', 'C:\\Users\\u\\Documents'])
  })

  it('linux: XDG_DOCUMENTS_DIR from the environment, else user-dirs.dirs with $HOME expanded', () => {
    expect(resolveDocumentsDirs({ platform: 'linux', home: '/home/u', env: { XDG_DOCUMENTS_DIR: '/data/docs' } })).toEqual(['/home/u/Documents', '/data/docs'])
    expect(resolveDocumentsDirs({ platform: 'linux', home: '/home/u', env: {}, readUserDirs: () => 'XDG_DOCUMENTS_DIR="$HOME/Dokumente"\n' })).toEqual(['/home/u/Documents', '/home/u/Dokumente'])
    expect(
      resolveDocumentsDirs({
        platform: 'linux',
        home: '/home/u',
        env: {},
        readUserDirs: () => {
          throw new Error('ENOENT')
        }
      })
    ).toEqual(['/home/u/Documents'])
  })

  it('darwin: ~/Documents only', () => {
    expect(resolveDocumentsDirs({ platform: 'darwin', home: '/Users/u', env: {} })).toEqual(['/Users/u/Documents'])
  })
})
