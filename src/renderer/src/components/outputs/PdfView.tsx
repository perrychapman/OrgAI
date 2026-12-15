import { useEffect, useRef, useState, type ReactElement } from 'react'
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react'
import { validPdfPage, PDF_PAGE_TEXT_LIMIT } from '../../lib/pdfLimits'
import PdfWorker from '../../lib/pdf.worker?worker'
import { Button } from '../ui/Button'

export default function PdfView({ base64, title }: { base64: string; title: string }): ReactElement {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [page, setPage] = useState(1)
  const [count, setCount] = useState(0)
  const [text, setText] = useState('')
  const [showText, setShowText] = useState(false)
  const [zoom, setZoom] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => {
    let worker: Worker | undefined
    let timer: number
    function stop(): void {
      window.clearTimeout(timer)
      worker?.terminate()
    }
    function fail(): void {
      stop()
      setStatus('failed')
    }
    try {
      worker = new PdfWorker()
      timer = window.setTimeout(fail, 12000)
      worker.onerror = fail
      worker.onmessage = ({ data }) => {
        stop()
        const el = canvas.current
        const ctx = el?.getContext('2d')
        if (!el || !ctx || !validPdfPage(data, page)) return fail()
        try {
          el.width = data.width
          el.height = data.height
          ctx.putImageData(new ImageData(data.pixels, data.width, data.height), 0, 0)
          el.parentElement?.scrollTo(0, 0)
          setText(data.text ?? 'Could not extract text from this page.')
          setCount(data.count)
          setStatus('ready')
        } catch {
          fail()
        }
      }
      worker.postMessage({ base64, page })
    } catch {
      fail()
    }
    return stop
  }, [base64, page])

  function go(next: number): void {
    setStatus('loading')
    setPage(next)
  }
  const busy = status === 'loading'
  return (
    <>
      <div className="output-pdf-tools">
        <Button size="sm" children={null} icon={ChevronLeft} ariaLabel="Previous page" testId="pdf-previous" inert={busy || page <= 1} onClick={() => go(page - 1)} />
        <span role="status">{busy ? 'Loading page…' : status === 'failed' ? 'Could not preview this PDF page.' : `Page ${page} of ${count}`}</span>
        <Button size="sm" children={null} icon={ChevronRight} ariaLabel="Next page" testId="pdf-next" inert={busy || page >= count} onClick={() => go(page + 1)} />
        <Button size="sm" children={null} icon={zoom ? ZoomOut : ZoomIn} ariaLabel={zoom ? 'Fit width' : 'Zoom in'} inert={showText || status !== 'ready'} onClick={() => setZoom(!zoom)} />
        <Button size="sm" pressed={showText} testId="pdf-text" inert={status !== 'ready'} onClick={() => setShowText(!showText)}>Text</Button>
      </div>
      <div className="output-pdf-scroll" data-zoomed={zoom || undefined} tabIndex={0} role="region" aria-label="PDF preview">
        <canvas ref={canvas} data-testid="pdf-page" role="img" aria-label={`${title}, page ${page}`} hidden={showText || status !== 'ready'} />
        {status === 'ready' && <div className={showText ? 'output-pdf-text' : 'sr-only'} data-testid="pdf-content">
          {text.trim() || 'No embedded text is available on this page.'}
          {text.length === PDF_PAGE_TEXT_LIMIT && <p>Showing the first 100,000 characters.</p>}
        </div>}
      </div>
    </>
  )
}
