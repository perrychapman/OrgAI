import { describe, expect, it } from 'vitest'
import type { ConnectionInfo } from '@shared/types'
import { DEFAULT_APP_SETTINGS } from '@shared/defaults'
import { ASK_OPTIONS, WELCOME_DONE_KEY, askChoiceFor, welcomeContinueLabel, nextStage, prevStage, readWelcomeDone, writeWelcomeDone } from './welcome'

const info = (state: ConnectionInfo['status']['state']) => ({ status: { state } }) as ConnectionInfo

describe('welcome', () => {
  it('offers to continue without a connection while loading, offline or still signing in', () => {
    for (const list of [null, [], [info('disconnected'), info('error'), info('connecting')]]) {
      expect(welcomeContinueLabel(list, false)).toBe('Continue without connecting')
    }
  })
  it('recognizes a connected provider anywhere in the list and supports mock runs', () => {
    expect(welcomeContinueLabel([info('disconnected'), info('connected')], false)).toBe('Continue')
    expect(welcomeContinueLabel(null, true)).toBe('Continue')
  })
  it('chat skips the asking step; Back walks one step', () => {
    expect(nextStage(1, 'code')).toBe(2)
    expect(nextStage(2, 'chat')).toBe('start')
    expect(nextStage(2, 'engagement')).toBe(3)
    expect(nextStage(3, 'code')).toBe('start')
    expect(prevStage(3)).toBe(2)
    expect(prevStage(2)).toBe(1)
  })
  it('preselects only one of the three offered modes', () => {
    expect(ASK_OPTIONS.map((o) => o.mode)).toEqual(['default', 'acceptEdits', 'auto'])
    expect(askChoiceFor('acceptEdits')).toBe('acceptEdits')
    expect(askChoiceFor('bypassPermissions')).toBeNull()
    expect(askChoiceFor(undefined)).toBeNull()
  })
  it('reads step 3 names from permissionWords and marks one Recommended: the default', () => {
    expect(ASK_OPTIONS.map((o) => o.name)).toEqual(['Ask before risky actions', 'Edit freely, ask for commands', 'Go ahead within the rules'])
    expect(ASK_OPTIONS.filter((o) => o.recommended).map((o) => o.mode)).toEqual([DEFAULT_APP_SETTINGS.defaultPermissionMode])
    expect(ASK_OPTIONS.find((o) => o.mode === 'auto')?.engine).toBe('Unattended')
  })
  it('remembers that setup is done', () => {
    const m = new Map<string, string>()
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
    expect(readWelcomeDone(s)).toBe(false)
    writeWelcomeDone(s)
    expect(m.get(WELCOME_DONE_KEY)).toBe('1')
    expect(readWelcomeDone(s)).toBe(true)
    expect(readWelcomeDone(null)).toBe(false)
  })
})
