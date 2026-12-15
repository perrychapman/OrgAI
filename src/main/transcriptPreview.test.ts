import { afterEach, beforeEach, expect, it } from 'vitest'
import { linkSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { exactChild, previewTranscriptFile } from './transcriptPreview'
import { MAX_IMAGE_BYTES } from '../shared/defaults'

const png = Buffer.from('89504e470d0a1a0a', 'hex')
let temp: string, root: string, allowed: string
beforeEach(() => {
  temp = mkdtempSync(join(realpathSync.native(tmpdir()), 'orgai-media-'))
  root = join(temp, 'project')
  allowed = join(temp, 'allowed')
  for (const dir of [root, allowed, join(root, '.hidden'), join(root, 'ref'), join(root, 'data')]) {
    mkdirSync(dir)
    writeFileSync(join(dir, 'photo.png'), png)
  }
})
afterEach(() => rmSync(temp, { recursive: true, force: true }))
function read(path: string) {
  return previewTranscriptFile({ projectId: 'p', path }, join(root, 'data'), () => ({
    projectPath: root, projectId: 'p', allowedDirectories: [allowed], referenceDirectories: [join(root, 'ref')]
  }))
}

it('does not confuse case-sensitive sibling directories or common prefixes', async () => {
  expect(exactChild(root, join(temp, 'PROJECT', 'photo.png'))).toBe(false)
  expect(exactChild(root, join(temp, 'project-copy', 'photo.png'))).toBe(false)
  expect(exactChild(root, join(root, 'photo.png'))).toBe(true)
})

it('allows matching local raster and playback bytes only', { timeout: 250000 }, async () => {
  expect((await read('photo.png'))?.data).toBe(png.toString('base64'))
  expect((await read(join(root, 'photo.png')))?.mediaType).toBe('image/png')
  writeFileSync(join(root, 'sound.wav'), 'RIFF1234WAVEfmt ')
  expect((await read('sound.wav'))?.mediaType).toBe('audio/wav')
  writeFileSync(join(root, 'fake.jpg'), '<svg/>')
  expect((await read('fake.jpg'))).toBeNull()
  truncateSync(join(root, 'photo.png'), MAX_IMAGE_BYTES + 1)
  expect((await read('photo.png'))).toBeNull()
})
it('rejects sibling paths, references, private folders, network, links and missing files', async () => {
  symlinkSync(allowed, join(root, 'alias'), 'junction')
  for (const path of ['alias/photo.png', '../allowed/photo.png', join(allowed, 'photo.png'), 'ref/photo.png',
    'data/photo.png', '.hidden/photo.png', 'https://example.org/image.png', '//server/share/photo.png', 'gone.png']) {
    expect((await read(path)), path).toBeNull()
  }
  linkSync(join(allowed, 'photo.png'), join(root, 'linked.png'))
  expect((await read('linked.png'))).toBeNull()
})
it('refuses a new file substituted at the same path during authorization', async () => {
  const input = { projectId: 'p', outputId: 'o' }
  const file = join(allowed, 'photo.png')
  let replaced = false
  const result = await previewTranscriptFile(input, join(root, 'data'),
    () => ({ projectId: 'p', projectPath: root, allowedDirectories: [allowed], referenceDirectories: [] }),
    { indexedPath: () => file },
    () => {
      renameSync(file, join(allowed, 'old.png'))
      writeFileSync(file, png)
      replaced = true
      return true
    })
  expect(replaced).toBe(true)
  expect(result).toBeNull()
})
it('does not follow a root replaced during the grant check', async () => {
  const outside = join(temp, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'photo.png'), png)
  let swapped = false
  const result = await previewTranscriptFile({ projectId: 'p', outputId: 'o' }, join(root, 'data'),
    () => ({ projectId: 'p', projectPath: root, allowedDirectories: [allowed], referenceDirectories: [] }),
    { indexedPath: () => join(allowed, 'photo.png') },
    () => {
      renameSync(allowed, join(temp, 'old'))
      symlinkSync(outside, allowed, 'junction')
      swapped = true
      return true
    })
  expect(swapped).toBe(true)
  expect(result).toBeNull()
})
it('rejects a linked project before checking grants for an indexed file elsewhere', async () => {
  const projectPath = join(temp, 'redirect')
  symlinkSync(root, projectPath, 'junction')
  let grantChecked = false
  const result = await previewTranscriptFile({ projectId: 'p', outputId: 'o' }, join(root, 'data'),
    () => ({ projectId: 'p', projectPath, allowedDirectories: [allowed], referenceDirectories: [] }),
    { indexedPath: () => join(allowed, 'photo.png') },
    () => { grantChecked = true; return true })
  expect(grantChecked).toBe(false)
  expect(result).toBeNull()
})
it('only extends the project scope for an indexed output resolved by main', { timeout: 65000 }, async () => {
  const scope = { projectId: 'p', projectPath: root, allowedDirectories: [allowed], referenceDirectories: [] }
  const outputs = { indexedPath: () => join(allowed, 'photo.png') }
  const input = { projectId: 'p', outputId: 'o' }
  expect((await previewTranscriptFile(input, join(root, 'data'), () => scope, outputs))).toBeNull()
  expect((await previewTranscriptFile(input, join(root, 'data'), () => scope, outputs, () => true))?.mediaType).toBe('image/png')
  symlinkSync(allowed, join(root, 'alias'), 'junction')
  expect((await previewTranscriptFile(input, join(root, 'data'), () => scope, {
    indexedPath: () => join(root, 'alias', 'photo.png')
  }, () => true))).toBeNull()
  expect((await previewTranscriptFile({ ...input, path: 'other.png' }, join(root, 'data'), () => scope, outputs))).toBeNull()
  expect((await previewTranscriptFile(input, join(root, 'data'), () => null, outputs))).toBeNull()
})
