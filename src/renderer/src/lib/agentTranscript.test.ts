import { expect, it } from 'vitest'
import type { AgentInstance, TranscriptEntry } from '@shared/types'
import { agentFeed, itemId, windowStart, WINDOW_SIZE } from './agentTranscript'

const entry = (agentId: string, at: number): TranscriptEntry => ({
  id: String(at), agentId, at, block: { kind: 'text', text: agentId + ' action' }
})
const member = (id: string) => ({
  summary: { id, startedAt: 0, status: 'finished' as const },
  agents: { report: { id: 'report', name: 'Worker', parentId: 'root', startedAt: 2, endedAt: 4, result: 'Done' } as AgentInstance },
  transcript: [entry('root', 1), entry('report', 2), entry('other', 3)]
})

it('shows a lead just its own messages and a direct report summary', () => {
  const feed = agentFeed([member('one')], 'root')
  expect(feed).toHaveLength(2)
  expect(JSON.stringify(feed)).toContain('Worker · Finished · Done')
  expect(JSON.stringify(feed)).not.toMatch(/report action|other action/)
})
it('isolates a report in its original session even with reused ids', () => {
  expect(agentFeed([member('one'), member('two')], 'report', 'one')).toEqual([
    { kind: 'entry', runId: 'one', entry: entry('report', 2) }
  ])
})
it('reaches older entries past the old cap and retains an anchor on append', () => {
  const transcript = Array.from({ length: 6000 }, (_, i) => entry('root', i))
  const feed = agentFeed([{ ...member('one'), agents: {}, transcript }], 'root')
  expect(windowStart(feed, null)).toBe(6000 - WINDOW_SIZE)
  expect(windowStart(feed, itemId(feed[0]))).toBe(0)
  expect(windowStart([...feed, feed[0]], itemId(feed[200]))).toBe(200)
})
