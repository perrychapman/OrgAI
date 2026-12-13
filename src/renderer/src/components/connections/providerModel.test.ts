import { describe, expect, it } from 'vitest'
import type { ConnectionInfo } from '@shared/types'
import { TEST_STEP_LABELS, TEST_STEP_MS, howOf, providerName, rolesText, statusOf, testSteps, tileLine, usedByText } from './providerModel'

const builtin = (id: 'anthropic' | 'openai', over: Partial<ConnectionInfo> = {}, key = false): ConnectionInfo =>
  ({
    connection: id === 'anthropic' ? { id, auth: key ? { kind: 'apiKey', envVar: 'ANTHROPIC_API_KEY' } : { kind: 'subscription' }, tierModels: {} } : { id, auth: key ? { kind: 'apiKey', envVar: 'OPENAI_API_KEY' } : { kind: 'chatgpt' }, tierModels: {} },
    status: { state: 'connected' },
    isDefault: false,
    modelCount: 3,
    ...over
  }) as unknown as ConnectionInfo
const proxy = (over: Record<string, unknown> = {}, state = 'disconnected'): ConnectionInfo =>
  ({
    connection: { id: 'p1', kind: 'openai-compatible', name: 'Work gateway', anthropicBaseUrl: 'https://gw.example.com', tierModels: {}, ...over },
    status: { state },
    isDefault: false,
    modelCount: 0
  }) as unknown as ConnectionInfo

describe('provider facts', () => {
  it('names use the code words', () => {
    expect(providerName(builtin('anthropic'))).toBe('Anthropic')
    expect(providerName(builtin('openai'))).toBe('OpenAI')
    expect(providerName(proxy())).toBe('Work gateway')
  })
  it('status words and states, with Testing only while this pane tests a proxy', () => {
    expect(statusOf(builtin('anthropic'))).toEqual({ text: 'Connected', state: 'done' })
    expect(statusOf(builtin('openai', { status: { state: 'connecting' } } as Partial<ConnectionInfo>))).toEqual({ text: 'Signing in', state: 'working' })
    expect(statusOf(builtin('openai', { status: { state: 'error' } } as Partial<ConnectionInfo>))).toEqual({ text: 'Needs attention', state: 'failed' })
    expect(statusOf(proxy())).toEqual({ text: 'Not connected', state: 'idle' })
    expect(statusOf(proxy(), true)).toEqual({ text: 'Testing', state: 'working' })
    expect(statusOf(proxy({ enabled: false }))).toEqual({ text: 'Turned off', state: 'idle' })
    // A built-in provider never shows Testing.
    expect(statusOf(builtin('anthropic'), true).text).toBe('Connected')
  })
  it('how it connects', () => {
    expect(howOf(builtin('anthropic'))).toBe('Signed in with Claude Code')
    expect(howOf(builtin('anthropic', {}, true))).toBe('With an API key')
    expect(howOf(builtin('openai'))).toBe('Signed in with your ChatGPT plan')
    expect(howOf(builtin('openai', { status: { state: 'disconnected' } } as Partial<ConnectionInfo>))).toBe('ChatGPT sign-in')
    expect(howOf(builtin('anthropic', { status: { state: 'error' } } as Partial<ConnectionInfo>, true))).toBe('API key from an environment variable')
    expect(howOf(proxy({ litellmFeatures: true }))).toBe('A proxy you run · LiteLLM reporting')
    expect(howOf(proxy({ kind: 'litellm' }))).toBe('A proxy you run · LiteLLM reporting')
    expect(howOf(proxy({ kind: 'litellm', litellmFeatures: false }))).toBe('A proxy you run')
  })
  it('the tile line has no spend figure and counts from the code facts', () => {
    const line = tileLine(builtin('anthropic', { isDefault: true }), { used: 2, models: 9, plan: { pct: 61, resets: '2 h', label: 'weekly' } })
    expect(line).toBe('Default for new projects · Used by 2 projects · 9 models · Plan 61% used, resets in 2 h')
    expect(tileLine(proxy(), { used: 0, models: 0, plan: null })).toBe('Not used by a project')
    expect(tileLine(builtin('openai'), { used: 1, models: 1, plan: null })).toBe('Used by 1 project · 1 model')
    expect(line).not.toMatch(/\$/)
  })
  it('used-by text keeps five names', () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ name: `P${i}` }))
    expect(usedByText(many)).toBe('P0, P1, P2, P3, P4 (and 2 more)')
    expect(usedByText([{ name: 'A' }])).toBe('A')
  })
  it('roles per tier', () => {
    expect(rolesText(0)).toBe('')
    expect(rolesText(undefined)).toBe('')
    expect(rolesText(1)).toBe('Used by 1 role')
    expect(rolesText(3)).toBe('Used by 3 roles')
  })
})

describe('the timed cue over the one test call (B11)', () => {
  it('moves the now mark with time and holds on the last step', () => {
    const at = (ms: number): string[] => testSteps(ms).map((s) => s.state)
    expect(at(0)).toEqual(['now', 'todo', 'todo'])
    expect(at(TEST_STEP_MS)).toEqual(['todo', 'now', 'todo'])
    expect(at(TEST_STEP_MS * 2)).toEqual(['todo', 'todo', 'now'])
    expect(at(60_000)).toEqual(['todo', 'todo', 'now'])
    expect(at(-5)).toEqual(['now', 'todo', 'todo'])
    expect(testSteps(0).map((s) => s.label)).toEqual([...TEST_STEP_LABELS])
  })
  it('never reports a step as done: only the call’s own result rows can', () => {
    for (let ms = 0; ms < 20_000; ms += 137) expect(testSteps(ms).some((s) => s.state === 'done')).toBe(false)
  })
})
