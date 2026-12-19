import { describe,it,expect,vi } from 'vitest'
import { AssignmentGuard,classifyFailure,recoveryMemory } from './recoveryPolicy'
import type { AgentInstance } from '@shared/types'
import type { Observation } from '@shared/learning'

const input = {roleId:'dev',brief:'Implement parser'}
function setup(activity?:string) {
  const agents = activity ? [{...input,id:'a',activity,state:'error'} as AgentInstance] : []
  const deps = {path:process.cwd(), agents:()=>agents, autonomy:'guided' as const,current:()=>true,
    approve:vi.fn(async()=>true),note:vi.fn(),sleep:vi.fn(async()=>{})}
  return {deps,agents,guard:new AssignmentGuard(deps)}
}
describe('report recovery',()=>{
  it('keeps complete assignment identity after registration and releases exactly once',async()=>{
    const {guard,agents}=setup()
    const long = {...input,brief:'a'.repeat(8000)+' distinct task'}
    const original=await guard.prepare(long)
    original.release('worker')
    agents.push({...long,id:'worker',brief:'a'.repeat(100),state:'thinking'} as AgentInstance)
    expect((await guard.prepare(long)).denial).toContain('active')
    expect((await guard.prepare({...long,brief:long.brief+' two'})).denial).toBeUndefined()
    agents[0].state='done'
    const again=await guard.prepare(long)
    original.release()
    expect((await guard.prepare(long)).denial).toContain('starting')
    again.release()
  })
  it('reserves while waiting, releases on failure and never starts from a stale decision', async()=>{
    const {deps}=setup()
    const guard=new AssignmentGuard({...deps,autonomy:'ask',current:()=>deps.current()})
    deps.approve.mockImplementationOnce(async()=>{deps.current=()=>false;return true})
    const first=guard.prepare(input)
    expect((await guard.prepare(input)).denial).toMatch(/already/)
    expect((await first).denial).toMatch(/changed/)
    deps.current=()=>true
    const next=await guard.prepare(input)
    expect(next.denial).toBeUndefined()
    next.release()
    expect(deps.approve).toHaveBeenCalledTimes(2)
  })
  it('refuses a missing workspace and refuses an active duplicate', async()=>{
    const {deps,agents,guard}=setup('working')
    agents[0].state='thinking'
    expect((await guard.prepare(input)).denial).toMatch(/active/)
    agents.pop()
    deps.path='nonexistent-orgai-test-path'
    expect((await guard.prepare(input)).denial).toMatch(/directory/)
  })
  it('bounds retries, waits for transient failures and avoids replaying writes',async()=>{
    const {deps,guard,agents}=setup('connection reset')
    const next=await guard.prepare(input)
    expect(next.guidance).toContain('Never replay')
    expect(deps.sleep).toHaveBeenCalledWith(500)
    next.release()
    agents.push({...agents[0],id:'b'})
    expect((await guard.prepare(input)).denial).toContain('stopped')
  })
  it.each(['permission denied','missing dependency','budget reached','merge conflict','model unavailable'])('does not retry %s unchanged',async message=>{
    expect((await setup(message).guard.prepare(input)).denial).toContain('stopped')
  })
  it('uses only fixed remedies with recent evidence',()=>{
    const row={at:100,recovered:true,failure:classifyFailure('permission denied SECRET')} as Observation
    expect(recoveryMemory([row],101)).toMatch(/authorized/)
    expect(recoveryMemory([row],101)).not.toContain('SECRET')
    expect(recoveryMemory([row],40*86400000)).toBe('')
  })
})
