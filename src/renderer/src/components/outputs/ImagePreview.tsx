import type { ReactElement } from 'react'
import { useState } from 'react'
import { isSafeImageDataUrl } from '../../lib/outputPreview'
import { FIT_PAD, hintText } from '../../lib/diagramView'
import { IMAGE_OPEN_MAX } from '../../lib/outputZoom'
import { factKey, imageSizeLine, pixelFact } from '../../lib/outputViewTools'
import { PanZoomSurface } from './diagram/PanZoomSurface'
import { SurfaceToolbar } from './diagram/DiagramToolbar'
import { usePanZoom } from './diagram/usePanZoom'
import { useSurfaceNotes } from './diagram/useSurfaceNotes'
import { useOutputView } from './previewStatus'
import { useOutputDetail } from './outputDetailContext'
import { rememberFact } from './outputFacts'
import { BackdropSwitch, useBackdrop } from './Backdrop'
import { useFilesBar } from './PreviewBar'
import '../../styles/outputs-diagram.css'

/** Empty px around the picture in the panel (the Larger view uses FIT_PAD). */
const PANEL_PAD = 8

/**
 * A raster image from a checked data URL on the pan/zoom surface: fits at first, drag to move, zoom bar and keys. The data
 * URL is the one main returned for this output (outputs.preview); nothing else is ever loaded. On the Files page the bar
 * also has the backdrop (Checker / Dark / Light, a view preference) and "512 × 512 · 18 KB".
 */
export default function ImagePreview({ dataUrl, title }: { dataUrl: string; title: string }): ReactElement {
  const { context } = useOutputView()
  const ctx = useOutputDetail()
  const files = useFilesBar()
  const [backdrop, setBackdrop] = useBackdrop()
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const notes = useSurfaceNotes()
  // Opens contained in the box, never above 100% (a small picture is not blown up to a blur), until the user zooms or pans.
  const pz = usePanZoom(natural, { wheel: context === 'dialog' ? 'zoom' : 'modifier', onSpeak: notes.speak, open: { max: IMAGE_OPEN_MAX, pad: context === 'dialog' ? FIT_PAD : PANEL_PAD } })
  if (!isSafeImageDataUrl(dataUrl)) {
    return (
      <p className="output-preview-none" data-testid="output-preview-none">
        This image could not be shown. Open the file instead.
      </p>
    )
  }
  const sizeLine = files ? imageSizeLine(natural, ctx?.isCurrent ? ctx.output.bytes : undefined) : ''
  return (
    <div className="diagram-viewer output-image-wrap" data-testid="output-image-viewer" data-context={context} data-backdrop={files ? backdrop : undefined}>
      <SurfaceToolbar
        pz={pz}
        label="Image controls"
        context={context}
        full={files}
        extra={files ? <BackdropSwitch value={backdrop} onChange={setBackdrop} /> : undefined}
        end={
          sizeLine ? (
            <span className="output-pv-count" data-testid="output-image-size">
              {sizeLine}
            </span>
          ) : undefined
        }
      />
      <div className="diagram-body" data-layout="column" data-view="diagram">
        <div className="diagram-pane diagram-pane-view">
          <PanZoomSurface pz={pz} title={title} kind="image" hint={hintText(context)}>
            <img
              className="pz-img output-image"
              data-testid="output-image"
              src={dataUrl}
              alt={title}
              draggable={false}
              onLoad={(e) => {
                const i = e.currentTarget
                if (i.naturalWidth > 0 && i.naturalHeight > 0) {
                  setNatural({ w: i.naturalWidth, h: i.naturalHeight })
                  // The list row's one fact (NEW-FUNCTIONALITY B5): the picture's size, once it has been decoded.
                  if (ctx?.isCurrent) rememberFact(factKey(ctx.output), pixelFact(i.naturalWidth, i.naturalHeight))
                }
              }}
            />
          </PanZoomSurface>
        </div>
      </div>
      {!notes.routed && (
        <p className="sr-only" role="status" data-testid="output-live">
          {notes.live}
        </p>
      )}
    </div>
  )
}
