import { createHash } from 'node:crypto'
import { projectKindOf } from '@shared/defaults'
import { isVirtualProjectId, type Role } from '@shared/types'
import { isTrustRestrictedRun } from '../quick/scratch'
import { maskKeyLike } from '../runtime/codexAppServer'
import { hiddenCharIn } from '../capabilities/sanitize'
import { isUnsafeMapText } from './privacy'
import type { RuntimeContext } from '../runtime/types'
import type { MapAnchor, MapPort, MapRequest, MapSources, MapMode } from './contracts'
import type { ProjectIndex } from './index'
import type { ProjectMapPool } from './pool'

interface Options {
  current(): boolean
  generation(): number
  readCharter(): string | undefined
  redact(text: string): string
  remembered?(): readonly string[]
  cache?: ReturnType<ProjectMapPool['lease']>
}

const digest = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32)
const generic = new Set(('find where which what when does will project source file define defined lookup locate ' +
  'identify check verify trace function method class current public before after have should would using from code ' +
  'into then them each please that this with review tests task needed through').split(' '))

function subjects(text:string) {
  const terms = new Set<string>()
  for (const id of text.match(/[\p{L}_$][\p{L}\p{N}_$]{3,79}/gu) ?? []) {
    if (!generic.has(id.toLowerCase())) terms.add(digest(id.toLowerCase()))
    if (terms.size >= 16) break
  }
  return [...terms]
}
export const mapRole = (role: Role | undefined) => !!role && role.reportsTo === null &&
  role.tools.includes('Read') && role.tools.includes('Glob') && role.tools.includes('Grep')

/** Created per active run. The caller owns the session and the only index
 * it may use. No cache entry or evidence handle is an authorization. */
export function createProjectMap(ctx: RuntimeContext, options: Options): MapPort {
  const kind = projectKindOf(ctx.project)
  const projectId = ctx.project.id
  const path = ctx.project.path
  const originalConnection = ctx.connection
  const originalRun = ctx.run
  let rootIdentity:string | undefined
  const cache = kind === 'code' ? options.cache : undefined
  const roleId = ctx.roles.find(r => r.reportsTo === null)?.id
  const anchors = new Map<string, MapAnchor>()
  const packets = new Map<string,string>()
  const topics = new Map<string,{ generation:number; words:string[] }>()
  const sourceKey = (id:string) => digest(projectId, kind, path, id)
  const signature = (a: MapAnchor) => sourceKey(a.id) + ':' + digest(projectId, a.revision)
  let sequence = 0, epoch = 0
  let index: ProjectIndex | undefined
  let pending = 0
  let next = Promise.resolve()
  const enabled = () => ctx.run === originalRun && ctx.connection === originalConnection &&
    ctx.run.kind === 'work' && !isTrustRestrictedRun(ctx.run) && !ctx.bridgedChild &&
    !isVirtualProjectId(projectId) && ctx.run.projectId === projectId && ctx.project.id === projectId &&
    ctx.project.path === path && projectKindOf(ctx.project) === kind && options.current() &&
    mapRole(ctx.roles.find(r => r.id === roleId)) && ctx.callerCurrent?.('root') !== false
  const lease = () => {
    const request = options.generation()
    const before = epoch
    return () => before === epoch && request === options.generation() && enabled()
  }
  const open = async (current: () => boolean): Promise<MapSources | undefined> => {
    if (!current()) return
    if (kind === 'engagement') {
      const { openEngagementSources } = await import('./engagement')
      return openEngagementSources(ctx, current, options.readCharter)
    }
    const { openCodeSources } = await import('./sources')
    const source = await openCodeSources(ctx, current)
    if (source && current()) {
      rootIdentity ??= source.identity
      if (source.identity !== rootIdentity) { epoch++; return }
    }
    return source && {
      ...source, info: id => ({ title: id, kind: /\.(?:mdx?|rst)$/i.test(id) ? 'document' : 'code' })
    }
  }
  const check = async (refs: readonly string[]) => {
    if (!refs.length) return true
    if (!enabled() || refs.length > 6) return false
    const current = lease()
    try {
      const fresh = await open(current)
      if (!fresh) return false
      for (const ref of refs) {
        const expected = anchors.get(ref)
        if (!expected || (await fresh.read(expected.id))?.revision !== expected.revision) return false
      }
      return current()
    } catch { return false }
  }
  const lookup = async (request: MapRequest, current: () => boolean) => {
    if (!current()) return 'REFUSED: map access changed.'
    const followed = request.ref ? anchors.get(request.ref) : undefined
    if (request.ref && (!followed || request.file)) return 'REFUSED: use one current result ref or a project file.'
    if (request.line && ((!followed && !request.file) || request.mode === 'impact'))
      return 'REFUSED: choose a ref or file for a line lookup.'
    if (followed) request = { ...request, file:followed.id,
      line:request.line ?? (!request.query && !request.mode ? followed.line : undefined) }
    const { ProjectIndex } = await import('./index')
    if (!current()) return 'REFUSED: this turn ended.'
    // The physical identity and grants must be known before taking a
    // previous catalog. Each new lookup still lists and rechecks the files.
    const initial = await open(current)
    if (!initial || !current()) return 'REFUSED: current project sources are unavailable.'
    index ??= (rootIdentity ? cache?.take(rootIdentity) : undefined) ?? new ProjectIndex()
    const remembered = new Set(options.remembered?.() ?? [])
    const keys = new Set([...remembered].map(x => x.split(':')[0]))
    const issued = new Map<MapAnchor,string>()
    let firstOpen = true
    const result = await index.query(async () => {
      if (!firstOpen) return open(current)
      firstOpen = false
      return initial
    }, request, {
      current, followed, redact: options.redact,
      ...(remembered.size ? { recalled: (id:string, revision:string) => {
        const key = sourceKey(id)
        if (!keys.has(key)) return undefined
        return remembered.has(key + ':' + digest(projectId, revision)) ? 'current' as const : 'changed' as const
      } } : {}),
      reference(a) {
        const prior = [...anchors].find(([,old]) => old.id === a.id && old.revision === a.revision && old.line === a.line && old.mode === a.mode)
        const key = prior?.[0] ?? 'm' + ++sequence
        issued.set(a,key)
        return key
      }
    })
    if (!current()) return 'REFUSED: the project or user turn changed during lookup.'
    if (remembered.size) {
      const retained = new Set(options.remembered?.() ?? [])
      if ([...remembered].some(key=>!retained.has(key)))
        return 'REFUSED: project feedback changed. Repeat the lookup with current evidence.'
    }
    for (const a of result.anchors) {
      const id = issued.get(a)!
      anchors.delete(id)
      anchors.set(id,a)
    }
    while (anchors.size > 128) anchors.delete(anchors.keys().next().value!)
    // Keep only fingerprints of the lookup and its best result. Binding
    // is conservative, confined to this turn and never copies the result.
    const first = result.anchors[0]
    if (first && !result.partial && first.mode !== 'outline') {
      const ref = issued.get(first)!
      const words = subjects(request.query ?? first.label)
      if (words.length) {
        topics.delete(ref)
        topics.set(ref,{ generation:options.generation(), words })
        while (topics.size > 16) topics.delete(topics.keys().next().value!)
      }
    }
    // Revalidate access, hashes and the ranking before deduplicating. Keep
    // only fingerprints. A new user turn or a changed result always wins.
    const key = digest(String(options.generation()),request.query ?? '',request.file ?? '',
      request.ref ?? '',request.mode ?? '',String(request.line ?? ''),String(request.budget ?? ''))
    const packet = digest(result.text)
    const repeated = !request.fresh && !result.partial && !!result.anchors.length && packet === packets.get(key)
    packets.delete(key)
    packets.set(key,packet)
    while (packets.size > 32) packets.delete(packets.keys().next().value!)
    if (repeated) {
      const summary = JSON.stringify({ unchanged:result.anchors.map(a => issued.get(a)),
        next:'Use a ref with line to focus, or fresh for a full repeat.' })
      if (summary.length < result.text.length) return summary
    }
    return result.text
  }
  return {
    async lookup(request) {
      if (!enabled() || pending >= 6) return 'REFUSED: the project map is unavailable or busy.'
      for (const value of [request.query,request.file]) {
        if (value && (hiddenCharIn(value) || isUnsafeMapText(value) || options.redact(value) !== value || maskKeyLike(value) !== value))
          return 'REFUSED: leave credentials and hidden characters out of map requests.'
      }
      const current = lease()
      pending++
      // One scan at a time per run. A queued request gets the first one's
      // parsing work but rechecks current sources before returning results.
      const work = next.then(() => lookup(request,current))
      next = work.then(() => {}, () => {})
      try { return await work }
      catch { return 'REFUSED: current project sources could not be verified. Use permitted direct tools instead.' }
      finally { pending-- }
    },
    suggest(objective) {
      if (!enabled()) return []
      const target = new Set(subjects(objective))
      const generation = options.generation()
      let score = 0, ref = ''
      for (const [key,topic] of topics) {
        const entry = anchors.get(key)
        if (!entry || topic.generation !== generation) continue
        const direct = entry.id.includes('/') && objective.includes(entry.id)
        const matched = topic.words.filter(w=>target.has(w)).length
        if (!direct && (matched < 2 || matched < topic.words.length * 0.75)) continue
        const candidate = direct ? 100 : matched
        if (candidate >= score) { score=candidate; ref=key }
      }
      return ref ? [ref] : []
    },
    check,
    signatures(refs) {
      if (!enabled() || refs.some(r => !anchors.has(r))) return
      return [...new Set(refs.map(r => signature(anchors.get(r)!)))]
    },
    modes(refs) {
      const modes = new Set<MapMode>()
      for (const key of refs) {
        const anchor = anchors.get(key)
        if (anchor) modes.add(anchor.mode)
      }
      return [...modes]
    },
    clear() {
      epoch++
      anchors.clear()
      packets.clear()
      topics.clear()
      if (index && (pending || !rootIdentity || !cache?.release(rootIdentity,index))) index.clear()
      index = undefined
    }
  }
}
