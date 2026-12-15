import type { ReactElement } from 'react'
import { useState } from 'react'
import { X } from 'lucide-react'
import { IconButton } from './ui/IconButton'
import type { ImageAttachment, ImageMediaType } from '@shared/types'
import { MAX_IMAGES_PER_MESSAGE, MAX_IMAGE_BYTES, SUPPORTED_IMAGE_TYPES } from '@shared/defaults'
import { usableTranscriptImage } from '../lib/transcriptMedia'

export const dataUrl = (img: ImageAttachment): string => `data:${img.mediaType};base64,${img.data}`

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error('Could not read image'))
    reader.onload = () => {
      const result = String(reader.result ?? '')
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.readAsDataURL(file)
  })
}

/** Converts image files to attachments, honoring type, size and count limits. Returns a notice when something was skipped. */
export async function filesToImages(
  files: File[],
  existing: number
): Promise<{ images: ImageAttachment[]; notice: string | null }> {
  const images: ImageAttachment[] = []
  const problems = new Set<string>()
  for (const file of files) {
    if (existing + images.length >= MAX_IMAGES_PER_MESSAGE) {
      problems.add(`Only ${MAX_IMAGES_PER_MESSAGE} images fit in one message.`)
      break
    }
    if (!(SUPPORTED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      problems.add('Only PNG, JPEG, GIF and WebP images are supported.')
      continue
    }
    if (file.size > MAX_IMAGE_BYTES) {
      problems.add(`Images must be under ${Math.round(MAX_IMAGE_BYTES / (1024 * 1024))} MB.`)
      continue
    }
    try {
      const data = await readAsBase64(file)
      images.push({ mediaType: file.type as ImageMediaType, data, name: file.name || undefined })
    } catch {
      problems.add('An image could not be read.')
    }
  }
  return { images, notice: problems.size ? [...problems].join(' ') : null }
}

/** Composer strip: thumbnails with remove buttons. */
export function ComposerImages({ images, onRemove }: { images: ImageAttachment[]; onRemove: (index: number) => void }): ReactElement | null {
  if (images.length === 0) return null
  // Composer images come from fresh file reads; dataUrl is only reached with real data.
  return (
    <ul className="attach-strip" aria-label="Attached images">
      {images.map((img, i) => (
        <li key={i} className="attach-item">
          <img className="attach-thumb" src={dataUrl(img)} alt={img.name ?? `Attached image ${i + 1}`} />
          <span className="attach-remove">
            <IconButton icon={X} size="sm" label={`Remove image ${i + 1}`} onClick={() => onRemove(i)} />
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Transcript thumbnails; a thumbnail button toggles an in-flow larger view. */
export function TranscriptImages({ images: all }: { images: ImageAttachment[] }): ReactElement | null {
  const [open, setOpen] = useState<number | null>(null)
  const [failed, setFailed] = useState<number[]>([])
  if (all.length === 0) return null
  return (
    <span className="entry-images">
      <span className="entry-thumbs">
        {all.map((img, i) => !usableTranscriptImage(img) ? (
          <span key={i} data-testid="transcript-image-unavailable">Image unavailable{img?.name ? `: ${img.name}` : ''}</span>
        ) : (
          <button
            key={i}
            type="button"
            className={`entry-thumb ${open === i ? 'on' : ''}${failed.includes(i) ? ' unavailable' : ''}`}
            aria-expanded={open === i}
            aria-label={(failed.includes(i) ? `Image ${i + 1} unavailable` : `${open === i ? 'Collapse' : 'Expand'} image ${i + 1}`) + (img.name ? ` — ${img.name}` : '')}
            aria-disabled={failed.includes(i) || undefined}
            onClick={() => { if (!failed.includes(i)) setOpen(open === i ? null : i) }}
            onKeyDown={(event) => { if (event.key === 'Escape' && open === i) { event.stopPropagation(); setOpen(null) } }}
          >
            {failed.includes(i) ? <span data-testid="transcript-image-unavailable">Image unavailable</span> : <img src={dataUrl(img)} alt={img.name ?? `Image ${i + 1}`} onError={() => { setFailed((items) => [...items, i]); setOpen(null) }} />}
          </button>
        ))}
      </span>
      {open !== null && all[open] && !failed.includes(open) && <img className="entry-image-large" src={dataUrl(all[open])} alt={all[open].name ?? `Image ${open + 1}`} onError={() => { setFailed((items) => [...items, open]); setOpen(null) }} />}
    </span>
  )
}
