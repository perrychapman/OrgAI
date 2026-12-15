import { lstatSync } from 'node:fs'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isVirtualProjectId, type ImageAttachment, type PlaybackAttachment } from '../shared/types'
import { MAX_IMAGE_BYTES } from '../shared/defaults'
import type { OutputsServiceApi, OutputScope } from './outputs/api'
import { checkRegisteredPath, readRegularCapped } from './outputs/paths'
import { isNetworkPath } from './quick/scratch'
import { sniffImageType } from './runtime/attachments'
import { TRANSCRIPT_MEDIA_MAX_BYTES, validClip } from './runtime/transcriptMedia'

const types = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.gif', 'image/gif'], ['.webp', 'image/webp'],
  ['.mp3', 'audio/mpeg'], ['.wav', 'audio/wav'], ['.ogg', 'audio/ogg'], ['.weba', 'audio/webm'],
  ['.mp4', 'video/mp4'], ['.webm', 'video/webm']
])

// Reject out-of-scope paths before probing the file system. Walk each component
// without following links, including junctions in an otherwise valid project.
function insideRoot(root: string, file: string): boolean {
  if (!root || !isAbsolute(root) || isNetworkPath(root)) return false
  const rel = relative(root, file)
  if (!rel || isAbsolute(rel) || rel.startsWith('..' + sep)) return false
  const parts = rel.split(sep)
  if (parts.some(p => !p || p.startsWith('.') || /[. ]$|[:*?"<>|]|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p))) return false
  let current = root
  if (!lstatSync(root).isDirectory()) return false
  for (const part of parts) {
    current = join(current, part)
    if (lstatSync(current).isSymbolicLink()) return false
  }
  return true
}

/** No preview bytes enter a run record, a provider prompt or the socket event bus. */
export function previewTranscriptFile(
  input: unknown, dataDir: string, scopeFor: (id: string) => OutputScope | null,
  outputs?: Pick<OutputsServiceApi, 'checkedPath'>
): ImageAttachment | PlaybackAttachment | null {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null
    const i = input as Record<string, unknown>
    if (typeof i.projectId !== 'string' || !/^[\w-]{1,160}$/.test(i.projectId) || isVirtualProjectId(i.projectId) || !dataDir) return null
    const scope = scopeFor(i.projectId)
    if (!scope || scope.projectId !== i.projectId || !scope.projectPath || isNetworkPath(scope.projectPath)) return null
    const indexed = 'outputId' in i
    if (indexed && ('path' in i || typeof i.outputId !== 'string' || !/^[\w-]{1,160}$/.test(i.outputId))) return null
    const raw = indexed ? outputs?.checkedPath(scope, i.outputId as string) : i.path
    if (typeof raw !== 'string' || !raw || raw.length > 1024 || /[\x00-\x1f\x7f]/.test(raw) || isNetworkPath(raw)) return null
    if (raw.replace(process.platform === 'win32' ? /^[A-Za-z]:[\\/]/ : /^$/, '').includes(':') ||
        raw.split(/[\\/]/).includes('..') || /^[\\/]{2}/.test(raw)) return null
    const type = types.get(extname(raw).toLowerCase())
    if (!type) return null
    const file = resolve(scope.projectPath, raw)
    const allowedDirectories = indexed ? scope.allowedDirectories : []
    if (![scope.projectPath, ...allowedDirectories].some(root => insideRoot(root, file))) return null
    const checked = checkRegisteredPath(file, { ...scope, allowedDirectories }, dataDir, { strictNames: true })
    const raster = type.startsWith('image/')
    const data = readRegularCapped(checked.path, raster ? MAX_IMAGE_BYTES : TRANSCRIPT_MEDIA_MAX_BYTES, checked).toString('base64')
    const name = basename(file)
    if (raster) {
      const mediaType = sniffImageType(data)
      return mediaType && mediaType === type ? { mediaType, data, name } : null
    }
    return validClip(type, data) ? { mediaType: type, data, name } : null
  } catch {
    return null
  }
}
