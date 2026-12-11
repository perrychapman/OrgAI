import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { liveFolderCall, liveFolderCovers } from './claudeLiveFolders'

describe('claudeLiveFolders', () => {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-live-folders-')))
  afterAll(() => rmSync(base, { recursive: true, force: true }))
  const s = join(base, 'shared')
  const out = join(base, 'out')
  mkdirSync(join(s, 'sub'), { recursive: true })
  mkdirSync(out)
  writeFileSync(join(out, 'x.md'), 'x')
  symlinkSync(out, join(s, 'link'), 'junction')
  const lists = { folders: [s] }

  it('reads the targets of each tool; Glob and Grep need an explicit path and a pattern that stays below it', () => {
    expect(liveFolderCall('Read', { file_path: 'a.md' })).toEqual({ access: 'read', targets: ['a.md'] })
    expect(liveFolderCall('Glob', { pattern: '**/*.md' })).toBeNull()
    expect(liveFolderCall('Glob', { pattern: '{..,a}/x', path: s })).toBeNull()
    expect(liveFolderCall('Glob', { pattern: '/etc/*', path: s })).toBeNull()
    expect(liveFolderCall('Grep', { pattern: 'x', path: s, glob: '../*.md' })).toBeNull()
    expect(liveFolderCall('Grep', { pattern: 'x', path: s, glob: '*.md' })).toEqual({ access: 'read', targets: [s] })
    expect(liveFolderCall('NotebookEdit', { notebook_path: join(s, 'n.ipynb') })).toEqual({ access: 'edit', targets: [join(s, 'n.ipynb')] })
    expect(liveFolderCall('Write', { file_path: join(s, 'a.md'), grantRoot: s })).toBeNull()
    expect(liveFolderCall('Bash', { command: 'ls' })).toBeNull()
  })

  it('frees a path inside the folder (the folder itself for reads only), by lexical and real path', () => {
    expect(liveFolderCovers('Read', { file_path: join(s, 'sub', 'a.md') }, base, lists)).toEqual({ access: 'read', folder: s })
    expect(liveFolderCovers('Read', { file_path: join('shared', 'a.md') }, base, lists)).toEqual({ access: 'read', folder: s })
    expect(liveFolderCovers('Grep', { pattern: 'x', path: s }, base, lists)).toEqual({ access: 'read', folder: s })
    expect(liveFolderCovers('Write', { file_path: s, content: '' }, base, lists)).toBeNull()
    expect(liveFolderCovers('Edit', { file_path: join(s, 'sub', 'a.md') }, base, lists)).toEqual({ access: 'edit', folder: s })
  })

  it('never frees a link out, dot segments, protected names, reference or denied folders, or an empty list', () => {
    expect(liveFolderCovers('Read', { file_path: join(s, 'link', 'x.md') }, base, lists)).toBeNull()
    expect(liveFolderCovers('Read', { file_path: `${s}/sub/../../out/x.md` }, base, lists)).toBeNull()
    expect(liveFolderCovers('Read', { file_path: join(out, 'x.md') }, base, lists)).toBeNull()
    expect(liveFolderCovers('Edit', { file_path: join(s, '.git', 'config') }, base, lists)).toBeNull()
    expect(liveFolderCovers('Edit', { file_path: join(s, '.codex', 'config.toml') }, base, lists)).toBeNull()
    expect(liveFolderCovers('Read', { file_path: join(s, 'sub', 'a.md') }, base, { folders: [s], readOnly: [join(s, 'sub')] })).toBeNull()
    expect(liveFolderCovers('Grep', { pattern: 'x', path: s }, base, { folders: [s], denied: [join(s, 'sub')] })).toBeNull()
    expect(liveFolderCovers('Read', { file_path: join(s, 'a.md') }, base, { folders: [] })).toBeNull()
    expect(liveFolderCovers('Read', { file_path: 'a.md' }, 'relative', lists)).toBeNull()
    expect(liveFolderCovers('Read', { file_path: join(s, 'a\u0000.md') }, base, lists)).toBeNull()
  })
})
