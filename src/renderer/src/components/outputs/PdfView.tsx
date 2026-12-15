import { useCallback, useEffect, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { OUTPUT_PREVIEW_PDF_MAX_BYTES, OUTPUT_PREVIEW_PDF_PAGES_MAX } from '@shared/types'
import { Button } from '../ui/Button'
import { PreviewBar } from './PreviewBar'
import RegionLayer, { useRegionKeys } from './RegionLayer'
import InkLayer from './pane/InkLayer'
import { useOutputDetail } from './outputDetailContext'
import '../../styles/outputs-pdf.css'

const PAGE_PIXELS = 3_000_000
const IMAGE_PIXELS = 12_000_000
const NEARBY_PAGES = 4
const THUMBNAILS = 5
const PAGE_TEXT_LIMIT = 32_000
const TIMEOUT_MS = 15_000
const DEFAULT_SIZE = { width: 612, height: 792 }
type Dimensions = typeof DEFAULT_SIZE

/** Deadline for worker requests. The caller destroys the worker when the deadline expires. */
async function within<T>(request: Promise<T>, fail: () => void, signal: AbortSignal): Promise<T> {
  let timer: number | undefined
  let cancel: (() => void) | undefined
  try {
    return await Promise.race([
      request,
      new Promise<never>((_resolve, reject) => {
        cancel = () => reject(new Error('PDF request cancelled'))
        if (signal.aborted) {
          cancel()
          return
        }
        signal.addEventListener('abort', cancel, { once: true })
        timer = window.setTimeout(() => {
          fail()
          reject(new Error('PDF operation timed out'))
        }, TIMEOUT_MS)
      })
    ])
  } finally {
    window.clearTimeout(timer)
    if (cancel) signal.removeEventListener('abort', cancel)
  }
}

async function readPage(page: pdfjs.PDFPageProxy, signal: AbortSignal): Promise<{ text: string; partial: boolean }> {
  if (signal.aborted) return { text: '', partial: true }
  const reader = page.streamTextContent().getReader()
  const cancel = (): void => { void reader.cancel().catch(() => undefined) }
  signal.addEventListener('abort', cancel, { once: true })
  let text = ''
  try {
    while (text.length < PAGE_TEXT_LIMIT && !signal.aborted) {
      const part = await reader.read()
      if (part.done) break
      for (const item of part.value.items) {
        if (text.length >= PAGE_TEXT_LIMIT) break
        if ('str' in item) text += item.str.slice(0, PAGE_TEXT_LIMIT - text.length) + ' '
      }
    }
    return { text, partial: signal.aborted || text.length >= PAGE_TEXT_LIMIT }
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
  }
}

function PageCanvas({ doc, page, fail, ready, thumbnail = false }: {
  doc: pdfjs.PDFDocumentProxy
  page: number
  fail(): void
  ready?(size: Dimensions | null): void
  thumbnail?: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const onReady = useRef(ready)
  onReady.current = ready
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let disposed = false
    const abort = new AbortController()
    let task: ReturnType<pdfjs.PDFPageProxy['render']> | undefined
    let source: pdfjs.PDFPageProxy | undefined
    void (async () => {
      try {
        source = await within(doc.getPage(page), fail, abort.signal)
        if (disposed) return
        const { width, height } = source.getViewport({ scale: 1 })
        if (!(width > 0 && height > 0 && Number.isFinite(width * height))) return
        const edge = thumbnail ? 120 : 2600
        const pixels = thumbnail ? 14_400 : PAGE_PIXELS
        const scale = Math.min(2, Math.sqrt(pixels / (width * height)), edge / width, edge / height)
        const viewport = source.getViewport({ scale })
        canvas.width = Math.max(1, Math.floor(viewport.width))
        canvas.height = Math.max(1, Math.floor(viewport.height))
        const canvasContext = canvas.getContext('2d', { alpha: false })
        if (!canvasContext) return
        task = source.render({ canvas, canvasContext, viewport })
        await within(task.promise, fail, abort.signal)
        if (!disposed) {
          canvas.dataset.rendered = 'true'
          onReady.current?.({ width, height })
        }
      } catch {
        if (!disposed) canvas.dataset.error = 'true'
      } finally {
        source?.cleanup()
      }
    })()
    return () => {
      disposed = true
      abort.abort()
      task?.cancel()
      canvas.width = 0
      canvas.height = 0
      onReady.current?.(null)
    }
  }, [doc, page, fail, thumbnail])
  return <canvas ref={ref} aria-hidden="true" />
}

function PdfPage({ doc, page, live, active, zoom, title, fail, text, failedText }: {
  doc: pdfjs.PDFDocumentProxy
  page: number
  live: boolean
  active: boolean
  zoom: number | null
  title: string
  fail(): void
  text: string
  failedText: boolean
}) {
  const [size, setSize] = useState(DEFAULT_SIZE)
  const [ready, setReady] = useState(false)
  const keys = useRegionKeys({ page })
  return (
    <section className="output-pdf-page" data-pdf-page={page} data-rendered={live && ready || undefined}
      style={{ width: zoom === null ? undefined : Math.max(1, Math.min(3600, size.width * zoom)), aspectRatio: Math.max(1 / 32, Math.min(32, size.width / size.height)) }}
      role="region" aria-label={`${title}, page ${page}`} tabIndex={active ? 0 : -1}
      onKeyDown={(event) => { if (ready) keys(event, { x: 0, y: 0, w: 1, h: 1 }) }}>
      {live && <PageCanvas doc={doc} page={page} fail={fail} ready={(dimensions) => {
        if (dimensions) setSize(dimensions)
        setReady(dimensions !== null)
      }} />}
      {active && failedText && <span className="sr-only">Text is unavailable on this page.</span>}
      {active && text && <span className="sr-only">{text}</span>}
      {live && ready && <>
        <RegionLayer page={page} naturalW={size.width} naturalH={size.height} />
        <InkLayer page={page} naturalW={size.width} naturalH={size.height} />
      </>}
    </section>
  )
}

export default function PdfView({ base64, title }: { base64: string; title: string }) {
  const scroller = useRef<HTMLDivElement>(null)
  const explicitPage = useRef<{ number: number; scrollTop: number } | null>(null)
  const deadline = useRef<(() => void) | null>(null)
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null)
  const [page, setPage] = useState(1)
  const [visible, setVisible] = useState<Set<number>>(() => new Set([1]))
  const [zoom, setZoom] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [find, setFind] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<number[]>([])
  const [finding, setFinding] = useState(false)
  const [partialFind, setPartialFind] = useState(false)
  const [pages, setPages] = useState(false)
  const [text, setText] = useState('')
  const [failedText, setFailedText] = useState(false)
  const detail = useOutputDetail()
  const fail = useCallback(() => deadline.current?.(), [])

  useEffect(() => {
    let disposed = false
    const abort = new AbortController()
    let task: ReturnType<typeof pdfjs.getDocument> | undefined
    let worker: Worker | undefined
    let pdfWorker: pdfjs.PDFWorker | undefined
    let killed = false
    const kill = (): void => {
      if (killed) return
      killed = true
      worker?.terminate()
      pdfWorker?.destroy()
    }
    const failed = (): void => {
      if (disposed) return
      setError('This PDF could not be displayed.')
      setDoc(null)
      kill()
    }
    deadline.current = failed
    setDoc(null)
    setPage(1)
    setVisible(new Set([1]))
    explicitPage.current = null
    setError('')
    try {
      const maxChars = Math.ceil(OUTPUT_PREVIEW_PDF_MAX_BYTES / 3) * 4
      if (base64.length > maxChars || base64.length % 4 || /[^A-Za-z0-9+/=]/.test(base64)) throw new Error('invalid')
      const raw = atob(base64)
      if (!raw.length || raw.length > OUTPUT_PREVIEW_PDF_MAX_BYTES) throw new Error('invalid')
      worker = new Worker(workerUrl, { type: 'module' })
      worker.addEventListener('error', failed)
      pdfWorker = pdfjs.PDFWorker.create({ port: worker })
      task = pdfjs.getDocument({
        data: Uint8Array.from(raw, (character) => character.charCodeAt(0)),
        worker: pdfWorker, enableXfa: false, useWasm: false, useSystemFonts: false,
        useWorkerFetch: false, disableFontFace: true, stopAtErrors: true,
        maxImageSize: IMAGE_PIXELS, canvasMaxAreaInBytes: IMAGE_PIXELS * 4
      })
      void within(task.promise, failed, abort.signal).then((loaded) => {
        if (!disposed && !killed) setDoc(loaded)
      }, failed)
    } catch {
      failed()
    }
    return () => {
      disposed = true
      abort.abort()
      deadline.current = null
      worker?.removeEventListener('error', failed)
      if (!task || killed) {
        kill()
        return
      }
      const timer = window.setTimeout(kill, 250)
      const finish = (): void => { window.clearTimeout(timer); kill() }
      void task.destroy().then(finish, finish)
    }
  }, [base64])

  const count = Math.min(doc?.numPages ?? 0, OUTPUT_PREVIEW_PDF_PAGES_MAX)
  useEffect(() => {
    const root = scroller.current
    if (!root || !count) return
    const near = new Map<number, number>()
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const number = Number(entry.target.getAttribute('data-pdf-page'))
        if (entry.isIntersecting) near.set(number, Math.abs(entry.boundingClientRect.top - (entry.rootBounds?.top ?? 0)))
        else near.delete(number)
      }
      setVisible(new Set([...near].sort((a, b) => a[1] - b[1]).slice(0, NEARBY_PAGES).map(([number]) => number)))
    }, { root, rootMargin: '25% 0px' })
    root.querySelectorAll('[data-pdf-page]').forEach((element) => observer.observe(element))
    return () => observer.disconnect()
  }, [count])

  useEffect(() => {
    if (!doc || !count) return
    const abort = new AbortController()
    setText('')
    setFailedText(false)
    void within(doc.getPage(page).then((source) => readPage(source, abort.signal)), fail, abort.signal).then((value) => {
      if (!abort.signal.aborted) setText(value.text)
    }, () => { if (!abort.signal.aborted) setFailedText(true) })
    return () => abort.abort()
  }, [doc, page, count, fail])

  useEffect(() => {
    const needle = query.trim().toLowerCase()
    setHits([])
    setFinding(false)
    setPartialFind(false)
    if (!doc || !needle || !find) return
    const abort = new AbortController()
    const timer = window.setTimeout(() => {
      setFinding(true)
      void (async () => {
        const matches: number[] = []
        let partial = doc.numPages > count
        for (let number = 1; number <= count && !abort.signal.aborted; number++) {
          try {
            const value = await within(doc.getPage(number).then((source) => readPage(source, abort.signal)), fail, abort.signal)
            if (value.text.toLowerCase().includes(needle)) matches.push(number)
            partial ||= value.partial
          } catch {
            if (abort.signal.aborted) return
            partial = true
          }
        }
        if (!abort.signal.aborted) {
          setHits(matches)
          setPartialFind(partial)
          setFinding(false)
        }
      })()
    }, 250)
    return () => { window.clearTimeout(timer); abort.abort() }
  }, [doc, count, find, query, fail])

  const scrollTo = useCallback((next: number): void => {
    const root = scroller.current
    const target = root?.children[next - 1] as HTMLElement | undefined
    if (!root || !target) return
    root.scrollTop = target.offsetTop - 12
    explicitPage.current = { number: next, scrollTop: root.scrollTop }
    setPage(next)
  }, [])
  const go = async (next: number): Promise<void> => {
    if (next < 1 || next > count || (detail && !(await detail.guard()))) return
    scrollTo(next)
  }
  const selected = detail?.notes?.find((note) => note.id === detail.shownNote && note.version === detail.version)?.anchor
  const selectedPage = selected && 'page' in selected ? selected.page : undefined
  useEffect(() => {
    if (selectedPage && Number.isInteger(selectedPage) && selectedPage > 0 && selectedPage <= count && !detail?.draft) scrollTo(selectedPage)
  }, [selectedPage, count, detail?.draft, scrollTo])

  const startThumb = Math.max(1, Math.min(page - 2, count - THUMBNAILS + 1))
  return (
    <div className="output-pdf" data-testid="output-pdf" data-page={doc ? page : undefined}>
      {doc && <PreviewBar label="PDF controls" testId="output-pv-bar"
        extras={<><Button size="sm" pressed={pages} onClick={() => setPages(!pages)}>Pages</Button><Button size="sm" pressed={find} onClick={() => setFind(!find)}>Find</Button></>}
        end={<><Button size="sm" ariaLabel="Zoom out" onClick={() => setZoom((n) => Math.max(0.3, (n ?? 1) - 0.25))}>−</Button><span>{zoom === null ? 'Fit' : `${Math.round(zoom * 100)}%`}</span><Button size="sm" ariaLabel="Zoom in" onClick={() => setZoom((n) => Math.min(3, (n ?? 1) + 0.25))}>+</Button><Button size="sm" onClick={() => setZoom(null)}>Fit</Button></>}>
        <Button size="sm" ariaLabel="Previous page" disabled={page <= 1} onClick={() => void go(page - 1)}>‹</Button>
        <span role="status">{page} of {count}</span>
        <Button size="sm" ariaLabel="Next page" disabled={page >= count} onClick={() => void go(page + 1)}>›</Button>
      </PreviewBar>}
      {error && <p role="alert">{error}</p>}
      {!doc && !error && <p role="status">Loading PDF…</p>}
      {doc && doc.numPages > count && <p className="output-preview-note">Showing the first {count} pages.</p>}
      {doc && pages && <div className="output-pdf-thumbnails">
        <label>Page <select aria-label="PDF page" value={page} onChange={(e) => void go(Number(e.target.value))}>{Array.from({ length: count }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
        {Array.from({ length: Math.min(THUMBNAILS, count) }, (_, i) => startThumb + i).map((number) =>
          <button type="button" key={number} aria-label={`Page ${number}`} aria-current={number === page || undefined} onClick={() => void go(number)}>
            <PageCanvas doc={doc} page={number} fail={fail} thumbnail /><span>{number}</span>
          </button>
        )}
      </div>}
      {find && <div className="output-pdf-find">
        <label>Find in PDF <input value={query} onChange={(e) => setQuery(e.target.value)} maxLength={300} /></label>
        <span role="status">{finding ? 'Searching…' : query.trim() ? `${hits.length} matching pages${partialFind ? ' · Partial results' : ''}` : ''}</span>
        <Button size="sm" disabled={!hits.length} onClick={() => void go(hits.find((number) => number > page) ?? hits[0])}>Next match</Button>
      </div>}
      <div className="output-pdf-scroll" ref={scroller} onScroll={(e) => {
        const root = e.currentTarget
        const target = explicitPage.current
        const atEnd = root.scrollTop >= root.scrollHeight - root.clientHeight - 2
        if (target && (Math.abs(target.scrollTop - root.scrollTop) <= 2 || (target.number === count && atEnd))) {
          setPage(target.number)
          return
        }
        explicitPage.current = null
        const line = root.scrollTop + 16
        let low = 0
        let high = root.children.length - 1
        while (low < high) {
          const middle = Math.floor((low + high + 1) / 2)
          if ((root.children[middle] as HTMLElement).offsetTop <= line) low = middle
          else high = middle - 1
        }
        if (root.children.length) setPage(low + 1)
      }}>
        {doc && Array.from({ length: count }, (_, i) => {
          const number = i + 1
          return <PdfPage key={number} doc={doc} page={number} live={visible.has(number) || page === number}
            active={page === number} zoom={zoom} title={title} fail={fail} text={text} failedText={failedText} />
        })}
      </div>
    </div>
  )
}
