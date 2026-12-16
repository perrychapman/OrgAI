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

/**
 * The main button's words. The press that spends says so ("Run AI review"); the free check keeps "Check again" (walk 5 M3).
 * While a check runs the button is disabled and reads "Checking…" in both modes.
 */
export function checkButtonLabel(mode: CheckMode, working: boolean): string {
  if (working) return 'Checking…'
  return mode === 'ai' ? 'Run AI review' : 'Check again'
}

/** The note under the options, which the main button is described by. The AI line states the cost in words only: no figure exists, so none is shown. */
export function modeNote(mode: CheckMode): string {
  return mode === 'ai'
    ? 'AI review uses the model: it reads the repository and past runs to choose. Counts toward your usage.'
    : 'Quick check matches your library to each role by what the role does. Free, takes a few seconds.'
}

/**
 * The empty result of a quick check (walk 5 M4): what was checked, that nothing needs changing, and what to do next. The
 * words follow the mode on screen: with AI review already chosen the next step is the main button, else choosing it.
 * `scope` is "the whole team" or a role name. Pure.
 */
export function emptyCheckText(mode: CheckMode, scope: string): { heading: string; title: string; description: string; canChooseAi: boolean } {
  return {
    heading: `Nothing needs changing for ${scope}.`,
    title: 'The quick check matched your library to what each role does and found nothing missing.',
    description: mode === 'ai' ? 'Close this window, or press Run AI review for a closer look.' : 'Close this window, or choose AI review for a closer look.',
    canChooseAi: mode !== 'ai'
  }
}

/**
 * One line under "Also look outside your library" saying whether it changes what the chosen check costs. What the code
 * does (main/capabilities/service.ts `discoverSnap`, recommend.ts `RECOMMEND_PROMPT_MAX_CANDIDATES`): outside sources are
 * plain network fetches of public listings (MCP Registry, anthropics/skills, GitHub), never a model call, and an AI
 * review sends the model a capped list of candidates either way. So the toggle adds no charge to either check. What it
 * finds is unchecked by OrgAI.
 */
export function outsideNote(mode: CheckMode): string {
  return mode === 'ai'
    ? 'Looking outside adds no cost: it only reads public listings (MCP Registry, anthropics/skills, GitHub), and the AI review reads a capped list either way. What it finds is unverified.'
    : 'Looking outside stays free: it only reads public listings (MCP Registry, anthropics/skills, GitHub), no model. What it finds is unverified.'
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
