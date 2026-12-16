import type { ReactElement } from 'react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { BookOpen, Check, ChevronRight, Plug, RotateCcw, Undo2 } from 'lucide-react'
import type { CapabilityAccess, CapabilityItem, CapabilityRecommendation, Role } from '@shared/types'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { SegmentedControl } from '../ui/SegmentedControl'
import { Status } from '../ui/Status'
import { stopRepeat } from './NoRepeat'
import {
  accessChoiceOffered,
  accessSentence,
  clampText,
  type DismissedEntry,
  flagViews,
  fullAllowed,
  isOutside,
  pinLabel,
  setupLabel,
  stripControl,
  sourceBadge
} from '../../lib/capabilities'

/** What the pop-up knows about one suggestion after the user acted on it. */
export interface AppliedInfo {
  name: string
  roleNames: string[]
  access: CapabilityAccess
  undoId: string
  /** The project server id that now holds it, for the Finish setup link. */
  appliedId?: string
  connectorId?: string
  libraryId?: string
  /** A later apply replaced the undo token, so this row can no longer be undone. */
  superseded?: boolean
  needsSetup?: { secrets: string[]; signIn: boolean }
  notes: string[]
}

/** The one-line "For {roles} · {what it is}" under a suggestion's name. Pure; every part is clamped plain text. */
export function suggestionLine(roleNames: readonly string[], description: string | undefined): string {
  const who = roleNames.length === 0 ? 'No role yet' : `For ${roleNames.map((n) => clampText(n, 30)).join(roleNames.length === 2 ? ' and ' : ', ')}`
  return description ? `${who} · ${clampText(description, 90)}` : who
}

/**
 * One suggestion in the Suggestions pop-up (`.og-sug`, TeamAssistant.md section 3): a header button (kind, name, "For
 * {roles} · {one line}", kind and source tags) that opens the body by height. The body says why, shows the exact command
 * with "Runs code on this machine" when it runs code, what is good to know, who gets it (role chips), the access, and
 * Apply / Dismiss / Details. Every string from the candidate is untrusted and rendered as clamped plain text. Roles
 * default to the ones named, access to the recommendation's; nothing is applied until the user presses Apply.
 */
export function CapabilityCard({
  item,
  rec,
  roles,
  busy,
  error,
  primary,
  open,
  onToggle,
  onApply,
  onDismiss
}: {
  item: CapabilityItem
  rec: CapabilityRecommendation
  roles: Role[]
  busy?: boolean
  error?: string | null
  /** The first open suggestion carries the primary Apply; the others are secondary. */
  primary?: boolean
  /** The accordion: one open at a time. */
  open: boolean
  onToggle: () => void
  onApply: (roleIds: string[], access: CapabilityAccess) => void
  onDismiss: () => void
}): ReactElement {
  const bodyId = useId()
  const [chosen, setChosen] = useState<string[]>(() => rec.roleIds.filter((id) => roles.some((r) => r.id === id)))
  const [wanted, setWanted] = useState<CapabilityAccess>(rec.access)
  const [details, setDetails] = useState(false)
  const chosenRoles = useMemo(() => roles.filter((r) => chosen.includes(r.id)), [roles, chosen])
  const canFull = fullAllowed(chosenRoles)
  const access: CapabilityAccess = canFull ? wanted : 'read'
  const offerAccess = accessChoiceOffered(item)
  const runsCode = item.flags.includes('runsCode')
  const allFlags = flagViews(item)
  const runsCodeLabel = allFlags.find((f) => f.key === 'runsCode')?.label ?? 'Runs code on this machine'
  const flags = item.kind !== 'skill' && item.target ? allFlags.filter((f) => f.key !== 'runsCode') : allFlags
  const pin = pinLabel(item)
  const outside = isOutside(item)
  /** Curated, registry and GitHub items carry a URL: it goes in Details, never the header (walk 3 N14). */
  const locationInDetails = item.origin === 'catalog' || item.origin === 'registry' || item.origin === 'github'
  const blocked = item.blockedReason ? clampText(item.blockedReason, 160) : null
  const noRole = chosen.length === 0
  const needsPin = outside && !pin
  const disabled = !!blocked || noRole || needsPin || busy
  const reason = clampText(rec.reason)
  const KindIcon = item.kind === 'skill' ? BookOpen : Plug
  const name = clampText(item.name, 80)
  const named = roles.filter((r) => rec.roleIds.includes(r.id)).map((r) => r.name)
  const toggle = (id: string): void => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))

  return (
    <article
      className={open ? 'team-sug is-open' : 'team-sug'}
      aria-label={`Recommendation: ${name}`}
      data-testid="capability-card"
      data-kind={item.kind}
      data-origin={item.origin}
      data-name={name}
      data-rec={rec.id}
      data-expanded={open ? 'true' : 'false'}
    >
      <button type="button" className="team-sug-h" aria-expanded={open} aria-controls={bodyId} onClick={onToggle} data-testid="capability-toggle">
        <span className="team-sug-kind" aria-hidden="true">
          <Icon icon={KindIcon} size="sm" />
        </span>
        <span className="team-sug-name">
          <b title={name}>{name}</b>
          <span className="team-sug-line">{suggestionLine(named, item.description)}</span>
        </span>
        <span className="team-sug-tags">
          <Chip as="span">{item.kind === 'skill' ? 'Skill' : 'Connection'}</Chip>
          <span data-testid="capability-source">
            <Chip as="span" tone={outside ? 'needs' : 'neutral'}>
              {sourceBadge(item)}
            </Chip>
          </span>
        </span>
        <span className="team-sug-chev" aria-hidden="true">
          <Icon icon={ChevronRight} size="sm" />
        </span>
      </button>
      <div id={bodyId} className="motion-collapse" data-collapsed={open ? 'false' : 'true'}>
        <div>
          <div className="team-sug-b">
            {reason && <p className="team-sug-why">{reason}</p>}
            {item.location && !locationInDetails && (
              <p className="team-sug-meta mono" title={clampText(item.location, 200)}>
                {clampText(item.location, 80)}
              </p>
            )}
            {pin && <p className="team-sug-meta mono">{pin}</p>}
            {item.kind !== 'skill' && item.target && (
              <div className="team-sug-cmd" data-testid="capability-command">
                <div className="ui-line">
                  <span className="ui-label">{runsCode ? 'This exact command gets added' : 'What gets added'}</span>
                  {runsCode && (
                    <span data-testid="capability-runs-code">
                      <Chip as="span" tone="danger">
                        {runsCodeLabel}
                      </Chip>
                    </span>
                  )}
                </div>
                <code className="code-block team-sug-code" tabIndex={0} aria-label="Full command">
                  {stripControl(item.target)}
                </code>
              </div>
            )}
            {needsPin && <p className="team-warn">Not pinned. Can&apos;t be added.</p>}
            {blocked && <p className="team-warn">{blocked}</p>}
            {flags.length > 0 && (
              <div className="team-sug-row">
                <span className="ui-label">Good to know</span>
                <ul className="team-sug-flags" aria-label="Good to know">
                  {flags.map((f) => (
                    <li key={f.key} data-testid={f.key === 'needs' ? 'capability-needs' : undefined}>
                      <Chip as="span" tone={f.tone === 'danger' ? 'danger' : f.tone === 'attention' ? 'needs' : 'neutral'}>
                        {f.label}
                      </Chip>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="team-sug-row">
              <span className="ui-label" id={`${bodyId}-who`}>
                Give it to
              </span>
              <div className="team-sug-roles" role="group" aria-labelledby={`${bodyId}-who`} onKeyDownCapture={stopRepeat}>
                {roles.map((r) => (
                  <Chip key={r.id} selected={chosen.includes(r.id)} icon={chosen.includes(r.id) ? Check : undefined} onClick={() => toggle(r.id)} title={r.name}>
                    {clampText(r.name, 30)}
                  </Chip>
                ))}
              </div>
            </div>
            {noRole && <p className="ui-hint">Choose a role. Nobody gets it until then.</p>}
            <p className="ui-hint" data-testid="capability-access">
              {accessSentence(
                chosenRoles.map((r) => r.name),
                item.name,
                access,
                item.kind
              )}
            </p>
            {offerAccess && canFull && (
              <div className="team-sug-row">
                <span className="ui-label">Access</span>
                <SegmentedControl
                  label={`Access for ${name}`}
                  size="sm"
                  value={access}
                  options={[
                    { value: 'read', label: 'Can read' },
                    { value: 'full', label: 'Can read and change' }
                  ]}
                  onChange={setWanted}
                />
                {access === 'full' && <span className="ui-hint">Lets {chosenRoles.length === 1 ? clampText(chosenRoles[0].name, 40) : 'these roles'} change things.</span>}
              </div>
            )}
            {offerAccess && !canFull && chosenRoles.length > 0 && <p className="ui-hint">Read-only: a chosen role has no tool that changes things.</p>}
            {item.notes.length > 0 && <p className="ui-hint">{item.notes.map((n) => clampText(n, 120)).join(' ')}</p>}
            {error && (
              <p className="team-warn" role="alert">
                {error}
              </p>
            )}
            {/* A held Enter presses Apply or Dismiss once, never again on each key repeat. */}
            <div className="team-sug-actions" onKeyDownCapture={stopRepeat}>
              <Button variant={primary ? 'primary' : 'secondary'} size="sm" loading={busy} disabled={disabled} ariaLabel={`Apply ${name}`} testId="capability-apply" onClick={() => onApply(chosen, access)}>
                Apply
              </Button>
              <Button variant="ghost" size="sm" disabled={busy} ariaLabel={`Dismiss ${name}`} testId="capability-dismiss" onClick={onDismiss}>
                Dismiss
              </Button>
              {locationInDetails && item.location && (
                <span className="team-sug-details" data-testid="capability-details">
                  <Button variant="ghost" size="sm" pressed={details} onClick={() => setDetails((v) => !v)}>
                    Details
                  </Button>
                </span>
              )}
            </div>
            {details && locationInDetails && item.location && (
              <p className="ui-hint">
                {item.origin === 'catalog' ? 'Documentation' : 'Source'} <span className="mono team-sug-loc">{clampText(item.location, 200)}</span>
              </p>
            )}
          </div>
        </div>
      </div>
    </article>
  )
}

/** The suggestion after Apply (`.og-sug-done`): green in place, what happened, Finish setup when a sign-in is still needed, Undo. */
export function AppliedRow({
  info,
  busy,
  error,
  onUndo,
  onSetup
}: {
  info: AppliedInfo
  busy?: boolean
  error?: string | null
  onUndo: () => void
  onSetup?: () => void
}): ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    // Focus follows the suggestion that was replaced.
    rootRef.current?.querySelector<HTMLElement>('[data-testid=capability-undo]')?.focus()
  }, [])
  const who = info.roleNames.length ? info.roleNames.map((n) => clampText(n, 30)).join(', ') : 'no role'
  const needs = info.needsSetup
  return (
    <div className="team-sug is-applied" ref={rootRef} data-testid="capability-applied" role="group" aria-label={`Applied ${info.name}`}>
      <span className="team-sug-done">
        <Status state="done">Added to {who}</Status>
        <span>
          Applied <strong>{clampText(info.name, 60)}</strong>
          {info.access === 'full' ? ' (can read and change)' : ''}.
          {needs ? ` It stays off until you ${needs.signIn ? 'sign in' : info.connectorId ? 'add a token' : `add ${needs.secrets.map((s) => clampText(s, 40)).join(', ')}`}.` : ''}
        </span>
      </span>
      <span className="team-sug-end" onKeyDownCapture={stopRepeat}>
        {needs && onSetup && (
          <Button size="sm" onClick={onSetup} testId="capability-setup">
            {setupLabel(info)}
          </Button>
        )}
        {info.superseded ? (
          <span className="ui-hint" data-testid="capability-undo-gone">
            Can&apos;t undo after a later change
          </span>
        ) : (
          <Button size="sm" variant="ghost" icon={Undo2} loading={busy} ariaLabel={`Undo ${info.name}`} testId="capability-undo" onClick={onUndo}>
            Undo
          </Button>
        )}
      </span>
      {error && (
        <p className="team-warn" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

/** What replaces a dismissed suggestion for a few seconds, in its list position (`.og-sug-gone`). */
export function DismissedRow({ name, recId, onUndo }: { name: string; recId?: string; onUndo: () => void }): ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    // Focus follows the suggestion that was replaced, on its Undo; the row keeps its place so the list does not jump.
    rootRef.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
  }, [])
  return (
    <div className="team-sug is-gone" ref={rootRef} data-testid="capability-dismissed" data-rec={recId}>
      <span className="team-sug-done">
        <span>
          Dismissed <strong>{clampText(name, 60)}</strong>
        </span>
      </span>
      <span className="team-sug-end" onKeyDownCapture={stopRepeat}>
        <Button size="sm" variant="ghost" icon={Undo2} ariaLabel={`Undo dismissing ${name}`} testId="capability-dismiss-undo" onClick={onUndo}>
          Undo
        </Button>
      </span>
    </div>
  )
}

/** Dismissed suggestions (side column): restoring one is never final. */
export function DismissedList({ entries, onRestore }: { entries: DismissedEntry[]; onRestore: (candidateId: string) => void }): ReactElement | null {
  const [open, setOpen] = useState(true)
  if (entries.length === 0) return null
  return (
    <section className="team-side-block" data-testid="team-dismissed" aria-labelledby="team-dismissed-title">
      <h3 className="ui-sect-h team-side-h" id="team-dismissed-title">
        <button type="button" className="team-side-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="team-dismissed-toggle">
          Dismissed
        </button>
        <span className="ui-count">{entries.length}</span>
      </h3>
      {open && (
        <ul className="team-side-list">
          {entries.map((e) => (
            <li key={e.candidateId} data-testid="team-dismissed-item">
              <span className="team-side-name">{clampText(e.name, 60)}</span>
              <Button size="sm" variant="ghost" icon={RotateCcw} ariaLabel={`Restore ${e.name}`} testId="team-dismissed-restore" onClick={() => onRestore(e.candidateId)}>
                Restore
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
