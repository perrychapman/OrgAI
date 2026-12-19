import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { Session, WebContents } from 'electron'
import { microphonePermissions } from './voicePermissions'

it('requires a fresh audio-only main frame request in the same window', () => {
  const request = vi.fn()
  const check = vi.fn()
  const mic = microphonePermissions({ setPermissionCheckHandler: check, setPermissionRequestHandler: request } as unknown as Session, (_, url) => url === 'app')
  const wc = new EventEmitter() as WebContents
  const ask = (types = ['audio'], isMainFrame = true, requestingUrl = 'app', target = wc) => {
    const reply = vi.fn()
    request.mock.calls[0][0](target, 'media', reply, { mediaTypes: types, requestingUrl, isMainFrame })
    return reply.mock.calls[0][0]
  }
  const can = (mediaType: string) => check.mock.calls[0][0](wc, 'media', '', { mediaType, isMainFrame: true, requestingUrl: 'app' })
  expect(ask()).toBe(false)
  mic.arm(wc)
  expect(can('video')).toBe(false)
  expect(ask(['audio', 'video'])).toBe(false)
  expect(ask([])).toBe(false)
  expect(ask(undefined, false)).toBe(false)
  expect(ask(undefined, true, 'external')).toBe(false)
  expect(ask(undefined, true, 'app', {} as WebContents)).toBe(false)
  expect(ask()).toBe(true)
  expect(ask()).toBe(false)
  mic.arm(wc)
  mic.revoke(wc)
  expect(can('audio')).toBe(false)
  mic.arm(wc)
  wc.emit('did-start-loading')
  expect(ask()).toBe(false)
  vi.useFakeTimers()
  try {
    mic.arm(wc)
    vi.advanceTimersByTime(10001)
    expect(ask()).toBe(false)
  } finally { vi.useRealTimers() }
  mic.arm(wc)
  expect(can('audio')).toBe(true)
  mic.dispose()
  expect(can('audio')).toBe(false)
  expect(ask()).toBe(false)
  expect(() => mic.arm(wc)).toThrow()
})
