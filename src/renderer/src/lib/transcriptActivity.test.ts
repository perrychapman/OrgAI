import { describe, expect, it } from 'vitest'
import type { TranscriptEntry } from '@shared/types'
import { isRoutineReceipt, transcriptCalls, visibleHandoffs, waitingHint } from './transcriptActivity'

const item = (entry: TranscriptEntry, runId = 'now') => ({ kind: 'entry' as const, entry, runId })
const call = (name = 'Agent', agentId = 'root', id = 'launch'): TranscriptEntry => ({
  agentId, id: name + '-' + agentId, at: 1, block: { kind: 'tool_use', id, name, input: { name: 'alias', description: 'Check the release', prompt: 'not a label' } }
})
const result = (agentId = 'root', isError = false, content = 'OK'): TranscriptEntry => ({
  agentId, id: 'answer-' + agentId, at: 2, block: { kind: 'tool_result', toolUseId: 'launch', isError, content }
})
const child = { id: 'a', parentId: 'root', spawnToolUseId: 'launch', name: 'Tester', handle: 'tester-2' }

describe('one live handoff per launch', () => {
  it.each(['Agent','Task','spawn_agent','spawn_report'])('ties %s to the actual recipient, not a name or timestamp', (tool) => {
    const e = call(tool)
    const pairs = transcriptCalls([item(e)])
    const view = visibleHandoffs('now', { a:child }, pairs, [e])
    expect(view.labels.get(e)).toBe('Handed work to tester-2 · Check the release')
    expect([...view.represented]).toEqual(['handoff:a'])
    expect(e.block).toMatchObject({ input:{ name:'alias', prompt:'not a label' } })
  })
  it('never consumes a fallback when the matching call is out of view or from a different source', () => {
    const e = call()
    for (const other of [call('Agent','other'),call('Agent','root','different'),call('mcp__external__Agent'),call('Bash'),
      { ...e, source:'harness' as const }]) {
      const state = visibleHandoffs('now',{ a:child },transcriptCalls([item(other)]),[other])
      expect(state.represented.size).toBe(0)
    }
    expect(visibleHandoffs('now',{ a:child },transcriptCalls([item(e,'old')]),[e]).represented.size).toBe(0)
    expect(visibleHandoffs('now',{ a:child },transcriptCalls([item(e)]),[]).represented.size).toBe(0)
    expect(visibleHandoffs('now',{ a:{ ...child, spawnToolUseId:null } },transcriptCalls([item(e)]),[e]).represented.size).toBe(0)
  })
  it('keeps the generated specialist handle in details and the public assignment in the headline', () => {
    const e=call(), handle='check-the-release-s1-2'
    if (e.block.kind !== 'tool_use') throw new Error('fixture')
    e.block.input={ name:handle, description:'Check the release' }
    const pairs=transcriptCalls([item(e)])
    const view=visibleHandoffs('now',{a:{...child,name:'Check the release',handle}},pairs,[e])
    expect(view.labels.get(e)).toBe('Started “Check the release”')
    expect(e.block.input).toMatchObject({name:handle})
    const codex = { ...e, block:{ ...e.block, input:{ name:handle,description:'@specialist s1.2',prompt:'private' } } }
    const visible = visibleHandoffs('now',{a:{...child,name:'Check the release',handle}},transcriptCalls([item(codex)]),[codex])
    expect(visible.labels.get(codex)).toBe('Started “Check the release”')
    expect(visibleHandoffs('now',{a:{...child,handle}},pairs,[e]).labels.get(e)).toContain(handle)
  })
  it('preserves ambiguous spawns, failure and the original handoff', () => {
    const e = call()
    expect(visibleHandoffs('now',{ a:child },transcriptCalls([item(e),item(call())]),[e]).labels.size).toBe(0)
    expect(visibleHandoffs('now',{ a:child,b:{...child,id:'b'} },transcriptCalls([item(e)]),[e]).labels.size).toBe(0)
    expect(visibleHandoffs('now',{ a:child },transcriptCalls([item(e),item(result('root',true))]),[e]).labels.size).toBe(0)
  })
  it('matches the correct parent and keeps unsafe handles out of the headline', () => {
    const manager = call('Agent','branch')
    const lead = call('Agent','root')
    const pair = transcriptCalls([item(manager),item(lead)])
    const branch = {...child,parentId:'branch',handle:'untrusted\u202Emark'}
    const view = visibleHandoffs('now',{ a:branch },pair,[manager,lead])
    expect(view.labels.get(manager)).toBe('Handed work to Tester · Check the release')
    expect(view.labels.has(lead)).toBe(false)
  })
})

describe('receipts in a multi-agent conversation', () => {
  it('drops a repeated preview only if the complete report is already in view', () => {
    const launch = call(), end = result()
    const summary = (text:string):TranscriptEntry => ({ id:'report-summary:a', source:'harness', at:2, agentId:'root',
      block:{kind:'system',text:'Tester · Finished · '+text} })
    const pairs=transcriptCalls([item(launch),item(end)])
    const test=(visible:TranscriptEntry[])=>visibleHandoffs('now',{a:child},pairs,[launch,...visible]).repeated.has(launch)
    expect(test([summary('OK')])).toBe(true)
    expect(test([summary('OK but incomplete')])).toBe(false)
    expect(test([])).toBe(false)
    expect(test([{...summary('OK'),source:undefined}])).toBe(false)
    expect(test([{...summary('OK'),id:'report-summary:b'}])).toBe(false)
  })
  it('recognizes only the standalone harness hint and keeps other text unchanged', () => {
    const text='You are waiting on one report. Take a ready step yourself, or hand out the rest; waiting is slower than doing this alone.'
    const e:TranscriptEntry = {id:'note',agentId:'root',at:2,source:'harness',block:{kind:'system',text}}
    expect(waitingHint(e)).toBe(true)
    expect(waitingHint({...e,source:undefined})).toBe(false)
    expect(waitingHint({...e,block:{kind:'system',text:text+' A limit was reached.'}})).toBe(false)
    expect(waitingHint({...e,block:{kind:'system',text,detail:'detail'}})).toBe(false)
  })
  it('keeps equal call ids separate across agents and continued runs', () => {
    const lead = call('Agent'), a = result(), worker = call('Read','worker'), b = result('worker')
    const prior = call('Task'), c = result('root',true)
    const index = transcriptCalls([item(prior,'old'),item(c,'old'),item(lead),item(worker),item(b),item(a)])
    expect(index.resultFor.get(lead)).toBe(a)
    expect(index.resultFor.get(worker)).toBe(b)
    expect(index.resultFor.get(prior)).toBe(c)
    expect(index.nameFor.get(c)).toBe('Task')
    expect(index.nameFor.get(b)).toBe('Read')
    expect(index.nameFor.get(a)).toBe('Agent')
  })
  it('keeps missing and ambiguous results standalone', () => {
    const entry = item(call()), answer = item(result())
    for (const list of [[entry],[answer],[entry,entry,answer],[entry,answer,answer],[entry,item(result('worker'))]]) {
      const pairs = transcriptCalls(list)
      expect(pairs.nameFor.size).toBe(0)
      expect(pairs.resultFor.size).toBe(0)
    }
  })
  it('omits only exact routine acknowledgements and preserves wait, review and decline outcomes', () => {
    const standard = 'Specialist request recorded. See Plan for details.'
    expect(isRoutineReceipt('mcp__orgai__specialist',standard)).toBe(true)
    expect(isRoutineReceipt('orgai.specialist',standard)).toBe(true)
    expect(isRoutineReceipt('mcp__someone__specialist',standard)).toBe(false)
    expect(isRoutineReceipt('project_map','Project map consulted.')).toBe(true)
    for (const text of ['Updated inputs need a fresh check.', 'Waiting for the specialist.', standard+' Notice.', 'Specialist request declined.']) {
      expect(isRoutineReceipt('specialist',text)).toBe(false)
    }
  })
})
