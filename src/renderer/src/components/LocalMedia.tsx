import { memo, useEffect, useRef, useState, type ReactElement } from 'react'
import type { ImageAttachment, PlaybackAttachment, TranscriptPreviewRequest } from '@shared/types'
import { PLAYBACK_TYPES } from '@shared/types'
import { TranscriptImages } from './ImageAttachments'

type Props = { request: TranscriptPreviewRequest; alt?: string }
type Preview = ImageAttachment | PlaybackAttachment

function isClip(value: Preview): value is PlaybackAttachment {
  return PLAYBACK_TYPES.some(t => t === value.mediaType)
}

// A message may reference the same file repeatedly. Do not retain a global cache
// of local file bytes or put them into the transcript or model context.
const inFlight = new Map<string, Promise<Preview | null>>()
function read(request: TranscriptPreviewRequest): Promise<Preview | null> {
  const key = JSON.stringify(request)
  const pending = inFlight.get(key)
  if (pending) return pending
  const result = window.orgai.runs.previewMedia(request).catch(() => null).finally(() => inFlight.delete(key))
  inFlight.set(key, result)
  return result
}

function LocalPreview({ request, alt }: Props): ReactElement {
  const host = useRef<HTMLSpanElement>(null)
  const [value, setValue] = useState<Preview | null>()
  const [error, setError] = useState(false)
  useEffect(() => {
    const el = host.current
    if (!el) return
    let active = true
    let generation = 0
    const observer = new IntersectionObserver(entries => {
      if (!active) return
      if (!entries[entries.length - 1]?.isIntersecting) {
        if (el.contains(document.activeElement) || Array.from(el.querySelectorAll('audio, video')).some(n => n instanceof HTMLMediaElement && !n.paused)) return
        generation++
        // Preserve the row's geometry while releasing offscreen bytes.
        el.style.minHeight = el.offsetHeight + 'px'
        setValue(undefined)
        return
      }
      const current = ++generation
      void read(request).then(result => {
        if (!active || generation !== current) return
        el.style.minHeight = ''
        setValue(result)
      })
    }, { root: el.closest('.live-stream'), rootMargin: '320px' })
    observer.observe(el)
    return () => { active = false; observer.disconnect() }
  }, [request])
  const label = alt || value?.name || ('path' in request ? request.path.split(/[\\/]/).pop() : 'Media')
  const Player = value?.mediaType.startsWith('video/') ? 'video' : 'audio'
  return (
    <span ref={host} data-testid="local-media" style={{ display: 'block' }}>
      <span role="status">{(error || value === null) && (
        <span data-testid="local-media-unavailable">{label} · Preview unavailable. Check the file location, type and size.</span>
      )}</span>
      {error || value === null ? null : !value ? <span>{label || 'Media'}</span> : isClip(value) ? (
        <Player controls preload="none" aria-label={label} src={'data:' + value.mediaType + ';base64,' + value.data}
          onError={e => {
            if (document.activeElement === e.currentTarget) e.currentTarget.closest<HTMLElement>('.live-stream')?.focus({ preventScroll: true })
            setError(true)
          }} />
      ) : <TranscriptImages images={[{ ...value, name: label }]} />}
    </span>
  )
}

export const LocalMedia = memo(function LocalMedia({ request, alt }: Props): ReactElement {
  return <LocalPreview key={JSON.stringify(request)} request={request} alt={alt} />
}, (a, b) => a.alt === b.alt && JSON.stringify(a.request) === JSON.stringify(b.request))
