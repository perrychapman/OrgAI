import { describe, expect, it } from 'vitest'
import { AGENT_STATE_WORD, CANVAS_DRAWER_KEY, agentStateWord, detailsOmit, liveDuration, wallTickMs, readDrawerCollapsed, stepsLabel, tokensLabel, wallTimeLabel, writeDrawerCollapsed } from './runDetails'

describe('run details wording', () => {
  it('names every agent state in plain words', () => {
    expect(agentStateWord('thinking')).toBe('Thinking')
    expect(agentStateWord('tool')).toBe('Using a tool')
    expect(agentStateWord('error')).toBe('Failed')
    for (const w of Object.values(AGENT_STATE_WORD)) expect(w).toMatch(/^[A-Z][a-z ]+$/)
  })

  it('an unknown state keeps its own word, an empty one reads Unknown', () => {
    expect(agentStateWord('compacting')).toBe('Compacting')
    expect(agentStateWord('')).toBe('Unknown')
  })

  it('wall time says whether the run is still going', () => {
    expect(wallTimeLabel('20s', true)).toBe('Running for 20s')
    expect(wallTimeLabel('1m 4s', false)).toBe('Ran for 1m 4s')
    expect(wallTimeLabel('', true)).toBe('')
    expect(wallTimeLabel('20s', 'open')).toBe('Open for 20s')
    expect(wallTimeLabel('20s', 'working')).toBe('Running for 20s')
    expect(wallTimeLabel('20s', 'ended')).toBe('Ran for 20s')
  })

  it('live duration: seconds for a minute, then minutes, then hours; the tick follows the precision', () => {
    expect(liveDuration(45_400)).toBe('45s')
    expect(liveDuration(12 * 60_000 + 59_000)).toBe('12 min')
    expect(liveDuration(65 * 60_000)).toBe('1h 5m')
    expect(liveDuration(-1)).toBe('')
    expect(wallTickMs(59_999)).toBe(1000)
    expect(wallTickMs(60_000)).toBe(15_000)
  })

  it('tokens and steps', () => {
    expect(tokensLabel('42k', '5')).toBe('42k in, 5 out')
    expect(stepsLabel(0, 3)).toBe('0 of 3 steps')
    expect(stepsLabel(1, 1)).toBe('1 of 1 step')
  })
})

describe('detailsOmit: no fact twice on screen, none lost', () => {
  it('drops model and permission while the composer row shows both', () => {
    expect(detailsOmit({ composerShown: true, settingsRow: true, permissionControl: true })).toEqual({ model: true, permission: true })
  })
  it('keeps permission when the row has no permission control (a run that can only start anew)', () => {
    expect(detailsOmit({ composerShown: true, settingsRow: true, permissionControl: false })).toEqual({ model: true, permission: false })
  })
  it('keeps both when the composer is hidden or has no settings row', () => {
    expect(detailsOmit({ composerShown: false, settingsRow: true, permissionControl: true })).toEqual({ model: false, permission: false })
    expect(detailsOmit({ composerShown: true, settingsRow: false, permissionControl: true })).toEqual({ model: false, permission: false })
  })
})

describe('canvas drawer preference', () => {
  const store = (): Storage & { data: Record<string, string> } => {
    const data: Record<string, string> = {}
    return {
      data,
      getItem: (k: string) => (k in data ? data[k] : null),
      setItem: (k: string, v: string) => void (data[k] = v),
      removeItem: (k: string) => void delete data[k],
      clear: () => undefined,
      key: () => null,
      length: 0
    } as unknown as Storage & { data: Record<string, string> }
  }
  it('round-trips the collapsed choice and clears it on expand', () => {
    const s = store()
    expect(readDrawerCollapsed(s)).toBe(false)
    writeDrawerCollapsed(s, true)
    expect(s.data[CANVAS_DRAWER_KEY]).toBe('collapsed')
    expect(readDrawerCollapsed(s)).toBe(true)
    writeDrawerCollapsed(s, false)
    expect(CANVAS_DRAWER_KEY in s.data).toBe(false)
  })
  it('a storage that throws reads as expanded and never throws', () => {
    const bad = { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') }, removeItem: () => { throw new Error('no') } }
    expect(readDrawerCollapsed(bad)).toBe(false)
    expect(() => writeDrawerCollapsed(bad, true)).not.toThrow()
    expect(readDrawerCollapsed(undefined)).toBe(false)
  })
})
