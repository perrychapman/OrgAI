import { lstatSync } from 'node:fs'
import { parse, resolve, sep } from 'node:path'
import { OUTPUT_PREVIEW_PDF_MAX_BYTES, type OutputPreview } from '@shared/types'
import { isNetworkPath } from '../quick/scratch'
import { readRegularCapped } from './paths'
import { sha256 } from './versions'

interface PdfSource {
  dev: number
  ino: number
  digest?: string
}

/** Walk canonical local paths one level at a time so a replaced parent link is refused before traversal. */
export function checkPdfPath(path: string): ReturnType<typeof lstatSync> {
  const absolute = resolve(path)
  if (isNetworkPath(path) || isNetworkPath(absolute)) throw new Error('Network and device paths are not accepted.')
  const root = parse(absolute).root
  const segments = absolute.slice(root.length).split(sep)
  let cursor = root
  for (const component of segments.slice(0, -1)) {
    cursor = resolve(cursor, component)
    if (!lstatSync(cursor).isDirectory()) throw new Error('A folder containing the PDF is missing or is a link.')
  }
  const stat = lstatSync(absolute)
  if (!stat.isFile()) throw new Error('That PDF is not a regular file.')
  return stat
}

/** Check the PDF envelope in main. The renderer's worker is responsible for parsing PDF objects. */
export function previewPdfFile(path: string, expected?: PdfSource): OutputPreview {
  try {
    const st = checkPdfPath(path)
    if (st.size > OUTPUT_PREVIEW_PDF_MAX_BYTES) return { kind: 'none', reason: 'This PDF is larger than 10 MB. Open it in your PDF app.' }
    const bytes = readRegularCapped(path, OUTPUT_PREVIEW_PDF_MAX_BYTES, expected ?? st)
    if (expected?.digest && sha256(bytes) !== expected.digest) return { kind: 'none', reason: 'That PDF version has changed. Refresh the file and try again.' }
    const header = bytes.toString('latin1', 0, 12)
    const tail = bytes.toString('latin1', Math.max(0, bytes.length - 1024))
    if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(header) || !/%%EOF[\x00\t\n\f\r ]*$/.test(tail)) {
      return { kind: 'none', reason: 'This file does not have a valid PDF header and end marker.' }
    }
    return { kind: 'pdf', base64: bytes.toString('base64') }
  } catch {
    return { kind: 'none', reason: 'OrgAI could not read this PDF. Open it in your PDF app.' }
  }
}
