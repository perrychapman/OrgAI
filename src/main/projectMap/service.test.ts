import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeCtx, project, role } from '../runtime/testHelpers'
import { createProjectMap } from './service'
import { ProjectMapPool } from './pool'

let base: string
vi.mock('../runtime/documentAccess', async (original) => {
  const m = await original<typeof import('../runtime/documentAccess')>()
  return { ...m, prepareReadGlobCheck: (sources: Parameters<typeof m.prepareReadGlobCheck>[0]) =>
    m.prepareReadGlobCheck({ ...sources, home: join(base, 'home'), managedFile: join(base, 'managed.json') }) }
})
beforeEach(() => { base = mkdtempSync(join(realpathSync.native(tmpdir()), 'orgai-map-service-')); mkdirSync(join(base, 'repo')) })
afterEach(() => rmSync(base, { recursive: true, force: true }))
function setup() {
  const root = join(base, 'repo')
  const path = join(root, 'a.ts')
  writeFileSync(path, 'export function alpha() {\n  return 42\n}\n')
  const p = project({ path: root, roles: [role({ id:'lead', slug:'lead', tools:['Read','Glob','Grep'] })] })
  let generation = 1, current = true
  const ctx = fakeCtx({ project:p, controlProtectedPaths: () => [join(base,'control')] })
  const options = { current: () => current, generation: () => generation, readCharter: () => undefined, redact: (s:string) => s }
  const map = createProjectMap(ctx, options)
  return { map, path, ctx, options, next: () => generation++, revoke: () => { current = false } }
}
function first(text: string) { return JSON.parse(text).results[0] as {ref:string; file:string; changed?:boolean; lines?:string[]} }

describe('createProjectMap', () => {
  it('follows refs and lines, deduplicates repeats, supports fresh, and checks changed evidence', async () => {
    const f = setup()
    const request = { file:'a.ts', query:'alpha' }
    const initial = await f.map.lookup(request)
    const ref = first(initial).ref
    expect(await f.map.check([ref])).toBe(true)
    expect(f.map.signatures([ref])).toHaveLength(1)
    expect(f.map.modes([ref])).toEqual(['find'])
    expect(JSON.parse(await f.map.lookup(request)).unchanged).toContain(ref)
    expect(first(await f.map.lookup({ ...request, fresh:true })).file).toBe('a.ts')
    expect(first(await f.map.lookup({ ref, line:2 })).lines?.join('\n')).toContain('return 42')
    writeFileSync(f.path, 'export function alpha() {\n  return 99\n}\n')
    expect(await f.map.check([ref])).toBe(false)
    const changed = first(await f.map.lookup({ ref, line:2 }))
    expect(changed.changed).toBe(true)
    expect(changed.lines?.join('\n')).toContain('return 99')
    f.next()
    expect(first(await f.map.lookup(request)).file).toBe('a.ts')
    f.revoke()
    expect(await f.map.check([changed.ref])).toBe(false)
    expect(await f.map.lookup(request)).toMatch(/^REFUSED/)
  })

  it('rejects revoked file access and cancels a superseded lease', async () => {
    const f = setup()
    const ref = first(await f.map.lookup({file:'a.ts'})).ref
    mkdirSync(join(base, 'repo', '.claude'))
    writeFileSync(join(base, 'repo', '.claude', 'settings.json'), JSON.stringify({permissions:{deny:['Read(a.ts)']}}))
    expect(await f.map.check([ref])).toBe(false)
    const pending = f.map.lookup({file:'a.ts'})
    f.next()
    expect(await pending).toMatch(/^REFUSED/)
  })
})

describe('persisted project evidence', () => {
  it('withdraws old rankings when feedback is forgotten during an asynchronous lookup',async()=>{
    const f=setup()
    const ref=first(await f.map.lookup({query:'alpha'})).ref
    let prior=f.map.signatures([ref])!
    const next=createProjectMap(f.ctx,{...f.options,remembered:()=>{
      const visible=prior
      queueMicrotask(()=>{prior=[]})
      return visible
    }})
    expect(await next.lookup({query:'alpha'})).toContain('REFUSED: project feedback changed')
    expect(await next.check(['m1'])).toBe(false)
    expect(await next.lookup({query:'alpha'})).not.toContain('previouslyUsed')
  })
  it('automatically links a close lookup to a new objective until the user changes direction', async()=>{
    const f=setup()
    const ref=first(await f.map.lookup({query:'alpha ledger verification'})).ref
    expect(f.map.suggest?.('Check alpha ledger verification now')).toEqual([ref])
    expect(f.map.suggest?.('Check the ledger')).toEqual([])
    f.next()
    expect(f.map.suggest?.('Check alpha ledger verification now')).toEqual([])
  })

  it('leases only idle, same-scope indexes, never handles, and respects clear even for a late finish', async()=>{
    const f=setup()
    const pool=new ProjectMapPool()
    const acquire=()=>pool.lease('p1','profile')
    const map=createProjectMap(f.ctx,{...f.options, cache:acquire()})
    const release=vi.fn()
    const ref=first(await map.lookup({query:'alpha'})).ref
    expect(acquire().take('different-root')).toBeUndefined()
    map.clear()
    const claim=acquire()
    const take=vi.spyOn(claim,'take')
    const next=createProjectMap(f.ctx,{...f.options,cache:claim})
    expect(await next.check([ref])).toBe(false)
    writeFileSync(f.path,'export function beta() { return 50 }')
    expect(await next.lookup({query:'alpha'})).not.toContain('return 42')
    expect(take.mock.results[0].value).toBeDefined()
    expect(await next.lookup({query:'beta'})).toContain('return 50')
    pool.clear('p1')
    release.mockImplementation(claim.release)
    const ended=createProjectMap(f.ctx,{...f.options,cache:{take:claim.take,release}})
    await ended.lookup({query:'beta'})
    ended.clear()
    expect(release).toHaveReturnedWith(false)
    next.clear()
    expect(acquire().take(take.mock.calls[0][0])).toBeUndefined()
  })
  it('never renews a handle after replacing a project root with an identical tree', async()=>{
    const f=setup()
    const ref=first(await f.map.lookup({query:'alpha'})).ref
    renameSync(join(base,'repo'),join(base,'old'))
    mkdirSync(join(base,'repo'))
    setup()
    expect(await f.map.check([ref])).toBe(false)
    expect(await f.map.lookup({query:'alpha'})).toMatch(/^REFUSED/)
  })
  it('recalls only the matching current revision across map instances', async () => {
    const f = setup()
    const ref = first(await f.map.lookup({query:'alpha'})).ref
    const remembered = f.map.signatures([ref])!
    expect(remembered[0]).not.toContain('a.ts')
    const next = createProjectMap(f.ctx, { ...f.options, remembered: () => remembered })
    expect(JSON.parse(await next.lookup({query:'alpha'})).results[0].previouslyUsed).toBe(true)
    writeFileSync(f.path, 'export function alpha() { return 100 }')
    const revised = JSON.parse(await next.lookup({query:'alpha'})).results[0]
    expect(revised.previouslyUsed).toBeUndefined()
    expect(revised.lines.join('\n')).toContain('100')
  })

  it('indexes and revalidates engagement charter sources', async () => {
    let charter = '# Project charter\nProtect the customer ledger'
    const p = project({kind:'engagement', roles:[role({id:'lead', slug:'lead', tools:['Read','Glob','Grep']})]})
    const ctx = fakeCtx({project:p})
    const map = createProjectMap(ctx, {current:() => true, generation:() => 1, readCharter:() => charter, redact:s => s})
    const item = first(await map.lookup({query:'customer ledger'}))
    expect(item.file).toBe('engagement.md')
    expect(await map.check([item.ref])).toBe(true)
    charter = '# Project charter\nRevised customer ledger'
    expect(await map.check([item.ref])).toBe(false)
    expect(first(await map.lookup({ref:item.ref})).changed).toBe(true)
  })
})
