import { useAppStore } from '../../../store/useAppStore'
import { confirmLeaveOutput } from '../OutputDetail'
import { revealOutputsTab } from '../revealOutputsTab'

/**
 * True when a mounted run view has an eligible output pane. The overlay slot exists for every live run; only an eligible
 * run's pane marks its anchor. When false, an open falls back to the Files tab, which lives in the conversation dock.
 */
export function outputPaneAvailable(): boolean {
  return !!document.querySelector('.output-pane-anchor[data-eligible=true]')
}

/**
 * An explicit open from outside the pane (transcript Show, the RunMeta chips; outputs-viewer.md 2.3): asks first when the
 * shown output has unsaved edits or a mark not kept, then opens the chain's pane on `outputId` (null: the shown or newest
 * one), clearing "closed by you". Where no run view with a stage is mounted, the Files tab opens instead (the old route).
 */
export function openOutputInPane(runId: string, outputId: string | null, keyboard: boolean): void {
  if (!outputPaneAvailable()) {
    useAppStore.getState().openRunOutput(runId, outputId)
    revealOutputsTab()
    return
  }
  void confirmLeaveOutput().then((ok) => {
    if (ok) useAppStore.getState().openOutputPane(runId, outputId, { by: 'user', keyboard })
  })
}
