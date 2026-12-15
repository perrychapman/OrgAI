import { useEffect, useRef, useState } from 'react'
import { Button } from '../ui/Button'
import { PreviewBar } from './PreviewBar'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

const MAX_BYTES = 10 * 1024 * 1024
const MAX_PAGES = 500
const MAX_PIXELS = 16_000_000

/** Render untrusted PDF data to a bounded canvas without document actions. */
export default function PdfView({ base64, title }: { base64: string; title: string }): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null)
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  useEffect(() => {
    let disposed = false
    let task: ReturnType<typeof pdfjs.getDocument> | undefined
    let worker: Worker | undefined
    let pdfWorker: pdfjs.PDFWorker | undefined
    setDoc(null)
    setPage(1)
    setError('')
    try {
      if (base64.length > Math.ceil(MAX_BYTES / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) throw new Error('invalid')
      const raw = atob(base64)
      if (!raw.length || raw.length > MAX_BYTES) throw new Error('invalid')
      const data = Uint8Array.from(raw, (c) => c.charCodeAt(0))
      worker = new Worker(workerUrl, { type: 'module' })
      pdfWorker = new pdfjs.PDFWorker({ port: worker })
      task = pdfjs.getDocument({ data, worker: pdfWorker, isEvalSupported: false, enableXfa: false, useWasm: false, useSystemFonts: false, useWorkerFetch: false, disableFontFace: true, stopAtErrors: true })
      task.promise.then((result) => { if (!disposed) setDoc(result) }).catch(() => { if (!disposed) setError('This PDF could not be opened.') })
    } catch { setError('This PDF could not be opened.') }
    return () => { disposed = true; void task?.destroy(); pdfWorker?.destroy(); worker?.terminate() }
  }, [base64])

  useEffect(() => {
    if (!doc || !canvas.current) return
    let cancelled = false
    let render: ReturnType<pdfjs.PDFPageProxy['render']> | undefined
    const target = canvas.current
    void doc.getPage(page).then(async (pdfPage) => {
      if (cancelled) return
      const initial = pdfPage.getViewport({ scale: 1 })
      const scale = Math.min(1.5, Math.sqrt(MAX_PIXELS / (initial.width * initial.height)), 4096 / initial.width, 4096 / initial.height)
      const viewport = pdfPage.getViewport({ scale })
      target.width = Math.ceil(viewport.width)
      target.height = Math.ceil(viewport.height)
      const context = target.getContext('2d')
      if (!context) throw new Error('canvas unavailable')
      render = pdfPage.render({ canvas: target, canvasContext: context, viewport })
      await render.promise
      pdfPage.cleanup()
    }).catch(() => { if (!cancelled) setError('This page could not be displayed.') })
    return () => { cancelled = true; render?.cancel(); target.width = 0; target.height = 0 }
  }, [doc, page])

  const count = Math.min(doc?.numPages ?? 0, MAX_PAGES)
  return <div data-testid="output-pdf">
    {doc && <PreviewBar label="PDF controls">
      <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>Previous page</Button>
      <span role="status">{page} of {count}</span>
      <Button size="sm" variant="secondary" disabled={page >= count} onClick={() => setPage((n) => n + 1)}>Next page</Button>
    </PreviewBar>}
    {error && <p role="alert">{error}</p>}
    {!doc && !error && <p role="status">Loading PDF…</p>}
    <canvas ref={canvas} aria-label={`${title}, page ${page} of ${count}`} style={{ maxWidth: '100%', height: 'auto' }} />
  </div>
}
