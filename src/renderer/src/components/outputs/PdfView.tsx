import { useEffect, useRef, useState } from 'react'
import { Button } from '../ui/Button'
import { PreviewBar } from './PreviewBar'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import RegionLayer, { useRegionKeys } from './RegionLayer'
import InkLayer from './pane/InkLayer'
import { useOutputDetail } from './outputDetailContext'
import '../../styles/outputs-pdf.css'

const MAX_BYTES = 10 * 1024 * 1024
const MAX_PAGES = 500
const MAX_PIXELS = 16_000_000

/** Render untrusted PDF data to a bounded canvas without document actions. */
export default function PdfView({ base64, title }: { base64: string; title: string }): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null)
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [rendered, setRendered] = useState<{ page: number; width: number; height: number } | null>(null)
  const [find, setFind] = useState(false)
  const [query, setQuery] = useState('')
  const [text, setText] = useState('')
  const [pages, setPages] = useState(false)
  const detail = useOutputDetail()
  const keys = useRegionKeys({ page })
  useEffect(() => {
    let disposed = false
    let task: ReturnType<typeof pdfjs.getDocument> | undefined
    let worker: Worker | undefined
    let pdfWorker: pdfjs.PDFWorker | undefined
    setDoc(null)
    setPage(1)
    setError('')
    try {
      if (base64.length > Math.ceil(MAX_BYTES / 3) * 4 || base64.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(base64)) throw new Error('invalid')
      const raw = atob(base64)
      if (!raw.length || raw.length > MAX_BYTES) throw new Error('invalid')
      const data = Uint8Array.from(raw, (c) => c.charCodeAt(0))
      worker = new Worker(workerUrl, { type: 'module' })
      worker.addEventListener('error', () => { if (!disposed) setError('This PDF could not be opened.') })
      pdfWorker = pdfjs.PDFWorker.create({ port: worker })
      task = pdfjs.getDocument({ data, worker: pdfWorker, enableXfa: false, useWasm: false, useSystemFonts: false, useWorkerFetch: false, disableFontFace: true, stopAtErrors: true, maxImageSize: MAX_PIXELS, canvasMaxAreaInBytes: MAX_PIXELS * 4 })
      task.promise.then((result) => { if (!disposed) setDoc(result) }).catch(() => { if (!disposed) setError('This PDF could not be opened.') })
    } catch { setError('This PDF could not be opened.') }
    return () => {
      disposed = true
      const disposeWorker = (): void => { pdfWorker?.destroy(); worker?.terminate() }
      if (task) void task.destroy().then(disposeWorker, disposeWorker)
      else disposeWorker()
    }
  }, [base64])

  useEffect(() => {
    if (!doc || !canvas.current) return
    let cancelled = false
    let render: ReturnType<pdfjs.PDFPageProxy['render']> | undefined
    const target = canvas.current
    setRendered(null)
    setText('')
    setError('')
    void doc.getPage(page).then(async (pdfPage) => {
      if (cancelled) return
      const initial = pdfPage.getViewport({ scale: 1 })
      if (!(initial.width > 0 && initial.height > 0 && Number.isFinite(initial.width * initial.height))) throw new Error('invalid page')
      const scale = Math.min(1.5, Math.sqrt(MAX_PIXELS / (initial.width * initial.height)), 4096 / initial.width, 4096 / initial.height)
      const viewport = pdfPage.getViewport({ scale })
      target.width = Math.ceil(viewport.width)
      target.height = Math.ceil(viewport.height)
      const context = target.getContext('2d')
      if (!context) throw new Error('canvas unavailable')
      render = pdfPage.render({ canvas: target, canvasContext: context, viewport })
      try {
        await render.promise
        if (cancelled) return
        setRendered({ page, width: initial.width, height: initial.height })
        const content = await pdfPage.getTextContent()
        if (cancelled) return
        let plain = ''
        for (const item of content.items) {
          if ('str' in item) plain += item.str.slice(0, 64_000 - plain.length) + ' '
          if (plain.length >= 64_000) break
        }
        setText(plain)
      } finally {
        pdfPage.cleanup()
      }
    }).catch(() => { if (!cancelled) setError('This page could not be displayed.') })
    return () => { cancelled = true; render?.cancel(); target.width = 0; target.height = 0 }
  }, [doc, page])

  const count = Math.min(doc?.numPages ?? 0, MAX_PAGES)
  const go = async (next: number): Promise<void> => {
    if (next === page || next < 1 || next > count || (detail && !(await detail.guard()))) return
    setPage(next)
  }
  const selected = detail?.notes?.find((note) => note.id === detail.shownNote)?.anchor
  const selectedPage = selected && 'page' in selected && typeof selected.page === 'number' ? selected.page : null
  useEffect(() => {
    if (selectedPage && Number.isInteger(selectedPage) && selectedPage > 0 && selectedPage <= count && !detail?.draft) setPage(selectedPage)
  }, [selectedPage, count, detail?.draft])
  const current = rendered?.page === page ? rendered : null
  const result = query.trim() ? (text.toLowerCase().includes(query.trim().toLowerCase()) ? 'Match on this page' : 'No match on this page') : ''
  return (
    <div className="output-pdf" data-testid="output-pdf" data-page={current?.page}>
      {doc && <PreviewBar label="PDF controls" testId="output-pv-bar"
        extras={<><Button size="sm" pressed={pages} onClick={() => setPages(!pages)}>Pages</Button><Button size="sm" pressed={find} onClick={() => setFind(!find)}>Find</Button></>}
        end={<><Button size="sm" ariaLabel="Zoom out" onClick={() => setZoom((n) => Math.max(0.25, (n ?? 1) - 0.25))}>−</Button><span>{zoom === null ? 'Fit' : `${Math.round(zoom * 100)}%`}</span><Button size="sm" ariaLabel="Zoom in" onClick={() => setZoom((n) => Math.min(3, (n ?? 1) + 0.25))}>+</Button><Button size="sm" onClick={() => setZoom(null)}>Fit</Button></>}>
        <Button size="sm" ariaLabel="Previous page" disabled={page <= 1} onClick={() => void go(page - 1)}>‹</Button>
        <span role="status">{page} of {count}</span>
        <Button size="sm" ariaLabel="Next page" disabled={page >= count} onClick={() => void go(page + 1)}>›</Button>
      </PreviewBar>}
      {error && <p role="alert">{error}</p>}
      {!current && !error && <p role="status">Loading PDF…</p>}
      {pages && <label>Page <select aria-label="PDF page" value={page} onChange={(e) => void go(Number(e.target.value))}>{Array.from({ length: count }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>}
      {find && <label>Find on this page <input value={query} onChange={(e) => setQuery(e.target.value)} maxLength={300} /><span role="status">{result}</span></label>}
      <div className="output-pdf-scroll">
        <div className="output-pdf-page" hidden={!current} tabIndex={current ? 0 : undefined} role="region" aria-label={`${title}, page ${page} of ${count}`}
          style={current && zoom !== null ? { width: current.width * zoom, maxWidth: 'none' } : undefined}
          onKeyDown={(e) => { if (current) keys(e, { x: 0, y: 0, w: 1, h: 1 }) }}>
          <canvas ref={canvas} aria-hidden="true" />
          {current && <>
            <span className="sr-only">{text}</span>
            <RegionLayer key={page} page={page} naturalW={current.width} naturalH={current.height} />
            <InkLayer key={page} page={page} naturalW={current.width} naturalH={current.height} />
          </>}
        </div>
      </div>
    </div>
  )
}
