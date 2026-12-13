import type { AnthropicConnection, ConnectionInfo, ModelTier, OpenAIConnection, ProxyConnection, UsageStatus } from '@shared/types'
import { isProxyConnection } from '@shared/types'
import type { ProgressStep } from '../ui/ProgressSteps'
import type { StatusState } from '../ui/Status'
import { PLAIN_TIER_WORD } from '../../lib/tierWords'

/**
 * Pure facts for the AI providers pane and its pop-ups (Providers.md): names, status words, the tile's one line, plan
 * limits from the store's usage, and the timed cue over a proxy test. No React, no store: the components and the tests
 * share it.
 */

/** The code's provider names (OPEN-QUESTIONS 5: the code's names, not the board's "Claude" / "OpenAI Codex"). */
export const BUILTIN_NAME: Record<string, string> = { anthropic: 'Anthropic', openai: 'OpenAI' }

export function providerName(c: ConnectionInfo): string {
  return isProxyConnection(c.connection) ? c.connection.name : (BUILTIN_NAME[c.connection.id] ?? c.connection.id)
}

/** Two-letter mark and its hue (a project colour token, so both themes hold): Anthropic h8, OpenAI h5, proxies h3. */
export function markOf(c: ConnectionInfo): { initials: string; hue: string } {
  if (c.connection.id === 'anthropic') return { initials: 'AN', hue: 'var(--project-8)' }
  if (c.connection.id === 'openai') return { initials: 'OA', hue: 'var(--project-5)' }
  return { initials: '', hue: 'var(--project-3)' }
}

export interface ProviderStatus {
  /** The code's words (Providers.md 3.1): Connected, Signing in, Testing, Needs attention, Not connected, Turned off. */
  text: string
  state: StatusState
}

/** Status of a provider; `testing` is true while this pane's Test and connect for a proxy is in flight. */
export function statusOf(c: ConnectionInfo, testing = false): ProviderStatus {
  const proxy = isProxyConnection(c.connection)
  if (proxy && testing) return { text: 'Testing', state: 'working' }
  if (proxy && (c.connection as ProxyConnection).enabled === false) return { text: 'Turned off', state: 'idle' }
  switch (c.status.state) {
    case 'connected':
      return { text: 'Connected', state: 'done' }
    case 'connecting':
      return { text: proxy ? 'Testing' : 'Signing in', state: 'working' }
    case 'error':
      return { text: 'Needs attention', state: 'failed' }
    default:
      return { text: 'Not connected', state: 'idle' }
  }
}

/** The word the pane's live region uses for a status change ("<name>: connected"). */
export const statusWord = (state: ConnectionInfo['status']['state']): string =>
  state === 'connected' ? 'connected' : state === 'connecting' ? 'connecting' : state === 'error' ? 'connection error' : 'not connected'

/** How this provider connects, in the code's words (tile tag and pop-up subtitle). */
export function howOf(c: ConnectionInfo): string {
  const conn = c.connection
  if (isProxyConnection(conn)) {
    const p = conn as ProxyConnection
    return (p.litellmFeatures ?? p.kind === 'litellm') ? 'A proxy you run · LiteLLM reporting' : 'A proxy you run'
  }
  const key = (conn as AnthropicConnection | OpenAIConnection).auth?.kind === 'apiKey'
  // "Signed in" only while it is: a provider that is not connected names the way it would sign in.
  if (c.status.state !== 'connected') return key ? 'API key from an environment variable' : conn.id === 'anthropic' ? 'Claude Code login' : 'ChatGPT sign-in'
  if (conn.id === 'anthropic') return key ? 'With an API key' : 'Signed in with Claude Code'
  return key ? 'With an API key' : 'Signed in with your ChatGPT plan'
}

/** "3 h 40 min" / "25 min" / "2 days" until a moment; null when past or unknown. */
export function untilText(at: number | null | undefined, now: number): string | null {
  if (!at || at <= now) return null
  const min = Math.round((at - now) / 60_000)
  if (min < 60) return `${Math.max(1, min)} min`
  const h = Math.floor(min / 60)
  if (h < 48) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`
  return `${Math.round(h / 24)} days`
}

/**
 * The plan window closest to its limit, from the provider's last usage report for this connection (plan sign-ins
 * only; API keys report none). Null when nothing was reported.
 */
export function planLimit(u: UsageStatus | undefined, now: number): { pct: number; resets: string | null; label: string } | null {
  if (!u || !u.available || u.authMode !== 'subscription') return null
  const wins = [
    ['five-hour', u.windows.fiveHour],
    ['weekly', u.windows.sevenDay]
  ] as const
  let best: { pct: number; resets: string | null; label: string } | null = null
  for (const [label, w] of wins) {
    if (!w || w.utilization === null) continue
    if (!best || w.utilization > best.pct) best = { pct: Math.round(w.utilization), resets: untilText(w.resetsAt, now), label }
  }
  return best
}

export interface PlanMeter {
  label: '5-hour window' | 'This week'
  /** 0..1, or null when the window was not reported (drawn as unknown, never as 0 %). */
  value: number | null
  /** "42 %" or "Not reported". */
  figure: string
  /** Text alternative for the meter. */
  sentence: string
}

/**
 * The Claude pop-up's Plan limits group (Providers.md 3.2, NEW-FUNCTIONALITY Part C row P14): hidden under an API key,
 * a muted line when a plan sign-in has no report yet, else the two windows. Unknown is never drawn as zero.
 */
export function planMeters(u: UsageStatus | undefined, apiKey: boolean, now: number): { kind: 'hidden' } | { kind: 'missing' } | { kind: 'meters'; meters: PlanMeter[] } {
  if (apiKey) return { kind: 'hidden' }
  if (!u || !u.available || u.authMode !== 'subscription') return { kind: 'missing' }
  const one = (label: PlanMeter['label'], w: UsageStatus['windows']['fiveHour']): PlanMeter => {
    const util = w && typeof w.utilization === 'number' && Number.isFinite(w.utilization) ? w.utilization : null
    if (util === null) return { label, value: null, figure: 'Not reported', sentence: `${label}: not reported` }
    const pct = Math.round(util)
    const resets = untilText(w?.resetsAt, now)
    return { label, value: Math.max(0, Math.min(1, util / 100)), figure: `${pct}%`, sentence: `${pct}% of the ${label === 'This week' ? 'weekly limit' : '5-hour window'}${resets ? `, resets in ${resets}` : ''}` }
  }
  const meters = [one('5-hour window', u.windows.fiveHour), one('This week', u.windows.sevenDay)]
  if (meters.every((m) => m.value === null)) return { kind: 'missing' }
  return { kind: 'meters', meters }
}

/**
 * The tile's one line, built from the code's facts (Providers.md 3.1): default marker, projects using it, model count,
 * plan use. No spend figure: there is no per-connection daily spend in the store (NEW-FUNCTIONALITY B10).
 */
export function tileLine(c: ConnectionInfo, facts: { used: number; models: number; plan: ReturnType<typeof planLimit> }): string {
  const parts = [
    c.isDefault ? 'Default for new projects' : '',
    facts.used === 0 ? 'Not used by a project' : `Used by ${facts.used} ${facts.used === 1 ? 'project' : 'projects'}`,
    c.status.state === 'connected' && facts.models ? `${facts.models} ${facts.models === 1 ? 'model' : 'models'}` : '',
    facts.plan ? `Plan ${facts.plan.pct}% used${facts.plan.resets ? `, resets in ${facts.plan.resets}` : ''}` : ''
  ]
  return parts.filter(Boolean).join(' · ')
}

/** "A, B, C (and N more)" for at most five names. */
export function usedByText(usedBy: { name: string }[]): string {
  const names = usedBy.slice(0, 5).map((u) => u.name)
  const more = usedBy.length - names.length
  return names.join(', ') + (more > 0 ? ` (and ${more} more)` : '')
}

/** The three steps the proxy pop-up shows while Test and connect runs (Providers.md 3.4). */
export const TEST_STEP_LABELS = ['Reaching the proxy', 'Checking the key', 'Listing models'] as const
/** How long each step of the cue holds before the next one takes the pulse. */
export const TEST_STEP_MS = 900

/**
 * The timed cue over the one test call (NEW-FUNCTIONALITY B11). Main reports no per-step events, so time only moves
 * the "now" mark along; no step is ever marked done (a tick would claim a result the call has not reported). The real
 * result rows (`checkLines`) replace the cue when the call returns. The last step holds until then.
 */
export function testSteps(elapsedMs: number): ProgressStep[] {
  const now = Math.min(TEST_STEP_LABELS.length - 1, Math.max(0, Math.floor(elapsedMs / TEST_STEP_MS)))
  return TEST_STEP_LABELS.map((label, i) => ({ label, state: i === now ? 'now' : 'todo' }))
}

/** Board hints for the four tiers (Providers.md 4.3); names are the shared plain words (OPEN-QUESTIONS 1). */
export const TIER_HINT: Record<ModelTier, string> = {
  top: 'Orchestrators and hard problems',
  deep: 'Senior roles',
  everyday: 'Most roles',
  fast: 'Lookups and simple edits'
}

export const tierWord = (t: ModelTier): string => PLAIN_TIER_WORD[t]

/** "Used by N roles" for a tier row, or '' when no role uses it. */
export function rolesText(n: number | undefined): string {
  return n ? `Used by ${n} ${n === 1 ? 'role' : 'roles'}` : ''
}
