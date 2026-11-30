import { describe, expect, it } from 'vitest'
import { imageFilesFrom, isTextEntry, pasteBelongsToBox } from './composerPaste'

const file = (type: string): File => ({ type, name: 'x' }) as unknown as File

describe('isTextEntry', () => {
  it('takes textareas, text-like inputs, selects and editable content', () => {
    expect(isTextEntry({ tagName: 'TEXTAREA' })).toBe(true)
    expect(isTextEntry({ tagName: 'input', type: 'text' })).toBe(true)
    expect(isTextEntry({ tagName: 'INPUT' })).toBe(true)
    expect(isTextEntry({ tagName: 'INPUT', type: 'search' })).toBe(true)
    expect(isTextEntry({ tagName: 'SELECT' })).toBe(true)
    expect(isTextEntry({ tagName: 'DIV', isContentEditable: true })).toBe(true)
  })
  it('leaves buttons, checkboxes and plain elements alone', () => {
    expect(isTextEntry({ tagName: 'BUTTON' })).toBe(false)
    expect(isTextEntry({ tagName: 'INPUT', type: 'checkbox' })).toBe(false)
    expect(isTextEntry({ tagName: 'INPUT', type: 'file' })).toBe(false)
    expect(isTextEntry({ tagName: 'DIV' })).toBe(false)
    expect(isTextEntry(null)).toBe(false)
  })
})

describe('pasteBelongsToBox', () => {
  const base = { target: { tagName: 'BUTTON' }, isField: false, isBody: false, inScope: true, inDialog: false, handled: false }
  it('ignores a paste inside a dialog or popover drawn within the page', () => {
    expect(pasteBelongsToBox({ ...base, inDialog: true })).toBe(false)
  })
  it('takes a paste on a button inside the page', () => {
    expect(pasteBelongsToBox(base)).toBe(true)
  })
  it('takes a paste with nothing focused (body)', () => {
    expect(pasteBelongsToBox({ ...base, target: { tagName: 'BODY' }, isBody: true, inScope: false })).toBe(true)
  })
  it('never takes a paste meant for another text field, the box itself, or one already handled', () => {
    expect(pasteBelongsToBox({ ...base, target: { tagName: 'INPUT', type: 'text' } })).toBe(false)
    expect(pasteBelongsToBox({ ...base, isField: true })).toBe(false)
    expect(pasteBelongsToBox({ ...base, handled: true })).toBe(false)
  })
  it('ignores a paste outside the page (a dialog, the sidebar)', () => {
    expect(pasteBelongsToBox({ ...base, inScope: false })).toBe(false)
  })
})

describe('imageFilesFrom', () => {
  it('keeps image file items only', () => {
    const png = file('image/png')
    const items = [
      { kind: 'string', type: 'text/plain', getAsFile: () => null },
      { kind: 'file', type: 'image/png', getAsFile: () => png },
      { kind: 'file', type: 'application/pdf', getAsFile: () => file('application/pdf') },
      { kind: 'file', type: 'image/jpeg', getAsFile: () => null }
    ]
    expect(imageFilesFrom(items)).toEqual([png])
  })
  it('is empty for a text-only clipboard', () => {
    expect(imageFilesFrom([{ kind: 'string', type: 'text/plain', getAsFile: () => null }])).toEqual([])
  })
})
