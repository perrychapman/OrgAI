import type { ReactElement, ReactNode } from 'react'
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { formatDateTime } from '@shared/view/dates'
import { initials } from '../lib/layout'
import { Avatar, avatarInitials } from './ui/Avatar'
import { focusIsFree, keys } from '../lib/keysHeld'
import { resolveRunRole } from '../lib/runRoster'
import { useFrameCompact } from './layout/frameAnnounce'
import { selectedProject, useAppStore } from '../store/useAppStore'
import { Badge, type BadgeTone } from './ui/Badge'
import { Banner } from './ui/Banner'
import { Icon } from './ui/Icon'
import { RunLabel } from './RunLabel'
import { useMinuteNow, waitingAbsolute, waitingLabel } from '../lib/decisionCard'

/** How long a decision has waited: a relative time on a minute tick, the absolute time in the title and description. Nothing when unknown. */
function WaitingTime({ since }: { since: number | undefined }): ReactElement | null {
  const now = useMinuteNow()
  const label = waitingLabel(since, now)
  if (!label) return null
  const abs = waitingAbsolute(since)
  return (
    <span className="decision-waiting" data-testid="decision-waiting" title={abs ?? undefined}>
      <span aria-hidden="true">Waiting {label}</span>
      <span className="sr-only">{`Waiting ${label}${abs ? `. ${abs}` : ''}`}</span>
    </span>
  )
}

export type DecisionKind = 'permission' | 'rules' | 'question' | 'proposal' | 'install' | 'merge'

/**
 * Where a decision card is drawn (impl/P3.md "Card API"). Every card component (`PermissionCard`, `QuestionCard`, ...)
 * keeps its own answer logic and body and hands them to this frame through the `title` / children / `helper` /
 * `primary` / `secondary` / `deny` slots, so one source draws the card everywhere:
 *  - no provider (the default): the card shape the run view's tray and Chat use;
 *  - `message`: the Inbox's open message (header "<who> to you", project and run, subject, a body that is the one scroller,
 *    and the reply bar fixed at the bottom with Deny set apart).
 * The answer calls, the guards, the scope wording and the focus rules are the same in both.
 */
export interface DecisionSurface {
  surface: 'message'
  /** The project the message comes from (plain text). */
  projectName: string
}
const DecisionSurfaceContext = createContext<DecisionSurface | null>(null)
export const DecisionSurfaceProvider = DecisionSurfaceContext.Provider
/** The surface the card is drawn on; null is the default card. */
export function useDecisionSurface(): DecisionSurface | null {
  return useContext(DecisionSurfaceContext)
}

/** Every decision waits on the person, so every kind chip is amber (UI overhaul Components board); the word says which. */
const KIND: Record<DecisionKind, { label: string; tone: BadgeTone }> = {
  permission: { label: 'Permission', tone: 'attention' },
  rules: { label: 'Rule', tone: 'attention' },
  question: { label: 'Question', tone: 'attention' },
  proposal: { label: 'Proposal', tone: 'attention' },
  install: { label: 'New tool', tone: 'attention' },
  merge: { label: 'Review and merge', tone: 'attention' }
}

interface Props {
  kind: DecisionKind
  /** The run this decision belongs to (named above the header). */
  runId: string
  /** The asking agent's display name. */
  who?: string
  /** The asking agent's id; only used to tint the avatar with its role colour. */
  agentId?: string
  /** The action asked of the user, one line ("Run npm test"). Never the agent. The full text belongs in the body. */
  title: string
  /**
   * One line naming what the decision contains, under the title ("add github-issues, link mock-fs"). Shown at every
   * size, so a folded compact card still names its content. Untrusted text: plain React text only.
   */
  summary?: string
  /** When the decision was raised (epoch ms). Shows "Waiting 2 min" in the meta line; absent shows nothing. */
  waitingSince?: number
  /** Extra content at the end of the meta line (a time, a branch name, an outcome badge). */
  headerExtra?: ReactNode
  /** What the decision changes when that is not the run's own project (a Badge), before the run line. */
  target?: ReactNode
  /** Body: detail, capped in height with its own scroll. */
  children?: ReactNode
  /** Helper text after the body detail, in the same scroll region (scope explanations, never a tooltip). */
  helper?: ReactNode
  /** Footer, leftmost: the one primary action (a Button variant primary). */
  primary?: ReactNode
  /** Footer, after the primary: scope buttons or menu (secondary Buttons). */
  secondary?: ReactNode
  /** Footer, rightmost: the quiet danger button (Button variant danger). */
  deny?: ReactNode
  /**
   * Focus the Details toggle instead of the primary action while the body is collapsed (compact mode). For cards whose
   * title cannot show everything the user is approving (a multi-line shell command, a broad rule).
   */
  focusDetails?: boolean
  /**
   * The body is the action (a question's options and note): it shows at every size, also in compact mode. The Details
   * toggle then covers only the helper text, and is absent without one.
   */
  inline?: boolean
  /** Skip moving focus on mount (a card that is only a record, e.g. an answered install). */
  noAutoFocus?: boolean
  /**
   * Opens the folded body when its value changes (a mode that puts a field in the body). Ignored outside compact mode,
   * where the body is always open, and for 0 (the initial value).
   */
  expandSignal?: number
  /** A failed answer, shown above the footer so the buttons stay in place. */
  error?: string | null
  testId?: string
}

/**
 * Busy and error state for answering a decision. `submit` runs the (possibly async) answer: busy stays on while it is
 * in flight and after it succeeds (the card goes away), and clears with the error shown when it rejects.
 */
export function useDecisionAnswer(): { busy: boolean; error: string | null; submit: (run: () => void | Promise<void>) => Promise<void>; reset: () => void } {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = useCallback(async (run: () => void | Promise<void>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await run()
    } catch (e) {
      setBusy(false)
      const raw = e instanceof Error ? e.message : ''
      setError(raw.replace(/^(Error invoking remote method '[^']*': )?(Error: )?/, '') || 'The answer could not be delivered. Try again.')
    }
  }, [])
  const reset = useCallback(() => {
    setBusy(false)
    setError(null)
  }, [])
  return { busy, error, submit, reset }
}

/** True when `el` is a displayed box whose content is taller than it (a 1 px tolerance for rounding). Pure over the element. */
export function overflowsVertically(el: Pick<HTMLElement, 'scrollHeight' | 'clientHeight'> | null): boolean {
  return !!el && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1
}

/**
 * Whether the element's content overflows it, kept current as the box or its children resize (a disclosure opening, the
 * frame shrinking, a mode adding a field). Re-subscribes each render so new children are observed too.
 */
function useOverflows(ref: { current: HTMLElement | null }, active: boolean): boolean {
  const [over, setOver] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!active || !el) {
      setOver(false)
      return undefined
    }
    const read = (): void => setOver(overflowsVertically(el))
    read()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(read)
    ro.observe(el)
    for (const child of Array.from(el.children)) ro.observe(child)
    return () => ro.disconnect()
  })
  return over
}

/** Set by the tray stepper just before it swaps cards: the next card mount keeps focus where it is. */
export const decisionFocus = { suppress: false }

/**
 * THE RULE: no decision is ever answered by a key press that began before the card's action had focus. A card that took
 * focus under a held Enter would be answered by its key repeat. Every path that moves focus onto an answering button (this
 * card mounting, the Needs-you jump in LiveRunView, the go-to-decision menu action) goes through `whenKeysReleased`: while
 * a key is down focus rests on something that is not a button, and the button takes it after the last key-up, only if
 * focus is still free (`focusIsFree`) and the user is not typing elsewhere (`typingElsewhere`).
 */
export const keysAreHeld = (): boolean => keys.held()
export const whenKeysReleased = (fn: () => void): (() => void) => keys.whenReleased(fn)
export { focusIsFree }

const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'])
/** True when focus is in something the user types in (input, textarea, contenteditable: the composer included) outside the card. */
export function typingElsewhere(card: HTMLElement | null): boolean {
  const el = document.activeElement
  if (!(el instanceof HTMLElement) || card?.contains(el)) return false
  if (el instanceof HTMLTextAreaElement) return true
  if (el instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(el.type)
  return el.isContentEditable
}

/**
 * The one shape of every decision (spec 12.1): header (kind chip, who, what, run), a body that scrolls on its own, and
 * a footer that is always visible. On mount focus goes to the primary button (M15) unless the user is typing.
 */
export default function DecisionCard({ kind, runId, who, agentId, title, summary, waitingSince, headerExtra, target, children, helper, primary, secondary, deny, focusDetails, inline, noAutoFocus, expandSignal, error, testId }: Props): ReactElement {
  const ref = useRef<HTMLElement>(null)
  const k = KIND[kind]
  const surface = useDecisionSurface()
  const [expanded, setExpanded] = useState(false)
  const bodyId = useId()
  // Details only means something while the frame is compact; leaving compact mode must not leave it armed for a later shrink.
  const frameCompact = useFrameCompact()
  useEffect(() => {
    if (!frameCompact) setExpanded(false)
  }, [frameCompact])
  useEffect(() => {
    if (expandSignal && frameCompact) setExpanded(true)
  }, [expandSignal, frameCompact])
  const color = useAppStore((st) => {
    const run = st.runs[runId]
    const agent = agentId ? run?.agents[agentId] : undefined
    return agent?.roleId ? resolveRunRole(run?.roster, selectedProject(st)?.roles, agent.roleId, undefined)?.color : undefined
  })
  const hasBody = (children !== undefined && children !== null) || !!helper
  const hasDetails = inline ? !!helper : hasBody
  const bodyRef = useRef<HTMLDivElement>(null)
  // Proposals and plan questions can put many steps before the first control.
  const bodyScrolls = useOverflows(bodyRef, hasBody && (kind === 'proposal' || (kind === 'question' && !!focusDetails)))
  useEffect(() => {
    if (decisionFocus.suppress) {
      decisionFocus.suppress = false
      return
    }
    if (noAutoFocus) return
    const card = ref.current
    // A text field the user is in keeps focus, empty or not: a Send empties the composer just before a card can arrive,
    // so the card waits (the tray announces it; Tab, a click or the Needs-you jump reach it).
    if (!card || typingElsewhere(card)) return
    const take = (): void => {
      // The Details toggle is only displayed in compact mode (container query), where the body is collapsed.
      const details = focusDetails ? card.querySelector<HTMLElement>('.decision-details') : null
      if (details && details.offsetParent !== null && details.getAttribute('aria-expanded') !== 'true') {
        details.focus()
        return
      }
      if (kind === 'question' && focusDetails && bodyRef.current && bodyRef.current.scrollHeight > bodyRef.current.clientHeight) {
        // Start at the plan, not the first radio below it, even before the overflow observer runs.
        bodyRef.current.focus()
        return
      }
      const target =
        card.querySelector<HTMLElement>('.decision-footer .btn.primary:not([disabled])') ??
        card.querySelector<HTMLElement>('.decision-body input:not([disabled]), .decision-body textarea:not([disabled]), .decision-body summary, .decision-body button:not([disabled])') ??
        card.querySelector<HTMLElement>('.decision-footer button:not([disabled])')
      target?.focus()
    }
    if (!keysAreHeld()) {
      take()
      return
    }
    // A key is still down (an Enter that answered the card before this one): its repeat must not land on this card's
    // default button. Focus follows once every key is up, and only if the user has not gone anywhere else meanwhile.
    return whenKeysReleased(() => {
      if (card.isConnected && focusIsFree(document.activeElement, document.body) && !typingElsewhere(card)) take()
    })
    // Mount only: later renders (a body change) must not pull focus back.
  }, [noAutoFocus, focusDetails, kind])
  if (surface?.surface === 'message') {
    const when = typeof waitingSince === 'number' && waitingSince > 0 ? formatDateTime(waitingSince) : ''
    return (
      <article
        ref={ref}
        className={`decision-card is-message msg-pane kind-${kind}`}
        aria-label={`${k.label}: ${title}`}
        data-kind={kind}
        data-testid={testId}
      >
        <header className="msg-head decision-head">
          <Avatar initials={avatarInitials(who ?? k.label)} hue={color} size={36} />
          <div className="msg-from">
            <span className="msg-who">
              <span className="msg-who-name">{who ?? 'An agent'}</span> <span className="msg-to">to you</span>
            </span>
            <span className="msg-where">
              <span className="msg-project">{surface.projectName}</span>
              <span aria-hidden="true"> · </span>
              <RunLabel runId={runId} />
            </span>
          </div>
          {when && <span className="msg-when">{when}</span>}
        </header>
        <div
          ref={bodyRef}
          className="msg-body decision-body"
          id={bodyId}
          // A long proposal overflows: the body is then a named scroll region with one Tab stop, as on the card.
          tabIndex={bodyScrolls ? 0 : undefined}
          role={bodyScrolls ? 'group' : undefined}
          aria-label={bodyScrolls ? `${k.label} details, scrollable` : undefined}
          data-scrolls={bodyScrolls ? 'true' : undefined}
        >
          {error && (
            <div className="decision-error">
              <Banner tone="danger" title="The answer was not delivered">
                {error}
              </Banner>
            </div>
          )}
          <div className="msg-tags decision-meta">
            <Badge tone={k.tone}>{k.label}</Badge>
            {target}
            {headerExtra}
            <WaitingTime since={waitingSince} />
          </div>
          <h2 className="msg-sub decision-title">{title}</h2>
          {summary && (
            <p className="decision-summary" data-testid="decision-summary" title={summary}>
              {summary}
            </p>
          )}
          {children}
          {helper && <div className="decision-helper">{helper}</div>}
        </div>
        <footer className="msg-reply decision-footer" role="group" aria-label={`Answer: ${k.label}`}>
          {primary}
          {secondary && <div className="decision-secondary">{secondary}</div>}
          {deny && <div className="decision-deny">{deny}</div>}
        </footer>
      </article>
    )
  }
  return (
    <article
      ref={ref}
      className={`decision-card kind-${kind}`}
      aria-label={`${k.label}: ${title}`}
      data-kind={kind}
      data-expanded={expanded ? 'true' : 'false'}
      data-inline={inline ? 'true' : undefined}
      data-focus-details={focusDetails ? 'true' : undefined}
      data-testid={testId}
    >
      <header className="decision-head">
        <div className="decision-meta">
          <Badge tone={k.tone}>{k.label}</Badge>
          {who && (
            <span className="decision-who" title={who}>
              <span className="avatar decision-avatar" style={{ ['--role' as string]: color ?? 'var(--border-strong)' }} aria-hidden="true">
                {initials(who)}
              </span>
              <span className="decision-who-name">{who}</span>
            </span>
          )}
          {target}
          <span className="decision-run">
            <RunLabel runId={runId} />
          </span>
          {headerExtra}
          <WaitingTime since={waitingSince} />
        </div>
        <div className="decision-titlebar">
          <span className="decision-title" title={title}>
            {title}
          </span>
          {hasDetails && (
            <button type="button" className="decision-details" aria-expanded={expanded} aria-controls={bodyId} onClick={() => setExpanded((v) => !v)}>
              <Icon icon={expanded ? ChevronDown : ChevronRight} size="xs" />
              Details
            </button>
          )}
        </div>
        {summary && (
          <p className="decision-summary" data-testid="decision-summary" title={summary}>
            {summary}
          </p>
        )}
      </header>
      {hasBody && (
        <div
          ref={bodyRef}
          className="decision-body"
          id={bodyId}
          // While its content overflows the body is a scroll region: one Tab stop so the keyboard can scroll it.
          tabIndex={bodyScrolls ? 0 : kind === 'question' && focusDetails ? -1 : undefined}
          role={bodyScrolls ? 'group' : undefined}
          aria-label={bodyScrolls ? `${k.label} details, scrollable` : undefined}
          data-scrolls={bodyScrolls ? 'true' : undefined}
        >
          {children}
          {helper && <div className="decision-helper">{helper}</div>}
        </div>
      )}
      {error && (
        <div className="decision-error">
          <Banner tone="danger" title="The answer was not delivered">
            {error}
          </Banner>
        </div>
      )}
      <footer className="decision-footer">
        {primary}
        {secondary && <div className="decision-secondary">{secondary}</div>}
        {deny && <div className="decision-deny">{deny}</div>}
      </footer>
    </article>
  )
}
