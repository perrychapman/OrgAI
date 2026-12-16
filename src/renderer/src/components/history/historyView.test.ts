import { describe, expect, it } from 'vitest'
import { historyCsvFileName, historyCsvQuery, historySummary, loopKeys, outcomeMarkOf, periodSince, PULSE_MAX, rowMetaText, statusState } from './historyView'
import { inPeriod } from '../../lib/runHistory'

describe('statusState', () => {
  it('maps every shared run tone to a kit Status state', () => {
    expect(statusState('is-running')).toBe('working')
    expect(statusState('warn')).toBe('needs')
    expect(statusState('ok')).toBe('done')
    expect(statusState('danger')).toBe('failed')
    expect(statusState('paused')).toBe('paused')
    expect(statusState('stopped')).toBe('stopped')
    expect(statusState('idle')).toBe('idle')
  })
})

describe('rowMetaText', () => {
  it('puts the agent count before the result', () => {
    expect(rowMetaText(4, 'Running')).toBe('4 agents · Running')
    expect(rowMetaText(1, 'Finished · merged 445e280')).toBe('1 agent · Finished · merged 445e280')
  })
  it('leaves an unknown count out instead of writing 0', () => {
    expect(rowMetaText(null, 'Stopped')).toBe('Stopped')
    expect(rowMetaText(null, 'Stopped')).not.toMatch(/0 agents/)
  })
  it('drops the status word the Status column already shows, keeps what follows', () => {
    expect(rowMetaText(1, 'Stopped · Ended when OrgAI closed', 'Stopped')).toBe('1 agent · Ended when OrgAI closed')
    expect(rowMetaText(3, 'Finished · merged 445e280', 'Finished')).toBe('3 agents · merged 445e280')
    expect(rowMetaText(2, 'Finished', 'Finished')).toBe('2 agents')
    expect(rowMetaText(null, 'Finished', 'Finished')).toBe('')
    expect(rowMetaText(2, 'Failed · API error 529', 'Failed')).toBe('2 agents · API error 529')
  })
  it('a known zero is a real figure', () => {
    expect(rowMetaText(0, 'Finished')).toBe('0 agents · Finished')
  })
})

describe('outcomeMarkOf', () => {
  it('maps the five agent marks onto the four outcome marks', () => {
    expect(['done', 'error', 'working', 'waiting', 'idle'].map((m) => outcomeMarkOf(m as never))).toEqual(['done', 'failed', 'running', 'running', 'stopped'])
  })
})

describe('loopKeys', () => {
  it('lets only running and waiting rows loop, at most PULSE_MAX of them, in list order', () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ key: `k${i}`, word: i % 2 === 0 ? 'Running' : i % 3 === 0 ? 'Needs you' : 'Finished' }))
    const keys = loopKeys(rows)
    expect(keys.size).toBe(PULSE_MAX)
    expect(PULSE_MAX).toBe(12)
    expect(keys.has('k0')).toBe(true)
    expect(keys.has('k3')).toBe(true)
    expect(keys.has('k1')).toBe(false)
    expect(keys.has('k19')).toBe(false)
  })
})

describe('historySummary', () => {
  it('says what is listed and what is running', () => {
    expect(historySummary(14, 1, false)).toEqual({ lead: '14 runs', rest: '1 running now' })
    expect(historySummary(1, 0, false)).toEqual({ lead: '1 run', rest: '0 running now' })
    expect(historySummary(0, 0, true)).toEqual({ lead: 'No runs yet', rest: '' })
  })
})

describe('Export query', () => {
  const now = new Date(2026, 11, 13, 15, 30).getTime()
  it('all time sends no start and every run kind', () => {
    expect(historyCsvQuery('p1', 'all', now)).toEqual({ projectId: 'p1', kinds: ['work', 'setup', 'mcp-assist', 'skill-assist'] })
  })
  it('a period starts where the list filter starts (local midnight)', () => {
    const q = historyCsvQuery('p1', '7', now)
    expect(q.since).toBe(periodSince(now, 7))
    expect(q.since).toBe(new Date(2026, 11, 7).getTime())
    expect(inPeriod(q.since as number, '7', now)).toBe(true)
    expect(inPeriod((q.since as number) - 1, '7', now)).toBe(false)
  })
  it('file names drop characters a file name cannot hold', () => {
    expect(historyCsvFileName('Harbor: Notes/API', '30')).toBe('Harbor Notes API usage last 30 days.csv')
    expect(historyCsvFileName('  ', 'all')).toBe('Project usage all time.csv')
  })
})
