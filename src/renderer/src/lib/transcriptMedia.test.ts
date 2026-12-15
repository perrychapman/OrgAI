import { describe, expect, it } from 'vitest'
import { localMediaPath, usableTranscriptImage } from './transcriptMedia'

it('decodes Markdown file names and drops remote and unsafe sources', () => {
  expect(localMediaPath('./outputs/team%20photo.png')).toBe('outputs/team photo.png')
  expect(localMediaPath('C:%5Cproject%5Cclip.mp4')).toBe('C:/project/clip.mp4')
  for (const path of ['//example.com/a.jpg', 'https://example.com/a.png', 'file:///a.png', 'data:image/png,a.png',
    '%2e%2e/a.png', '.env/a.png', 'a.svg', '%ZZ.png', 'photo.png:alt.png']) expect(localMediaPath(path)).toBeUndefined()
})

describe('usableTranscriptImage', () => {
  it('accepts raster base64 only', () => {
    expect(usableTranscriptImage({ mediaType: 'image/png', data: 'AAAA' })).toBe(true)
    expect(usableTranscriptImage({ mediaType: 'image/png', data: '' })).toBe(false)
    expect(usableTranscriptImage({ mediaType: 'image/png', data: 'https://example.invalid/a.png' })).toBe(false)
    expect(usableTranscriptImage({ mediaType: 'image/svg+xml' as 'image/png', data: 'AAAA' })).toBe(false)
  })
})
