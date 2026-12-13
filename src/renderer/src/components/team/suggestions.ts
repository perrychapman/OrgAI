import type { AssistantResult } from '../../lib/capabilities'
import type { TeamSession } from '../../store/teamAssistant'

/**
 * The Suggestions pop-up's two ways to check (TeamAssistant.md section 4). `quick` is the free re-check
 * (`capabilities.review` with trigger 'manual', no model); `ai` is the AI review (`capabilities.recommend`, one model
 * completion on the user's plan). Quick is the default on every opening; the AI choice is never remembered.
 */
export type CheckMode = 'quick' | 'ai'

export const DEFAULT_CHECK_MODE: CheckMode = 'quick'

/** Which existing call a mode makes. Pure, so the mode-to-spend mapping is pinned by a test. */
export function checkCall(mode: CheckMode): { call: 'review' | 'recommend'; spends: boolean } {
  return mode === 'ai' ? { call: 'recommend', spends: true } : { call: 'review', spends: false }
}

/** The note under the options. The AI line states the cost in words only: no figure exists, so none is shown. */
export function modeNote(mode: CheckMode): string {
  return mode === 'ai'
    ? 'AI review reads the repository and past runs to choose. Counts toward your usage.'
    : 'Quick check matches your library to each role by what the role does. Free, takes a few seconds.'
}

/**
 * Open suggestions of the held result for the whole team: not dismissed (by recommendation or candidate), not applied,
 * and with an item to show. The bar's count; correct before the pop-up has ever been opened. Pure.
 */
export function openSuggestionCount(session: Pick<TeamSession, 'result' | 'cards' | 'dismissed' | 'dismissedCandidates'>): number {
  const r = session.result
  if (!r) return 0
  return r.recommendations.filter((rec) => !session.dismissed.includes(rec.id) && !session.dismissedCandidates.includes(rec.candidateId) && !!r.items[rec.candidateId] && !session.cards[rec.id]?.applied).length
}

/** "Checked just now · quick check" / "Checked at 14:05 · AI review" for the pop-up's title row; null with no result. Pure. */
export function checkedText(result: Pick<AssistantResult, 'origin' | 'freeOnly' | 'checkedAt'> | null, now: number, clock: (at: number) => string): string | null {
  if (!result?.checkedAt) return null
  const at = Date.parse(result.checkedAt)
  if (!Number.isFinite(at)) return null
  const kind = result.origin === 'recommend' || !result.freeOnly ? 'AI review' : 'quick check'
  const when = now - at < 60_000 ? 'just now' : `at ${clock(at)}`
  return `Checked ${when} · ${kind}`
}

/**
 * The accordion's open suggestion: the one the user opened while it is still open in the list, else the first open one.
 * `ids` are the open (not applied, not dismissed) suggestions in list order. Pure.
 */
export function openSuggestion(ids: readonly string[], chosen: string | null, before: readonly string[] = []): string | null {
  if (chosen && ids.includes(chosen)) return chosen
  // The open one was applied or dismissed: the next one after it opens (else the one before it).
  const at = chosen ? before.indexOf(chosen) : -1
  if (at >= 0) {
    const after = before.slice(at + 1).find((id) => ids.includes(id))
    if (after) return after
    const prior = before
      .slice(0, at)
      .reverse()
      .find((id) => ids.includes(id))
    if (prior) return prior
  }
  return ids[0] ?? null
}

/** A held Enter or Space repeats its keydown: a repeat must never start (or cancel) a check. */
export function isRepeatActivation(e: { key: string; repeat: boolean }): boolean {
  return e.repeat && (e.key === 'Enter' || e.key === ' ')
}
