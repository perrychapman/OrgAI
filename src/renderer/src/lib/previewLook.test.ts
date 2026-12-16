import { describe, expect, it } from 'vitest'
import { previewLook } from './previewLook'

describe('previewLook', () => {
  it('gives each kind its own look', () => {
    expect(previewLook('document', 'docx')).toBe('page')
    expect(previewLook('sheets', 'xlsx')).toBe('sheet')
    expect(previewLook('text', 'csv')).toBe('sheet')
    expect(previewLook('text', 'markdown')).toBe('markdown')
    expect(previewLook('text', 'text')).toBe('code')
    expect(previewLook('text', 'json')).toBe('code')
    expect(previewLook('text', 'mermaid')).toBe('diagram')
    expect(previewLook('slides', 'pptx')).toBe('slides')
    expect(previewLook('svg', 'svg')).toBe('svg')
    expect(previewLook('image', 'image')).toBe('image')
    expect(previewLook('none', 'pdf')).toBe('none')
  })
})
