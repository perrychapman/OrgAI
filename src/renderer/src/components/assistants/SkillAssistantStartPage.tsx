import type { Project } from '@shared/types'

/**
 * Retired (P4, impl/P4.md): the Skills helper's start screen is views/ChatView.tsx, which App.tsx routes the helper to. This
 * stub only keeps the dead helper branch of views/LiveRunView.tsx compiling until P12 removes that branch and this file.
 */
export default function SkillAssistantStartPage(_props: { project: Project }): null {
  return null
}
