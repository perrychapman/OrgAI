import type { Project } from '@shared/types'

/**
 * Retired (P4, impl/P4.md): Chat's start screen is views/ChatView.tsx, which App.tsx routes Chat to. This stub only keeps the
 * dead Chat branch of views/LiveRunView.tsx compiling until P12 removes that branch and this file with it.
 */
export default function ChatStartPage(_props: { project: Project }): null {
  return null
}
