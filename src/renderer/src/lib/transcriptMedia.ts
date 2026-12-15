import type { ImageAttachment } from '@shared/types'
import { SUPPORTED_IMAGE_TYPES } from '@shared/defaults'

/** Only a hint for the desktop validator. Never rendered as a URL. */
export function localMediaPath(raw: string): string | undefined {
  if (raw.length > 3072) return
  let path: string
  try { path = decodeURIComponent(raw).replace(/\\/g, '/').replace(/^\.\//, '') }
  catch { return }
  if (!path || path.length > 1024 || path.startsWith('//') || path.replace(/^[a-z]:\//i, '').includes(':') ||
      /[\x00-\x1f?#]/.test(path) || path.split('/').some(segment => segment.startsWith('.'))) return
  return /\.(png|jpe?g|gif|webp|wav|mp3|ogg|weba|webm|mp4)$/i.test(path) ? path : undefined
}

/** Never turn a stored URL, path, empty payload or unsupported MIME into an image source. */
export function usableTranscriptImage(image: ImageAttachment): boolean {
  return !!image && (SUPPORTED_IMAGE_TYPES as readonly string[]).includes(image.mediaType) && typeof image.data === 'string' && image.data.length > 0 && image.data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(image.data)
}
