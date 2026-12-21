import { activeRun, pendingDecisionCount, useAppStore, type RunState } from '../../store/useAppStore'
import { readVoice, type VoicePreferences } from './voicePlayback'
import { cancelVoice, discardVoice } from './voiceSession'

/** A short, local cue for someone away from the screen. Never read decision
 * contents or turn a spoken response into an approval. */
function attention(run: RunState): string {
  if (run.questions.length) return 'I have a question for you. Please answer it in OrgAI.'
  if (pendingDecisionCount(run)) return 'I need your approval in OrgAI before I can continue.'
  if (run.summary.status === 'error') return 'The run stopped with an error. I’ve left the details in OrgAI.'
  if (run.summary.hold || run.summary.status === 'paused') return 'The run is paused. Please check OrgAI.'
  return ''
}

/** A decision unmounts the conversation panel. Release its capture first, then
 * keep the one-off announcement scoped to the same foreground run and decision. */
export async function announceAttention(
  runId: string, owner: object, prefs: VoicePreferences, canSpeak: () => boolean
): Promise<void> {
  const state = useAppStore.getState()
  const run = activeRun(state)
  if (!run || run.summary.id !== runId) return
  const cue = attention(run)
  if (!cue) return
  const player = {}
  let stopped = false
  const valid = () => {
    const now = useAppStore.getState()
    const current = activeRun(now)
    return !stopped && current?.summary.id === runId && now.view === state.view &&
      !document.hidden && document.hasFocus() && !document.querySelector('dialog[open], [aria-modal="true"]') &&
      attention(current) === cue
  }
  const stop = () => {
    stopped = true
    discardVoice(player)
  }
  const check = () => { if (!valid()) stop() }
  const unsubscribe = useAppStore.subscribe(check)
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') stop() }
  window.addEventListener('blur', stop)
  window.addEventListener('keydown', escape)
  document.addEventListener('visibilitychange', check)
  try {
    await cancelVoice(owner)
    if (valid() && canSpeak()) await readVoice(player, cue, prefs, () => {})
  } finally {
    unsubscribe()
    window.removeEventListener('blur', stop)
    window.removeEventListener('keydown', escape)
    document.removeEventListener('visibilitychange', check)
  }
}

export function needsAttention(run: RunState): boolean {
  return !!attention(run)
}
