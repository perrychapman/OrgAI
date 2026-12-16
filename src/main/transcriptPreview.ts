import { closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { neutralCwd, system32Path, windowsPowerShellPath, windowsSystemRoot } from './host/systemBinaries'
import { basename, extname, isAbsolute, join, parse, resolve, sep } from 'node:path'
import { isVirtualProjectId, type ImageAttachment, type PlaybackAttachment } from '../shared/types'
import { MAX_IMAGE_BYTES } from '../shared/defaults'
import type { OutputsServiceApi, OutputScope } from './outputs/api'
import { checkRegisteredPath } from './outputs/paths'
import { contextPackOpenFlags, handlePointsAt } from './runtime/contextPack'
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

// Node has no GetFinalPathNameByHandleW binding. Query a duplicate of the
// actual read descriptor (child stdin), never reopen by name. The command
// is constant. Neither file names nor media bytes are command arguments.
const handleQuery = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class PreviewHandle {
  [DllImport("kernel32.dll")] public static extern IntPtr GetStdHandle(int id);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
  public static extern uint GetFinalPathNameByHandle(IntPtr h, StringBuilder path, uint size, uint flags);
}
'@
$path = New-Object System.Text.StringBuilder 4096
$n = [PreviewHandle]::GetFinalPathNameByHandle([PreviewHandle]::GetStdHandle(-10), $path, 4096, 0)
if ($n -eq 0 -or $n -ge 4096) { exit 1 }
[Console]::Write([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($path.ToString())))
`

function windowsHandleMatches(fd: number, expected: string): Promise<boolean> {
  return new Promise(resolveMatch => {
    // Resolve Add-Type from the system installation, without scanning user
    // module folders or inheriting the project's PATH. Cold starts under
    // Windows CI load can exceed 20 seconds. Timeout still refuses the read.
    const system = windowsSystemRoot()
    const child = spawn(windowsPowerShellPath(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', handleQuery], {
      stdio: [fd, 'pipe', 'ignore'], windowsHide: true, cwd: neutralCwd(), timeout: 60000,
      env: {
        SystemRoot: system, WINDIR: system, TEMP: neutralCwd(), TMP: neutralCwd(),
        PATH: system32Path('.') + ';' + system,
        PSModulePath: system32Path('WindowsPowerShell/v1.0/Modules')
      }
    })
    let output = ''
    child.stdout?.on('data', chunk => {
      output += chunk.toString('ascii')
      if (output.length > 12000) child.kill()
    })
    child.once('error', () => resolveMatch(false))
    child.once('close', code => {
      const actual = Buffer.from(output, 'base64').toString('utf16le')
      resolveMatch(code === 0 && actual === '\\\\?\\' + expected)
    })
  })
}

// Bound concurrent Windows handle checks even for a message with many images.
let active = 0
const pending: Array<() => void> = []
/** No preview bytes enter a run record, a provider prompt or the socket event bus. */
export async function previewTranscriptFile(
  input: unknown, dataDir: string, scopeFor: (id: string) => OutputScope | null,
  outputs?: Pick<OutputsServiceApi, 'indexedPath'>,
  allowExtra: (root: string, projectPath: string) => boolean = () => false
): Promise<ImageAttachment | PlaybackAttachment | null> {
  if (pending.length >= 64) return null
  if (active >= 2) await new Promise<void>(resume => pending.push(resume))
  else active++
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
    if (!isAbsolute(scope.projectPath)) return null
    const projectPath = resolve(scope.projectPath)
    const file = resolve(projectPath, raw)
    const allowedDirectories = indexed ? scope.allowedDirectories : []
    const root = [projectPath, ...allowedDirectories].find(dir => insideRoot(dir, file))
    if (!root) return null
    const original = lstatSync(root, { bigint: true })
    if (!original.isDirectory()) return null
    const initial = lstatSync(file, { bigint: true })
    if (!initial.isFile() || initial.nlink !== 1n) return null
    if (root !== projectPath && (!localDirectory(projectPath) || !allowExtra(root, projectPath))) return null
    // References are exclusions, never candidates to resolve. All components of
    // the actual candidate have already been checked for links.
    for (const ref of scope.referenceDirectories) {
      if (!isAbsolute(ref) || isNetworkPath(ref) || exactChild(ref, file)) return null
      if (!localDirectory(resolve(ref))) return null
    }
    // Never rebase authorization onto the target of a replaced root.
    if (!localDirectory(projectPath) || !insideRoot(root, file)) return null
    const checked = checkRegisteredPath(file, { ...scope, projectPath, allowedDirectories: [root] }, dataDir, { strictNames: true })
    if (!insideRoot(root, checked.path)) return null
    const raster = type.startsWith('image/')
    const limit = raster ? MAX_IMAGE_BYTES : TRANSCRIPT_MEDIA_MAX_BYTES
    // Use the context-pack handle policy. Linux checks /proc/self/fd, macOS
    // refuses links in any component. On Windows verify the kernel handle path.
    const fd = openSync(checked.path, contextPackOpenFlags())
    let data: string
    try {
      const opened = fstatSync(fd, { bigint: true })
      if (!opened.isFile() || opened.nlink !== 1n || opened.size > limit ||
          opened.dev !== initial.dev || opened.ino !== initial.ino ||
          !handlePointsAt(fd, checked.path)) return null
      if (process.platform === 'win32' && !await windowsHandleMatches(fd, checked.path)) return null
      if (!insideRoot(root, checked.path)) return null
      const current = lstatSync(root, { bigint: true })
      const named = lstatSync(checked.path, { bigint: true })
      if (!current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino ||
          !named.isFile() || named.dev !== opened.dev || named.ino !== opened.ino) return null
      const bytes = Buffer.alloc(Number(opened.size))
      let offset = 0
      while (offset < bytes.length) {
        const n = readSync(fd, bytes, offset, bytes.length - offset, offset)
        if (!n) return null
        offset += n
      }
      data = bytes.toString('base64')
    } finally {
      closeSync(fd)
    }
    const name = basename(file)
    if (raster) {
      const mediaType = sniffImageType(data)
      return mediaType && mediaType === type ? { mediaType, data, name } : null
    }
    return validClip(type, data) ? { mediaType: type, data, name } : null
  } catch {
    return null
  } finally {
    const next = pending.shift()
    if (next) next()
    else active--
  }
}
