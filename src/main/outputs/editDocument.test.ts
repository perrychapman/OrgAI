import { describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'
import { EDIT_DOCUMENT_OPERATIONS_MAX } from '@shared/types'
import { EditRefusal } from './editCommon'
import { EDIT_SENTENCES, checkEditablePackage, checkOperations, editFormatOf, editOfficeBuffer, readsBackDefault } from './editDocument'
import { renderProduced } from './writers'

const noImages = { read: (): Buffer => { throw new Error('no images') } }
const docx = (): Promise<Buffer> => renderProduced({ kind: 'docx', title: 'm', content: '# A\n\nB' })

describe('editFormatOf', () => {
  it('takes .xlsx, .docx and .pptx in any case and names macro, legacy and other files', () => {
    expect(editFormatOf('a/B.XLSX')).toBe('xlsx')
    expect(editFormatOf('c.docx')).toBe('docx')
    expect(editFormatOf('d.pptx')).toBe('pptx')
    for (const p of ['x.xlsm', 'x.docm', 'x.pptm', 'x.xlsb', 'x.potm']) expect(editFormatOf(p)).toEqual({ refused: EDIT_SENTENCES.macroName })
    for (const p of ['x.xls', 'x.doc', 'x.ppt']) expect(editFormatOf(p)).toEqual({ refused: EDIT_SENTENCES.legacyName })
    for (const p of ['x.txt', 'x', 'x.docx.exe', 'x.odt']) expect(editFormatOf(p)).toEqual({ refused: EDIT_SENTENCES.otherName })
  })
})

describe('checkOperations', () => {
  it('needs 1..max objects whose op belongs to the format', () => {
    expect(() => checkOperations([], 'docx')).toThrow(EDIT_SENTENCES.noOps)
    expect(() => checkOperations('x', 'docx')).toThrow(EDIT_SENTENCES.noOps)
    expect(() => checkOperations(Array.from({ length: EDIT_DOCUMENT_OPERATIONS_MAX + 1 }, () => ({ op: 'append_markdown' })), 'docx')).toThrow(EDIT_SENTENCES.tooManyOps)
    expect(() => checkOperations([null], 'docx')).toThrow('Operation 1 must be an object')
    expect(() => checkOperations([{ op: 'set_cells' }], 'docx')).toThrow('operation 1 (set_cells) does not apply to a Word document')
    expect(() => checkOperations([{ op: 'rm -rf' }], 'pptx')).toThrow('Operation 1 has an unknown "op". A PowerPoint deck takes: replace_text, append_slides, delete_slide, set_notes.')
    expect(checkOperations([{ op: 'replace_text', find: 'a', replace: 'b' }], 'pptx')).toHaveLength(1)
  })
})

describe('checkEditablePackage', () => {
  it('refuses empty, oversized, OLE and non-zip bytes, and a strict or template main part', async () => {
    await expect(checkEditablePackage(Buffer.alloc(0), 'docx')).rejects.toThrow(EDIT_SENTENCES.empty)
    await expect(checkEditablePackage(Buffer.alloc(41 * 1024 * 1024), 'docx')).rejects.toThrow(EDIT_SENTENCES.tooLarge)
    await expect(checkEditablePackage(Buffer.from('d0cf11e0a1b11ae10000', 'hex'), 'xlsx')).rejects.toThrow(EDIT_SENTENCES.ole)
    await expect(checkEditablePackage(Buffer.from('hello'), 'pptx')).rejects.toThrow('named like a PowerPoint deck')
    const z = await JSZip.loadAsync(await docx())
    const ct = (await z.file('[Content_Types].xml')!.async('string')).replace('wordprocessingml.document.main+xml', 'wordprocessingml.template.main+xml')
    z.file('[Content_Types].xml', ct)
    await expect(checkEditablePackage(await z.generateAsync({ type: 'nodebuffer' }), 'docx')).rejects.toThrow('This file is not a Word document that OrgAI can edit')
    await expect(checkEditablePackage(await docx(), 'docx')).resolves.toBeUndefined()
  })
})

describe('editOfficeBuffer', () => {
  it('dispatches by format, and refuses a result that does not read back or is too large', async () => {
    const buf = await docx()
    const editDocx = vi.fn(async () => ({ buffer: Buffer.from('not a zip'), summary: ['s'], notes: [] }))
    await expect(editOfficeBuffer(buf, 'docx', [{ op: 'append_markdown', markdown: 'x' }], noImages, { editDocx })).rejects.toThrow(EDIT_SENTENCES.readBack)
    expect(editDocx).toHaveBeenCalledOnce()
    const big = vi.fn(async () => ({ buffer: Buffer.alloc(51 * 1024 * 1024), summary: [], notes: [] }))
    await expect(editOfficeBuffer(buf, 'docx', [{ op: 'append_markdown', markdown: 'x' }], noImages, { editDocx: big })).rejects.toThrow(EDIT_SENTENCES.resultTooLarge)
    const ok = await editOfficeBuffer(buf, 'docx', [{ op: 'append_markdown', markdown: 'Added.' }], noImages)
    expect(ok.summary.length).toBeGreaterThan(0)
    const err = await editOfficeBuffer(buf, 'docx', [{ op: 'set_cells' }], noImages).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(EditRefusal)
  })
})

// readsBackDefault is exported so produce_output's template path reads its result back through the same previews.
describe('readsBackDefault', () => {
  it('reads each real format back and refuses bytes that are not a package of the format', async () => {
    expect(await readsBackDefault(await docx(), 'docx')).toBe(true)
    const x = await renderProduced({ kind: 'xlsx', title: 't', content: { sheets: [{ name: 'S', rows: [['a']] }] } })
    expect(await readsBackDefault(x, 'xlsx')).toBe(true)
    expect(await readsBackDefault(Buffer.from('not a zip'), 'docx')).toBe(false)
    expect(await readsBackDefault(x, 'docx')).toBe(false)
  })
})
