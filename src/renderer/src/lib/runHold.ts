import type { RunHold as MainRunHold, RunHoldAction, RunHoldKind, RunPlan, RunSummary } from '@shared/types'
import { connectionLabel } from './connectionLabel'
import { formatUntil } from './layout'
import { money } from './usage'

/**
 * The hold actions that ask first (focus on Cancel, a confirmation that names what happens): each one starts a new
 * provider turn, raises a limit or skips a gate, so it can spend or weaken a check. Switching the model only moves focus,
 * and ending keeps the work.
 */
const HOLD_ACTIONS_THAT_ASK: ReadonlySet<RunHoldAction> = new Set<RunHoldAction>(['resume', 'addBudget', 'retry', 'skipReview'])

/** True when the card must confirm before this action runs. */
export function holdActionAsks(action: RunHoldAction): boolean {
  return HOLD_ACTIONS_THAT_ASK.has(action)
}

/**
 * What stopped a run, as the "what stopped the run" card shows it. Pure; the card owns actions and the clock.
 * The six kinds come from main (`RunSummary.hold`); 'failed' is the fallback for an ended run with an error and no hold.
 */
export type HoldKind = RunHoldKind | 'failed'
export type HoldTone = 'waiting' | 'retrying' | 'failed'

export interface HoldFact {
  label: string
  value: string
}

export interface RunHoldView {
  kind: HoldKind
  /** The state pill word. */
  word: string
  tone: HoldTone
  title: string
  text: string
  facts: HoldFact[]
  /** The reassurance at the right of the pill. */
  safe: string
  /** Exactly the actions main accepts (hold.actions); derived from the old summary fields when main sent no hold. */
  actions: RunHoldAction[]
  /** The run's own limit in USD for kind 'budget' / 'spend-limit' (the amount field's default). */
  limitUsd?: number
}

export interface HoldExtras {
  /** Wall clock for "in 12m"; defaults to Date.now(). */
  now?: number
  /** True while the run's session is open (a failure only holds a run that is no longer open). */
  sessionOpen?: boolean
}

type SummaryFields = Pick<RunSummary, 'status' | 'pausedUntil' | 'pauseReason' | 'autoResume' | 'error'> & { hold?: MainRunHold }
type PlanFields = Pick<RunPlan, 'status' | 'blockedReason'>

/** The provider hold's generic error sentence from main (runtime/runHold.ts providerHold); the card title says the same. */
const GENERIC_PROVIDER_ERROR = 'The provider could not be reached or answered with an error.'
const SAFE ='Nothing is lost while it waits'
const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const day = (at: number): string => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

const SCOPE_WORDS: Record<NonNullable<MainRunHold['budget']>['scope'], string> = {
  run: 'for this run',
  conversation: 'for this conversation',
  day: 'for today',
  month: 'for this month'
}

/** The known part of a spend: a real amount too small for two decimals reads "under $0.01", never "$0.00". */
function knownMoney(usd: number): string {
  return usd > 0 && usd < 0.005 ? 'under $0.01' : money(usd)
}

function usageFacts(summary: SummaryFields, now: number): HoldFact[] {
  const facts: HoldFact[] = []
  const until = summary.pausedUntil
  if (until) {
    facts.push({ label: summary.autoResume ? 'Resumes at' : 'Resets at', value: clock(until) })
    facts.push({ label: 'In', value: formatUntil(until, now) })
  }
  facts.push({ label: 'Auto-resume', value: summary.autoResume ? 'On' : 'Off' })
  return facts
}

/**
 * True when the run ended at a spending limit: a budget or spend-limit hold on a run that is not paused (a paused run waits
 * for its window to reset and resumes by itself, that is "Paused"). Main ends the session at a limit, so the run status
 * reads Stopped (runStatus: endedBy budget), its composer says the session ended and its agent finished in 'error' with the
 * provider's raw words. Every place that names this state uses the one word "Stopped" (walk M4).
 */
export function stoppedAtLimit(summary: { status: RunSummary['status']; hold?: Pick<MainRunHold, 'kind'> } | undefined | null): boolean {
  return !!summary && summary.status !== 'paused' && (summary.hold?.kind === 'budget' || summary.hold?.kind === 'spend-limit')
}

function fromHold(h: MainRunHold, summary: SummaryFields, now: number): RunHoldView {
  const since: HoldFact = { label: 'Since', value: day(h.since) }
  switch (h.kind) {
    case 'budget':
    case 'spend-limit': {
      const b = h.budget
      const facts: HoldFact[] = []
      const stopped = stoppedAtLimit(summary)
      const verb = stopped ? 'Stopped' : 'Paused'
      let title = h.kind === 'budget' ? `${verb} at the spending limit` : `${verb} at the project spending limit`
      let word = verb
      if (b?.unpriced) {
        // Stopped because the cost cannot be counted, not because the limit was used up: never say "Paused at the $X limit".
        title = 'Stopped: part of this run has no known price'
        word = 'Stopped'
        facts.push({ label: 'Known cost', value: knownMoney(b.spentUsd) }, { label: 'Limit', value: money(b.limitUsd) })
      } else if (b) {
        title = `${verb} at the ${money(b.limitUsd)} limit ${SCOPE_WORDS[b.scope]}`
        facts.push({ label: 'Spent', value: money(b.spentUsd) }, { label: 'Limit', value: money(b.limitUsd) })
        if (b.resetsAt) facts.push({ label: 'Resets', value: day(b.resetsAt) })
      }
      facts.push(since)
      // Defensive: an unpriced stop never offers "Add to the limit" (main refuses it too), even from a stale action list.
      const actions = b?.unpriced ? h.actions.filter((a) => a !== 'addBudget') : h.actions
      return { kind: h.kind, word, tone: 'waiting', title, text: h.reason, facts, safe: stopped ? 'Your work so far is kept' : SAFE, actions, limitUsd: b?.limitUsd }
    }
    case 'usage-limit':
      return {
        kind: h.kind,
        word: 'Paused',
        tone: 'waiting',
        title: 'Waiting for your plan limit to reset',
        text: h.reason,
        facts: [...usageFacts(summary, now), since],
        safe: SAFE,
        actions: h.actions
      }
    case 'provider': {
      const p = h.provider
      const facts: HoldFact[] = []
      // One line for both ("Anthropic, last worked Dec 1, 08:42 PM"): two tiles cost a row of the short tray for no gain.
      if (p?.connection && p.lastOkAt) facts.push({ label: 'Connection', value: `${connectionLabel(p.connection)}, last worked ${day(p.lastOkAt)}` })
      else if (p?.connection) facts.push({ label: 'Connection', value: connectionLabel(p.connection) })
      else if (p?.lastOkAt) facts.push({ label: 'Last worked', value: day(p.lastOkAt) })
      // The intro sentence is often the same text as the provider's answer; show it once.
      if (p?.error && !h.reason.toLowerCase().includes(p.error.trim().toLowerCase())) facts.push({ label: 'Last answer', value: p.error })
      // "Last worked" and "Since" are the same time when the run stopped on its first failure.
      if (!(p?.lastOkAt && day(p.lastOkAt) === since.value)) facts.push(since)
      return {
        kind: h.kind,
        word: 'Waiting',
        tone: 'waiting',
        title: p?.connection ? `Can't reach ${connectionLabel(p.connection)}` : "Can't reach the provider",
        // The title already says it could not be reached: the generic first sentence is dropped, the way out stays.
        text: p?.error && h.reason.startsWith(`${p.error} `) && p.error === GENERIC_PROVIDER_ERROR ? h.reason.slice(p.error.length + 1) : h.reason,
        facts,
        safe: SAFE,
        actions: h.actions
      }
    }
    case 'agent-failed': {
      const f = h.failed
      const facts: HoldFact[] = []
      if (f?.name) facts.push({ label: 'Agent', value: f.name })
      if (f?.costUsd !== undefined) facts.push({ label: 'Cost', value: money(f.costUsd) })
      facts.push(since)
      return { kind: h.kind, word: 'Failed', tone: 'failed', title: `${f?.name ?? 'An agent'} failed`, text: h.reason, facts, safe: 'The rest of the run is kept', actions: h.actions }
    }
    case 'plan-blocked':
      return {
        kind: h.kind,
        word: 'Waiting',
        tone: 'waiting',
        title: 'The orchestrator needs your decision',
        text: h.plan?.blockedReason ?? h.reason,
        facts: [since],
        safe: 'Automatic continues are stopped',
        actions: h.actions
      }
  }
}

/** What holds the run, or null. Main's `summary.hold` first; without one: a usage-limit pause, a blocked plan, then a failure. */
export function holdOf(summary: SummaryFields | undefined | null, plan?: PlanFields | null, extras: HoldExtras = {}): RunHoldView | null {
  if (!summary) return null
  const now = extras.now ?? Date.now()
  if (summary.hold) return fromHold(summary.hold, summary, now)

  if (summary.status === 'paused') {
    return {
      kind: 'usage-limit',
      word: 'Paused',
      tone: 'waiting',
      title: 'Waiting for your plan limit to reset',
      text: `${summary.pauseReason ?? 'The plan usage limit was reached.'} Other runs keep going.${
        summary.autoResume ? '' : ' Auto-resume is off.'
      }`,
      facts: usageFacts(summary, now),
      safe: SAFE,
      actions: ['resume', 'switchModel', 'end']
    }
  }

  if (plan?.status === 'blocked') {
    return {
      kind: 'plan-blocked',
      word: 'Waiting',
      tone: 'waiting',
      title: 'The orchestrator needs your decision',
      text: plan.blockedReason ?? 'It marked the plan blocked.',
      facts: [],
      safe: 'Automatic continues are stopped',
      actions: []
    }
  }

  if (!extras.sessionOpen && summary.error) {
    return { kind: 'failed', word: 'Failed', tone: 'failed', title: 'This run failed', text: summary.error, facts: [], safe: 'Your work so far is kept', actions: [] }
  }

  return null
}
