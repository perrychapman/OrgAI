import { describe, expect, it } from 'vitest'
import type { CliContext } from '../../types'
import { AUTHORIZE_TIMEOUT_MS, announcementLines } from './auth'

const ctx = (env: Record<string, string> = {}): CliContext => ({ env } as unknown as CliContext)

describe('orgai mcp auth announcements', () => {
  it('a device sign-in prints the page and the code, never an SSH forward', () => {
    const lines = announcementLines(ctx({ SSH_CONNECTION: '1 2 3 4' }), {
      target: { libraryId: 'mcpl_1' },
      url: 'https://github.com/login/device',
      openedBrowser: false,
      at: Date.now(),
      device: { userCode: 'WDJB-MJHT', expiresAt: Date.now() + 15 * 60_000 }
    })
    expect(lines).toEqual([
      'Open this page in a browser:',
      '  https://github.com/login/device',
      'and enter the code: WDJB-MJHT',
      'The code works for about 15 minutes.',
      'Waiting for the sign-in to finish (Ctrl+C cancels)...'
    ])
  })

  it('strips control characters from a code', () => {
    const lines = announcementLines(ctx(), { target: { libraryId: 'x' }, url: 'https://github.com/login/device', openedBrowser: true, at: 0, device: { userCode: 'AB\u001b[2JCD', expiresAt: Number.NaN } })
    expect(lines.join('\n')).not.toContain('\u001b')
    expect(lines[0]).toBe('Opened your browser. If it did not open, go to:')
    expect(lines).toHaveLength(4)
  })

  it('a browser sign-in is unchanged', () => {
    const lines = announcementLines(ctx(), { target: { libraryId: 'x' }, url: 'https://auth.example/authorize?x=1', openedBrowser: true, at: 0 })
    expect(lines[0]).toBe('Opened your browser to sign in. If it did not open, use this URL:')
  })

  it('waits longer than a device code lives', () => {
    expect(AUTHORIZE_TIMEOUT_MS).toBeGreaterThan(30 * 60_000)
  })
})
