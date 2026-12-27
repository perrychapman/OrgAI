import { createHash } from 'node:crypto'
import { closeSync, fstatSync, lstatSync, opendirSync, realpathSync, type BigIntStats, type Dirent } from 'node:fs'
import path from 'node:path'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import ignore, { type Ignore } from 'ignore'
import { projectKindOf } from '@shared/defaults'
import { isVirtualProjectId } from '@shared/types'
import { hiddenCharIn, isKeyLikeValue } from '../capabilities/sanitize'
import { isNetworkPath, isTrustRestrictedRun } from '../quick/scratch'
import { guardedReadState, openGuardedFile, readHandleFrom } from '../runtime/contextPack'
import { pathProblem, prepareReadGlobCheck } from '../runtime/documentAccess'
import { checkSelfControlDenial, cliReadsAllowedForRun, readControlProtectedPaths } from '../runtime/selfControlGate'
import { isSetupLikeRun, type RuntimeContext } from '../runtime/types'

const MAX_FILE_BYTES = 768 * 1024
const MAX_IGNORE_BYTES = 64 * 1024
const MAX_FILES = 4_000
const MAX_DIRS = 1_500
const MAX_ENTRIES = 32_000
const MAX_DEPTH = 24
const MAX_PATH = 1_024
const MAX_LIST_MS = 8_000

const SOURCE_EXTENSIONS = new Set([
  '.c', '.cc', '.clj', '.cljs', '.cmake', '.cpp', '.cs', '.cts', '.cxx', '.dart', '.ex', '.exs', '.fs', '.fsx',
  '.go', '.h', '.hh', '.hpp', '.hxx', '.java', '.js', '.jsx', '.cjs', '.mjs', '.kt', '.kts', '.lua', '.m', '.mm',
  '.php', '.pl', '.pm', '.ps1', '.psm1', '.py', '.pyi', '.rb', '.rs', '.scala', '.sh', '.bash', '.sql', '.svelte',
  '.swift', '.ts', '.tsx', '.mts', '.vb', '.vue', '.zig', '.md', '.mdx', '.rst'
])
const EXCLUDED_DIRS = new Set([
  'bin', 'build', 'cache', 'control', 'coverage', 'data', 'deps', 'dist', 'fixtures', 'generated', 'gen', 'logs',
  'node_modules', 'obj', 'out', 'outputs', 'packages-cache', 'release', 'target', 'temp', 'tmp', 'vendor',
  'vendored', 'virtualenv', 'venv', 'worktree', 'worktrees', '__pycache__', '__snapshots__'
])
const GENERATED = /(?:^|[._-])(?:generated|autogen|min|bundle|compiled|snap)(?:[._-]|$)|\.(?:designer|g)\.cs$|\.pb\.go$|\.(?:g|freezed)\.dart$/i
const SENSITIVE = /(?:^|[._ -])(?:secrets?|credentials?|passwords?|passphrases?|private[._ -]?keys?|api[._ -]?keys?|access[._ -]?tokens?|auth[._ -]?tokens?|service[._ -]?accounts?|vault|id_rsa|id_ed25519)(?:[._ -]|$)/i
const GENERATED_TEXT = /(?:^|\n)\s*(?:\/\/|\/\*|\*|#|<!--)\s*(?:@(?:auto)?generated\b|auto[- ]generated\b|code generated .*do not edit)/i
const decoder = new TextDecoder('utf-8', { fatal: true })

export interface CodeSources {
  /** One physical root for a run. Never returned to a provider. */
  identity?: string
  list(): Promise<{ files: string[]; partial: boolean; stamps?: Map<string, string> }>
  stamp(path: string): Promise<string | undefined>
  read(path: string): Promise<{ text: string; revision: string } | undefined>
  /** The cooperative indexer supplies its own yields between synchronous
   * reads. Same access checks as read, with path resolution shared by the
   * existing per-microtask realPathTurn cache. */
  readNow?(path: string): { text: string; revision: string } | undefined
}

function localPath(abs: string): boolean {
  return path.isAbsolute(abs) && (process.platform !== 'win32' || /^[A-Za-z]:[\\/]/.test(abs)) &&
    !/^[\\/]{2}/.test(abs) && !isNetworkPath(abs) && !pathProblem(abs) && !hiddenCharIn(abs)
}

function safePart(name: string): boolean {
  return !!name && name === name.trim() && !name.startsWith('.') && !/[\\/:*?"<>|\uFFFD]/.test(name) &&
    !hiddenCharIn(name) && !SENSITIVE.test(name.replace(/([a-z0-9])([A-Z])/g, '$1-$2')) &&
    !name.split('.').some(isKeyLikeValue)
}

const nestedModule = (parent:string) => /(?:^|\/)(?:src|source)\/(?:[^/]+\/)*(?:outputs|data)(?:\/|$)/i.test(parent)
function safeDir(name: string, parent: string): boolean {
  // A package can implement an "outputs" or "data" module. Only allow
  // source-code extensions there, still excluding actual artifact roots.
  const module = /^(?:outputs|data)$/i.test(name) && /(?:^|\/)(?:src|source)(?:\/|$)/i.test(parent)
  return safePart(name) && (module || !EXCLUDED_DIRS.has(name.toLowerCase())) && !/^(?:release|build|worktree)[-_]/i.test(name)
}

function safeFile(name: string, parent:string): boolean {
  return safePart(name) && SOURCE_EXTENSIONS.has(path.extname(name).toLowerCase()) && !GENERATED.test(name) &&
    (!nestedModule(parent) || !/\.(?:mdx?|rst|sql)$/i.test(name))
}

function sourceParts(rel: string): string[] | undefined {
  if (typeof rel !== 'string' || rel.length > MAX_PATH || pathProblem(rel)) return
  const parts = rel.split('/')
  const folders = parts.slice(0,-1)
  if (parts.length > MAX_DEPTH || !safeFile(parts.at(-1)!,folders.join('/')) ||
      !folders.every((dir,i)=>safeDir(dir,folders.slice(0,i).join('/')))) return
  return parts
}

const pathKey = (abs: string): string => process.platform === 'win32' ? abs.toLowerCase() : abs
const samePath = (a: string, b: string): boolean => pathKey(a) === pathKey(b)

const inode = (st: BigIntStats): string => `${st.dev}:${st.ino}`
const stampOf = (st: BigIntStats): string => `${inode(st)}:${st.mode}:${st.size}:${st.ctimeNs}:${st.mtimeNs}:${st.nlink}`
const validFile = (st: BigIntStats, root: BigIntStats, max: number): boolean =>
  st.isFile() && st.ino !== 0n && st.dev === root.dev && st.nlink === 1n && st.size <= BigInt(max)

/** Check each component before resolving the complete path. Junctions, linked roots and alternate short names refuse. */
function physicalRoot(abs: string): { st: BigIntStats; chain: Array<{ abs: string; identity: string }> } | undefined {
  try {
    let prefix = path.parse(abs).root
    if (prefix === abs) return
    const chain: Array<{ abs: string; identity: string }> = []
    let st: BigIntStats | undefined
    for (const part of path.relative(prefix, abs).split(path.sep)) {
      prefix = path.join(prefix, part)
      st = lstatSync(prefix, { bigint: true })
      if (!st.isDirectory() || st.ino === 0n) return
      chain.push({ abs: prefix, identity: inode(st) })
    }
    return st && samePath(realpathSync.native(abs), abs) ? { st, chain } : undefined
  } catch {
    return undefined
  }
}

interface IgnoreFile {
  stamp: string
  rules?: Ignore
}

interface IgnoreLayer {
  rel: string
  rules: Ignore
}

function locallyIgnored(layers: readonly IgnoreLayer[], rel: string): boolean {
  let ignored = false
  for (const layer of layers) {
    const result = layer.rules.test(rel.slice(layer.rel.length ? layer.rel.length + 1 : 0))
    if (result.ignored || result.unignored) ignored = result.ignored
  }
  return ignored
}

interface Directory {
  rel: string
  abs: string
  identity: string
  layers: IgnoreLayer[]
  ignoreStamp?: string
  parent?: Directory
}

const emptyList = (): { files: string[]; partial: boolean } => ({ files: [], partial: true })

/** Only the registered project root supplies source files. Scope/role freshness is also supplied by the caller. */
export async function openCodeSources(ctx: RuntimeContext, current: () => boolean): Promise<CodeSources | undefined> {
  const { run, project, connection } = ctx
  const { id, path: registered, folderConfigTrust: trust, permissionMode } = project
  const { kind, sessionPermissionMode } = run
  if (!current() || isSetupLikeRun(kind) || isTrustRestrictedRun(run) || isVirtualProjectId(id) ||
    run.projectId !== id || projectKindOf(project) !== 'code' || trust?.state === 'untrusted') return
  if (typeof registered !== 'string' || !localPath(registered)) return
  const root = path.resolve(registered)
  const trustState = trust?.state
  const trustDigest = trust?.state === 'trusted' ? trust.digest : undefined
  let revoked = false
  const active = (): boolean => {
    revoked ||= !current() || ctx.run !== run || ctx.project !== project || ctx.connection !== connection ||
      run.kind !== kind || isTrustRestrictedRun(run) || run.projectId !== id || run.sessionPermissionMode !== sessionPermissionMode ||
      project.id !== id || project.path !== registered || projectKindOf(project) !== 'code' || project.permissionMode !== permissionMode ||
      project.folderConfigTrust !== trust || trust?.state !== trustState || (trust?.state === 'trusted' && trust.digest !== trustDigest)
    return !revoked
  }
  await yieldTurn()
  if (!active()) return
  const physical = physicalRoot(root)
  if (!physical || ctx.folderConfigLoads?.() === false || !cliReadsAllowedForRun(run, project)) return
  const rootStat = physical.st
  const protection = (): string[] | undefined => {
    const { paths, unavailable } = readControlProtectedPaths(ctx.controlProtectedPaths?.bind(ctx))
    return unavailable || paths.some((p) => !localPath(p)) ? undefined : paths
  }
  const protectedPaths = protection()
  if (!active() || !protectedPaths) return
  const protectedSignature = JSON.stringify(protectedPaths)
  let checkedThisTurn = false
  const policy = prepareReadGlobCheck({ projectPath: root })
  if (!policy || !policy.allows(root)) return
  const guard = guardedReadState({ callerCwd: root, readRoots: [root], protectedPaths, batch:true })
  if (!guard.shallowKeys || (!guard.pinned && !guard.deepSet())) return
  const statAt = (abs: string): BigIntStats | undefined => lstatSync(abs, { bigint: true, throwIfNoEntry: false })
  const rootCurrent = (): boolean => {
    try {
      return physical.chain.every(({ abs, identity }) => {
        const st = statAt(abs)
        return !!st?.isDirectory() && inode(st) === identity
      }) && samePath(realpathSync.native(root), root)
    } catch {
      return false
    }
  }
  const available = (): boolean => {
    if (!active()) return false
    revoked = !rootCurrent() || !policy.current()
    // Project discovery includes the other product's data directory. Use
    // its value only within this synchronous slice, like realPathTurn.
    // Each await and the fresh reader used for publication re-resolve it.
    if (!revoked && !checkedThisTurn) {
      revoked = protectedSignature !== JSON.stringify(protection())
      checkedThisTurn = true
      queueMicrotask(()=>{ checkedThisTurn=false })
    }
    return active()
  }
  // Every child here is a vetted path component. Reject changed physical
  // names and links below even if the whole project is disjoint.
  const allowed = (abs: string): boolean => policy.allows(abs) && (guard.separateTree?.() ||
    !checkSelfControlDenial('Read', { file_path: abs }, { cwd: root, protectedPaths }))
  if (!allowed(root)) return

  let listedDirectories = new Map<string, string>()
  const staleDirectories = new Set<string>()
  const sameDirectory = (key: string, st: BigIntStats | undefined, identity: string): boolean => {
    if (st?.isDirectory() && inode(st) === identity) return true
    staleDirectories.add(key)
    return false
  }
  const checkedDir = (abs: string): BigIntStats | undefined => {
    const key = pathKey(abs)
    if (staleDirectories.has(key) || !allowed(abs)) return
    const st = statAt(abs)
    const listedIdentity = listedDirectories.get(key)
    if (listedIdentity && !sameDirectory(key, st, listedIdentity)) return
    if (!st?.isDirectory() || st.ino === 0n || st.dev !== rootStat.dev) return
    const real = realpathSync.native(abs)
    if (!samePath(real, abs) || !localPath(real) || !policy.allows(real)) return
    return st
  }
  const currentDirectory = (dir: Directory, checkIgnores = false): boolean => {
    const key = pathKey(dir.abs)
    if (staleDirectories.has(key) || (dir.parent && !currentDirectory(dir.parent, checkIgnores))) return false
    if (!sameDirectory(key, statAt(dir.abs), dir.identity)) return false
    return !checkIgnores || (dir.ignoreStamp !== undefined && ignoreVersion(dir.abs)?.stamp === dir.ignoreStamp)
  }
  const checkedFile = (abs: string, max: number): BigIntStats | undefined => {
    if (!allowed(abs)) return
    const st = statAt(abs)
    if (!st || !validFile(st, rootStat, max)) return
    const real = realpathSync.native(abs)
    if (!samePath(real, abs) || !localPath(real) || !policy.allows(real)) return
    return st
  }
  const readBytes = (abs: string, expected: BigIntStats, max: number): Buffer | undefined => {
    const opened = openGuardedFile(abs, guard, (real) =>
      samePath(real, abs) && localPath(real) && policy.allows(real) ? undefined : 'outside project')
    if ('reason' in opened) return
    try {
      const before = fstatSync(opened.fd, { bigint: true })
      const stamp = stampOf(expected)
      if (!validFile(before, rootStat, max) || stampOf(before) !== stamp) return
      const bytes = readHandleFrom(opened.fd, Number(before.size) + 1)
      const after = fstatSync(opened.fd, { bigint: true })
      const named = statAt(abs)
      if (bytes.length !== Number(before.size) || stampOf(after) !== stamp || !named || stampOf(named) !== stamp) return
      return bytes
    } finally {
      closeSync(opened.fd)
    }
  }

  const ignoreCache = new Map<string, IgnoreFile>()
  const ignoreVersion = (dir: string): { abs: string; stamp: string; st?: BigIntStats } | undefined => {
    const abs = path.join(dir, '.gitignore')
    const st = statAt(abs)
    if (!st) return { abs, stamp: 'missing' }
    if (!validFile(st, rootStat, MAX_IGNORE_BYTES) || !policy.allows(abs)) return
    return { abs, stamp: stampOf(st), st }
  }
  const ignoreFile = (dir: string): IgnoreFile | undefined => {
    const version = ignoreVersion(dir)
    if (!version) return
    const { abs, st, stamp } = version
    if (!st) return { stamp }
    const known = ignoreCache.get(dir)
    if (known?.stamp === stamp) return known
    const bytes = readBytes(abs, st, MAX_IGNORE_BYTES)
    if (!bytes) return
    const text = decoder.decode(bytes)
    const lines = text.split(/\r?\n/)
    // Keep untrusted ignore files bounded even when a match compiles their glob expressions.
    if (text.includes('\0') || lines.length > 512 || lines.some((line) => line.length > 512 ||
      (line.match(/\*\*/g)?.length ?? 0) > 2 || /[?*][^/]*[?*][^/]*[?*]/.test(line))) return
    const rules = ignore({ ignorecase: process.platform !== 'linux' }).add(text)
    const result = { stamp, rules }
    if (ignoreCache.size < MAX_DIRS) ignoreCache.set(dir, result)
    return result
  }

  const rootDirectory = (): Directory => ({ rel: '', abs: root, identity: inode(rootStat), layers: [] })
  const pathsFor = (dir: Directory, name: string): { rel: string; abs: string } => ({
    rel: dir.rel ? `${dir.rel}/${name}` : name,
    abs: path.join(dir.abs, name)
  })
  const addLayer = (dir: Directory, file: IgnoreFile): void => {
    dir.ignoreStamp = file.stamp
    if (file.rules) dir.layers = [...dir.layers, { rel: dir.rel, rules: file.rules }]
  }

  interface Candidate { abs: string; dir: Directory }
  const findFile = (parts: string[]): Candidate | undefined => {
    let dir = rootDirectory()
    for (let depth = 0; depth < parts.length; depth++) {
      const file = ignoreFile(dir.abs)
      if (!file) return
      addLayer(dir, file)
      const next = pathsFor(dir, parts[depth]!)
      const last = depth === parts.length - 1
      if (locallyIgnored(dir.layers, last ? next.rel : `${next.rel}/`)) return
      if (last) return { abs: next.abs, dir }
      const st = checkedDir(next.abs)
      if (!st) return
      dir = { ...next, identity: inode(st), layers: dir.layers, parent: dir }
    }
    return undefined
  }

  let nextYield = performance.now() + 10
  const pause = async (): Promise<void> => {
    if (performance.now() >= nextYield) {
      await yieldTurn()
      nextYield = performance.now() + 10
    }
  }
  const beginListingSlice = (): boolean => {
    // On Windows, preparing many protected paths can itself consume a
    // whole time slice. Reserve some time for the walk after the guards
    // are ready or the loop can starve while repeatedly re-authorizing.
    const started = performance.now()
    if (!available()) return false
    guard.separateTree?.()
    nextYield = Math.max(started+10,performance.now()+4)
    return true
  }

  let listedFiles = new Map<string, Candidate>()
  const candidate = (rel: string): Candidate | undefined => {
    const listed = listedFiles.get(rel)
    // A listing can supply the path and compiled ignore decisions, but reuse requires the same physical
    // directories and a current stamp for every ignore file, including ones that were absent.
    if (listed) return currentDirectory(listed.dir, true) ? listed : undefined
    const parts = sourceParts(rel)
    return parts && findFile(parts)
  }

  const readNow: NonNullable<CodeSources['readNow']> = (rel) => {
    if (typeof rel !== 'string' || rel.length > MAX_PATH) return
    try {
      if (!available()) return
      const file = candidate(rel)
      if (!file || !policy.allows(file.abs)) return
      const st = statAt(file.abs)
      if (!st || !validFile(st, rootStat, MAX_FILE_BYTES)) return
      const bytes = readBytes(file.abs, st, MAX_FILE_BYTES)
      if (!bytes || bytes.includes(0) || !currentDirectory(file.dir, true) || !available()) return
      const text = decoder.decode(bytes)
      if (GENERATED_TEXT.test(text.slice(0, 2048)) || /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(text)) return
      return { text, revision: createHash('sha256').update(bytes).digest('hex') }
    } catch {
      return undefined
    }
  }

  return {
    identity:physical.chain.map(p=>p.identity).join('/'),
    readNow,
    async list() {
      await pause()
      if (!beginListingSlice()) return emptyList()
      const deadline = performance.now() + MAX_LIST_MS
      const stamps = new Map<string, string>()
      const candidates = new Map<string, Candidate>()
      const dirs = [rootDirectory()]
      const versions: Array<{ dir: Directory; stamp: string; ignoreStamp: string }> = []
      let entries = 0
      let partial = false
      let limit = false
      try {
        for (let index = 0; index < dirs.length && !limit; index++) {
          if (performance.now() >= deadline) { partial = true; break }
          if (performance.now() >= nextYield) {
            await pause()
            if (!beginListingSlice()) return emptyList()
          }
          const dir = dirs[index]!
          if (!currentDirectory(dir)) return emptyList()
          const st = checkedDir(dir.abs)
          if (!st || inode(st) !== dir.identity) { partial = true; continue }
          const file = ignoreFile(dir.abs)
          if (!file) { partial = true; continue }
          addLayer(dir, file)
          const contents: Dirent[] = []
          const fd = opendirSync(dir.abs)
          try {
            for (let entry = fd.readSync(); entry; entry = fd.readSync()) {
              if (++entries > MAX_ENTRIES || performance.now() >= deadline) { partial = limit = true; break }
              if (entry.isDirectory() ? safeDir(entry.name,dir.rel) : entry.isFile() && safeFile(entry.name,dir.rel)) contents.push(entry)
              if (performance.now() >= nextYield) {
                await pause()
                if (!beginListingSlice() || !currentDirectory(dir, true)) return emptyList()
              }
            }
          } finally {
            fd.closeSync()
          }
          versions.push({ dir, stamp: stampOf(st), ignoreStamp: file.stamp })
          contents.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
          for (const entry of contents) {
            if (performance.now() >= deadline) { partial = limit = true; break }
            if (performance.now() >= nextYield) {
              await pause()
              if (!beginListingSlice() || !currentDirectory(dir, true)) return emptyList()
            }
            const next = pathsFor(dir, entry.name)
            const folder = entry.isDirectory()
            if (next.rel.length > MAX_PATH || next.rel.split('/').length >= MAX_DEPTH && folder) { partial = true; continue }
            if (!policy.allows(next.abs) || locallyIgnored(dir.layers, folder ? `${next.rel}/` : next.rel)) continue
            if (folder) {
              if (dirs.length >= MAX_DIRS) { partial = true; continue }
              const st = checkedDir(next.abs)
              if (st) dirs.push({ ...next, identity: inode(st), layers: dir.layers, parent: dir })
            } else {
              if (stamps.size >= MAX_FILES) { partial = limit = true; break }
              const st = checkedFile(next.abs, MAX_FILE_BYTES)
              if (st) {
                stamps.set(next.rel, stampOf(st))
                candidates.set(next.rel, { abs: next.abs, dir })
              }
            }
          }
        }
        // A moved/replaced directory or changed ignore file invalidates this listing as a whole.
        for (const { dir, stamp, ignoreStamp } of versions) {
          if (performance.now() >= nextYield) {
            await pause()
            if (!beginListingSlice()) return emptyList()
          }
          if (!currentDirectory(dir)) return emptyList()
          const st = checkedDir(dir.abs)
          if (!st || stampOf(st) !== stamp || ignoreVersion(dir.abs)?.stamp !== ignoreStamp) return emptyList()
        }
        if (!available()) return emptyList()
        listedFiles = candidates
        listedDirectories = new Map(versions.map(({ dir }) => [pathKey(dir.abs), dir.identity]))
        return { files: [...stamps.keys()].sort(), partial, stamps }
      } catch {
        return emptyList()
      }
    },
    async stamp(rel) {
      if (typeof rel !== 'string' || rel.length > MAX_PATH) return
      try {
        await pause()
        if (!available()) return
        const file = candidate(rel)
        const st = file && checkedFile(file.abs, MAX_FILE_BYTES)
        return st && file && currentDirectory(file.dir, true) && available() ? stampOf(st) : undefined
      } catch {
        return undefined
      }
    },
    async read(rel) {
      await pause()
      return readNow(rel)
    }
  }
}
