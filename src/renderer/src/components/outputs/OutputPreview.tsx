import type { ReactElement } from 'react'
import type { CompactFileBar } from './fileSheetLayout'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { OutputPreview as OutputPreviewData, RunOutput } from '@shared/types'
import { previewCacheFor, previewKey } from '../../lib/outputs'
import { previewLook } from '../../lib/previewLook'
import { parseCsv } from '../../lib/outputPreview'
import { csvDataRows, factKey, previewFact } from '../../lib/outputViewTools'
import { rememberFact } from './outputFacts'
import { Button } from '../ui/Button'
import { OutputViewContext, PreviewStatusContext, noPreviewSentence, type OutputViewValue } from './previewStatus'
import PdfView from './PdfView'
import DocumentView from './DocumentView'
import SheetView from './SheetView'
import TextPreview from './TextPreview'
import ImagePreview from './ImagePreview'
import SlideViewer from './SlideViewer'
import SvgPreview from './SvgPreview'
import { cleanIpcError } from '../../lib/ipcError'
import '../../styles/outputs-preview.css'
import '../../styles/outputs-diagram.css'

export interface OutputPreviewProps {
  output: RunOutput
  /** The detail's heading id, for naming scroll regions. */
  labelledBy?: string
  /** Where it is shown: the detail column (default) or the Larger view dialog. */
  context?: 'detail' | 'dialog'
  /** The detail's way into the Larger view, for the diagram's Open large button. */
  onOpenLarge?: () => void
  /** The Larger view covers the whole window (dialog only). */
  full?: boolean
  onToggleFull?: () => void
  /** An older version to show (null / absent = the current one). */
  version?: number | null
  compactBar?: CompactFileBar
}

type State = { status: 'loading' } | { status: 'error' } | { status: 'ready'; key: string; preview: OutputPreviewData }

/** The in-window preview of one output, fetched on demand and cached per project. Renders nothing for a missing file. */
export default function OutputPreview({ output, context = 'detail', onOpenLarge, full, onToggleFull, version, compactBar }: OutputPreviewProps): ReactElement | null {
  const older = version ?? null
  const view = useMemo<OutputViewValue>(() => ({ context, onOpenLarge, full, onToggleFull, compactBar }), [context, onOpenLarge, full, onToggleFull, compactBar])
  const { projectId, id } = output
  const key = previewKey(output, older)
  const [response, setState] = useState<State>(() => {
    const hit = output.missing ? undefined : previewCacheFor(projectId).get(key)
    return hit ? { status: 'ready', key, preview: hit } : { status: 'loading' }
  })
  const state: State = response.status === 'ready' && response.key !== key ? { status: 'loading' } : response
  const [attempt, setAttempt] = useState(0)
  const [bodyStatus, setBodyStatus] = useState('')
  const [externalStatus, setExternalStatus] = useState('')
  const seq = useRef(0)
  const missing = output.missing === true

  useEffect(() => {
    if (missing) return
    const mine = ++seq.current
    const cache = previewCacheFor(projectId)
    const hit = attempt === 0 ? cache.get(key) : undefined
    if (hit) {
      setState({ status: 'ready', key, preview: hit })
      return
    }
    setState({ status: 'loading' })
    let p: Promise<OutputPreviewData>
    try {
      p = window.orgai.outputs.preview(older === null ? { projectId, outputId: id } : { projectId, outputId: id, version: older })
    } catch {
      setState({ status: 'error' })
      return
    }
    p.then(
      (preview) => {
        if (seq.current !== mine) return
        if (preview.kind !== 'pdf') cache.set(key, preview)
        setState({ status: 'ready', key, preview })
      },
      () => {
        if (seq.current === mine) setState({ status: 'error' })
      }
    )
    return () => {
      seq.current++
    }
  }, [projectId, id, key, attempt, missing, older, output.kind])

  // The list row's one fact (NEW-FUNCTIONALITY B5), once the current version's preview has loaded: slides, CSV rows, lines.
  const ready = state.status === 'ready' ? state.preview : null
  useEffect(() => {
    // Only a preview of this very version counts (a new version arriving leaves the old preview shown for a moment).
    if (!ready || older !== null || previewCacheFor(projectId).get(key) !== ready) return
    const csvRows = ready.kind === 'text' && output.kind === 'csv' ? parseCsv(ready.text) : null
    rememberFact(factKey(output), previewFact(ready, output.kind, csvRows && !csvRows.more ? csvDataRows(csvRows.rows) : undefined))
  }, [ready, older, output, projectId, key])

  if (missing) return null
  if (output.kind === 'pdf') {
    const open = async (): Promise<void> => {
      try {
        setExternalStatus(await window.orgai.outputs.open({ projectId, outputId: id }))
      } catch (error) {
        setExternalStatus(cleanIpcError(error, 'Could not open this PDF.'))
      }
    }
    return (
      <div className="output-preview output-pdf-external" data-testid="output-preview" data-state={state.status} data-kind="pdf" data-look="page" data-context={context}>
        <div role="status" className={ready?.kind === 'pdf' ? 'sr-only' : undefined}>
          {state.status === 'loading' ? 'Loading PDF…' : ready?.kind === 'pdf' ? '' :
            ready?.kind === 'none' ? ready.reason : 'Could not load the PDF preview.'}
        </div>
        {ready?.kind === 'pdf' && <PdfView key={key} base64={ready.base64} title={output.title} />}
        <Button size="sm" testId="output-pdf-open-external" onClick={() => void open()}>{older === null ? 'Open in another app' : 'Open current PDF'}</Button>
        <span role="status" className={externalStatus ? undefined : 'sr-only'}>{externalStatus}</span>
      </div>
    )
  }

  // One polite region stays mounted through loading, error and ready, so a change of state is spoken.
  const status = state.status === 'loading' ? 'Loading preview…' : state.status === 'error' ? 'Could not load the preview.' : bodyStatus
  const statusRegion = (
    <p className="sr-only" role="status" data-testid="output-preview-status">
      {status}
    </p>
  )

  if (state.status === 'loading') {
    return (
      <PreviewStatusContext.Provider value={setBodyStatus}>
        <OutputViewContext.Provider value={view}>
          {statusRegion}
          <div className="output-preview" data-testid="output-preview" data-state="loading">
            <p className="output-preview-note">Loading preview…</p>
          </div>
        </OutputViewContext.Provider>
      </PreviewStatusContext.Provider>
    )
  }
  if (state.status === 'error') {
    return (
      <PreviewStatusContext.Provider value={setBodyStatus}>
        <OutputViewContext.Provider value={view}>
        {statusRegion}
        <div className="output-preview" data-testid="output-preview" data-state="error">
          <p className="output-preview-note output-preview-problem" data-testid="output-preview-error">
            Could not load the preview.
          </p>
          <div>
            <Button size="sm" onClick={() => setAttempt((n) => n + 1)} testId="output-preview-retry">
              Try again
            </Button>
          </div>
        </div>
        </OutputViewContext.Provider>
      </PreviewStatusContext.Provider>
    )
  }

  const p = state.preview
  const look = previewLook(p.kind, output.kind)
  let body: ReactElement
  switch (p.kind) {
    case 'pdf':
      body = <PdfView key={key} base64={p.base64} title={output.title} />
      break
    case 'document':
      body = <DocumentView blocks={p.blocks} sections={p.sections} pageBreaks={p.pageBreaks} truncated={p.truncated} title={output.title} />
      break
    case 'sheets':
      body = <SheetView sheets={p.sheets} truncatedSheets={p.truncatedSheets} />
      break
    case 'text':
      body = <TextPreview kind={output.kind} text={p.text} truncated={p.truncated} title={output.title} />
      break
    case 'svg':
      // An <img> with a data URL runs no script and loads nothing; never inlined.
      body = <SvgPreview text={p.text} title={output.title} />

      break
    case 'slides':
      body = <SlideViewer size={p.size} slides={p.slides} truncatedSlides={p.truncatedSlides} title={output.title} />
      break
    case 'image':
      body = <ImagePreview dataUrl={p.dataUrl} title={output.title} />
      break
    default:
      body = (
        <p className="output-preview-note" data-testid="output-preview-none">
          {noPreviewSentence(output.kind, p.reason)}
        </p>
      )
  }
  return (
    <PreviewStatusContext.Provider value={setBodyStatus}>
      <OutputViewContext.Provider value={view}>
        {statusRegion}
        <div className="output-preview" data-testid="output-preview" data-state="ready" data-kind={p.kind} data-look={look} data-context={context}>
          {body}
        </div>
      </OutputViewContext.Provider>
    </PreviewStatusContext.Provider>
  )
}
