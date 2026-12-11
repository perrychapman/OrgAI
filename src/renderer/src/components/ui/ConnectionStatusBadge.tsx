import type { ReactElement } from 'react'
import type { ConnectionStatus } from '@shared/types'
import { Status, type StatusState } from './Status'

export const CONNECTION_STATUS: Record<ConnectionStatus['state'], { state: StatusState; label: string }> = {
  disconnected: { state: 'idle', label: 'Not connected' },
  connecting: { state: 'working', label: 'Connecting' },
  connected: { state: 'done', label: 'Connected' },
  error: { state: 'failed', label: 'Error' }
}

/** Status label for a connection: dot plus words, never color alone. A thin wrapper on Status. */
export function ConnectionStatusBadge({ state, testId }: { state: ConnectionStatus['state']; testId?: string }): ReactElement {
  const m = CONNECTION_STATUS[state]
  return (
    <Status state={m.state} testId={testId}>
      {m.label}
    </Status>
  )
}
