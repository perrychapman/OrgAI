import { afterEach, beforeEach, expect, it } from 'vitest'
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { previewTranscriptFile } from './transcriptPreview'
import { MAX_IMAGE_BYTES } from '../shared/defaults'

const png = Buffer.from('89504e470d0a1a0a', 'hex')
let temp: string, root: string, allowed: string
beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), 'orgai-media-'))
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

it('allows matching local raster and playback bytes only', () => {
  expect(read('photo.png')?.data).toBe(png.toString('base64'))
  expect(read(join(root, 'photo.png'))?.mediaType).toBe('image/png')
  writeFileSync(join(root, 'sound.wav'), 'RIFF1234WAVEfmt ')
  expect(read('sound.wav')?.mediaType).toBe('audio/wav')
  writeFileSync(join(root, 'fake.jpg'), '<svg/>')
  expect(read('fake.jpg')).toBeNull()
  truncateSync(join(root, 'photo.png'), MAX_IMAGE_BYTES + 1)
  expect(read('photo.png')).toBeNull()
})
it('rejects sibling paths, references, private folders, network, links and missing files', () => {
  symlinkSync(allowed, join(root, 'alias'), 'junction')
  for (const path of ['alias/photo.png', '../allowed/photo.png', join(allowed, 'photo.png'), 'ref/photo.png',
    'data/photo.png', '.hidden/photo.png', 'https://example.org/image.png', '//server/share/photo.png', 'gone.png']) {
    expect(read(path), path).toBeNull()
  }
  linkSync(join(allowed, 'photo.png'), join(root, 'linked.png'))
  expect(read('linked.png')).toBeNull()
})
it('only extends the project scope for an indexed output resolved by main', () => {
  const scope = { projectId: 'p', projectPath: root, allowedDirectories: [allowed], referenceDirectories: [] }
  const outputs = { checkedPath: () => join(allowed, 'photo.png') }
  const input = { projectId: 'p', outputId: 'o' }
  expect(previewTranscriptFile(input, join(root, 'data'), () => scope, outputs)?.mediaType).toBe('image/png')
  expect(previewTranscriptFile({ ...input, path: 'other.png' }, join(root, 'data'), () => scope, outputs)).toBeNull()
  expect(previewTranscriptFile(input, join(root, 'data'), () => null, outputs)).toBeNull()
})
