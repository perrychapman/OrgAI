import { describe, expect, it } from 'vitest'
import { GITHUB_DEVICE_CLIENT_ID, connectorById, enableMockGitHubDeviceSignIn } from './connectors'

// Its own file: enableMockGitHubDeviceSignIn would change this module instance's catalog (vitest isolates files).
describe('enableMockGitHubDeviceSignIn (ORGAI_MOCK e2e only)', () => {
  it('is a no-op now that the real client id is set: the catalog keeps it', () => {
    const before = connectorById('github')!
    expect(before.defaultVariant).toBe('signin-readonly')
    expect(enableMockGitHubDeviceSignIn()).toBe(false)
    const gh = connectorById('github')!
    expect(gh).toBe(before)
    const auth = gh.variants[0].auth
    expect(auth.kind === 'oauthDevice' ? auth.clientId : undefined).toBe(GITHUB_DEVICE_CLIENT_ID)
  })
})
