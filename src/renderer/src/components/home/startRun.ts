import { newRunDraftKey, useAppStore } from '../../store/useAppStore'
import { draftAfterHandoff } from '../../lib/projectHome'
import { holdEnterAfterHandoff } from '../Composer'

/**
 * Opens the project's New run page with the project's New run draft. Nothing is sent: the user starts the run there, with
 * the run settings in view. Home's docked box writes that same draft (text and images), so it hands over `text` ''; a quick
 * chip hands over its words, added after the draft on a new line unless they are already its end. Images are never dropped.
 *
 * `mode` is a one-shot for this opening (store `newRunMode`): the page opens in it, reads it once and clears it, and the
 * user's own sticky Team / Ask choice in storage is never touched.
 */
export function openNewRunWith(projectId: string, text: string, mode?: 'team' | 'ask'): void {
  const st = useAppStore.getState()
  if (st.selectedProjectId !== projectId) st.selectProject(projectId)
  const key = newRunDraftKey(projectId)
  const next = draftAfterHandoff(useAppStore.getState().composerDrafts[key], text)
  if (next) useAppStore.getState().setComposerDraft(key, next)
  useAppStore.getState().setNewRunMode(projectId, mode ?? null)
  // A quick second Enter (chat habit) must not send from the New run box before its settings are even seen.
  holdEnterAfterHandoff()
  useAppStore.getState().openDraft()
  requestAnimationFrame(() => requestAnimationFrame(() => useAppStore.getState().focusComposer()))
}
