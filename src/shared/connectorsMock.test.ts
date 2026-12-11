import { describe, expect, it } from 'vitest'
import { MOCK_GITHUB_DEVICE_CLIENT_ID, connectorById, enableMockGitHubDeviceSignIn } from './connectors'

// Its own file: enableMockGitHubDeviceSignIn changes this module instance's catalog (vitest isolates files).
describe('enableMockGitHubDeviceSignIn (ORGAI_MOCK e2e only)', () => {
  it('swaps in the sign-in variants with the mock id, while no real id is set', () => {
    expect(connectorById('github')!.defaultVariant).toBe('readonly')
    expect(enableMockGitHubDeviceSignIn()).toBe(true)
    const gh = connectorById('github')!
    expect(gh.defaultVariant).toBe('signin-readonly')
    const auth = gh.variants[0].auth
    expect(auth.kind === 'oauthDevice' ? auth.clientId : undefined).toBe(MOCK_GITHUB_DEVICE_CLIENT_ID)
  })
})
