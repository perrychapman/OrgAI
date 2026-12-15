import { lstatSync, realpathSync } from 'node:fs'
import { basename, extname, isAbsolute, join, parse, resolve, sep } from 'node:path'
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

// path.relative folds case on Windows, even for case-sensitive NTFS directories.
// Only the drive letter can safely vary between the project and the candidate.
export function exactChild(root: string, file: string): boolean {
  const normalized = (p: string): string => resolve(p).replace(/^[a-z]:/, drive => drive.toUpperCase())
  const base = normalized(root)
  return normalized(file).startsWith(base.endsWith(sep) ? base : base + sep)
}

// Reject out-of-scope paths before probing the file system. Walk each component
// without following links, including junctions in an otherwise valid project.
function localDirectory(dir: string): boolean {
  if (!isAbsolute(dir) || isNetworkPath(dir) || /^[\\/]{2}/.test(dir)) return false
  const base = parse(dir).root
  let current = base
  for (const part of dir.slice(base.length).split(sep).filter(Boolean)) {
    current = join(current, part)
    if (!lstatSync(current).isDirectory()) return false
  }
  return true
}

function insideRoot(root: string, file: string): boolean {
  if (!root || !isAbsolute(root) || isNetworkPath(root)) return false
  if (!exactChild(root, file)) return false
  const rel = file.slice(resolve(root).length).replace(/^[\\/]/, '')
  const parts = rel.split(sep)
  if (parts.some(p => !p || p.startsWith('.') || /[. ]$|[:*?"<>|]|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p))) return false
  let current = root
  if (!localDirectory(resolve(root))) return false
  for (const part of parts) {
    current = join(current, part)
    if (lstatSync(current).isSymbolicLink()) return false
  }
  return true
}

/** No preview bytes enter a run record, a provider prompt or the socket event bus. */
export function previewTranscriptFile(
  input: unknown, dataDir: string, scopeFor: (id: string) => OutputScope | null,
  outputs?: Pick<OutputsServiceApi, 'indexedPath'>,
  allowExtra: (root: string, projectPath: string) => boolean = () => false
): ImageAttachment | PlaybackAttachment | null {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null
    const i = input as Record<string, unknown>
    if (typeof i.projectId !== 'string' || !/^[\w-]{1,160}$/.test(i.projectId) || isVirtualProjectId(i.projectId) || !dataDir) return null
    const indexed = 'outputId' in i
    if (indexed && ('path' in i || typeof i.outputId !== 'string' || !/^[\w-]{1,160}$/.test(i.outputId))) return null
    const scope = scopeFor(i.projectId)
    if (!scope || scope.projectId !== i.projectId || !scope.projectPath || isNetworkPath(scope.projectPath)) return null
    const raw = indexed ? outputs?.indexedPath?.(scope.projectId, i.outputId as string) : i.path
    if (typeof raw !== 'string' || !raw || raw.length > 1024 || /[\x00-\x1f\x7f]/.test(raw) || isNetworkPath(raw)) return null
    if (raw.replace(process.platform === 'win32' ? /^[A-Za-z]:[\\/]/ : /^$/, '').includes(':') ||
        raw.split(/[\\/]/).includes('..') || /^[\\/]{2}/.test(raw)) return null
    const type = types.get(extname(raw).toLowerCase())
    if (!type) return null
    const file = resolve(scope.projectPath, raw)
    const allowedDirectories = indexed ? scope.allowedDirectories : []
    const root = [scope.projectPath, ...allowedDirectories].find(dir => insideRoot(dir, file))
    if (!root) return null
    if (root !== scope.projectPath && !allowExtra(root, scope.projectPath)) return null
    // References are exclusions, never candidates to resolve. All components of
    // the actual candidate have already been checked for links.
    for (const ref of scope.referenceDirectories) {
      if (!isAbsolute(ref) || isNetworkPath(ref) || exactChild(ref, file)) return null
      if (!localDirectory(resolve(ref))) return null
    }
    const canonicalRoot = realpathSync.native(root)
    const checked = checkRegisteredPath(file, { ...scope, allowedDirectories: [root] }, dataDir, { strictNames: true })
    if (!exactChild(canonicalRoot, checked.path) || !insideRoot(canonicalRoot, checked.path)) return null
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
