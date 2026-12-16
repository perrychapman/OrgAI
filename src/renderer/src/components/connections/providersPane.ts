import { createContext, useContext } from 'react'
import type { ConnectionInfo, ConnectionLoginStart } from '@shared/types'

/**
 * State the AI providers pane keeps for its pop-ups, so it outlives a pop-up being closed (Providers.md 4.2 "Close while a
 * sign-in or test is running": the device code stays visible when the pop-up is reopened, a running proxy test keeps
 * its cue and its result is still announced).
 */
export interface OpenAISignIn {
  /** Shared across dialog reopenings while the login ID is still pending. */
  attempt?: AbortController
  method: 'browser' | 'deviceCode'
  start: ConnectionLoginStart | null
  signing: boolean
  error: string | null
}

export interface ProvidersPane {
  /** Proxy ids with a Test and connect in flight, and when it started (ms). */
  testing: Readonly<Record<string, number>>
  /** Run Test and connect for a proxy (the tile's Connect and the pop-up's button). Resolves with the new info, or null on failure. */
  testProxy: (id: string) => Promise<ConnectionInfo | null>
  /** The last Test and connect failure for a proxy (main's text, cleaned), until the next attempt. */
  testError: Readonly<Record<string, string>>
  clearTestError: (id: string) => void
  openai: OpenAISignIn
  setOpenAI: (patch: Partial<OpenAISignIn>) => void
}

export const ProvidersPaneContext = createContext<ProvidersPane>({
  testing: {},
  testProxy: async () => null,
  testError: {},
  clearTestError: () => undefined,
  openai: { method: 'browser', start: null, signing: false, error: null },
  setOpenAI: () => undefined
})

export function useProvidersPane(): ProvidersPane {
  return useContext(ProvidersPaneContext)
}
