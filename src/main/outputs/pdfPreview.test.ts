import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OUTPUT_PREVIEW_PDF_MAX_BYTES, RPC_CONTROL_RESPONSE_MAX_BYTES } from '@shared/types'
import { expect, it, onTestFinished } from 'vitest'
import { previewPdfFile } from './pdfPreview'
import { pdfFixture } from './pdfTestFixture'

it('hands canonical base64 to the viewer and rejects wrong, unterminated, oversized or linked files', () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-pdf-')))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'test.pdf')
  const bytes = pdfFixture()
  writeFileSync(file, bytes)
  expect(previewPdfFile(file)).toEqual({ kind: 'pdf', base64: bytes.toString('base64') })
  expect(previewPdfFile(file, { dev: -1, ino: -1 }).kind).toBe('none')
  linkSync(file, join(dir, 'alias.pdf'))
  expect(previewPdfFile(file).kind).toBe('none')
  writeFileSync(file, 'wrong format\n%%EOF\n')
  rmSync(join(dir, 'alias.pdf'))
  expect(previewPdfFile(file).kind).toBe('none')
  writeFileSync(file, bytes.subarray(0, -6))
  expect(previewPdfFile(file).kind).toBe('none')
  truncateSync(file, OUTPUT_PREVIEW_PDF_MAX_BYTES + 1)
  expect(previewPdfFile(file)).toMatchObject({ kind: 'none', reason: expect.stringContaining('10 MB') })
})

it('fits the encoded bytes and JSON envelope in a host control response', () => {
  expect(JSON.stringify({ id: 'request', ok: true, result: { kind: 'pdf', base64: Buffer.alloc(OUTPUT_PREVIEW_PDF_MAX_BYTES).toString('base64') } }).length)
    .toBeLessThan(RPC_CONTROL_RESPONSE_MAX_BYTES)
})

it('refuses a PDF behind a parent junction or symlink', () => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-pdf-link-')))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const target = join(dir, 'target')
  mkdirSync(target)
  writeFileSync(join(target, 'test.pdf'), pdfFixture())
  const link = join(dir, 'link')
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
  expect(previewPdfFile(join(link, 'test.pdf')).kind).toBe('none')
})
