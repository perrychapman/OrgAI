import { PDFiumLibrary } from '@hyzyla/pdfium'
import wasmUrl from '@hyzyla/pdfium/pdfium.wasm?url'
import { OUTPUT_PREVIEW_PDF_MAX_BYTES } from '@shared/types'
import { limitPdfium, PDF_PAGE_TEXT_LIMIT, rasterSize } from './pdfLimits'

// A fresh disposable worker for each page. Only local packaged code and
// validated bytes enter it. No document links, form events or HTML leave it.
self.onmessage = async ({ data }: MessageEvent<{ base64: string; page: number }>) => {
  self.onmessage = null
  try {
    if (!Number.isSafeInteger(data.page) || data.page < 1 || typeof data.base64 !== 'string' ||
        data.base64.length > Math.ceil(OUTPUT_PREVIEW_PDF_MAX_BYTES / 3) * 4) throw new Error()
    const binary = await (await fetch(wasmUrl)).arrayBuffer()
    const lib = await PDFiumLibrary.init({ wasmBinary: limitPdfium(new Uint8Array(binary)) })
    const decoded = atob(data.base64)
    if (decoded.length > OUTPUT_PREVIEW_PDF_MAX_BYTES) throw new Error()
    const doc = await lib.loadDocument(Uint8Array.from(decoded, ch => ch.charCodeAt(0)))
    const count = doc.getPageCount()
    if (data.page < 1 || data.page > count) throw new Error()
    const page = doc.getPage(data.page - 1)
    const { originalWidth, originalHeight } = page.getOriginalSize()
    const size = rasterSize(originalWidth, originalHeight)
    const bitmap = await page.render({ ...size, render: 'bitmap', colorSpace: 'RGBA' })
    const pixels = new Uint8ClampedArray(bitmap.data)
    let text: string | null = null
    try {
      text = page.getText().slice(0, PDF_PAGE_TEXT_LIMIT)
    } catch {
      // A damaged text layer should not hide the successfully rendered page.
    }
    self.postMessage({ count, text, ...size, pixels }, { transfer: [pixels.buffer] })
  } catch {
    self.postMessage(null)
  }
}
