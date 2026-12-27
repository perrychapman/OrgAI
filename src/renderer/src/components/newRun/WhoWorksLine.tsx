import type { KeyboardEvent, MouseEvent, ReactElement, ReactNode } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import type { Project } from '@shared/types'
import { formatUsdCompact } from '@shared/view/cost'
import { Avatar, avatarInitials } from '../ui/Avatar'
import { Button } from '../ui/Button'
import { Checkbox } from '../ui/Checkbox'
import { Disclosure } from '../ui/Disclosure'
import type { ComposerSendApi } from '../Composer'
import { isStrayPrimaryClick } from '../composerForm'
import { estimateNote, costText, timeText, useRunEstimate } from './useRunEstimate'
import type { RunEstimateMode } from './useRunEstimate'
import { roleNamesLine, teamGroups, whoCountText } from './newRunData'

/** "Ctrl Enter" or "Cmd Enter": both send from the message box (Shift Enter is a new line). */
const SEND_KEYS = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform ?? '') ? 'Cmd Enter' : 'Ctrl Enter'
/** Avatars shown before the names; the names line says the rest. */
const AVATARS_MAX = 5

/**
 * When a popover (a selector menu of the banner) last closed. The banner's menus open downward over this line, so the second
 * click of a double click on a menu option must not press Start (F7 Reviewer M1, the same guard as the message box's own
 * button, `isStrayPrimaryClick`).
 */
function useMenuClosedAt(): { current: number } {
  const at = useRef(-Infinity)
  useEffect(() => {
    const onToggle = (e: Event): void => {
      if ((e as ToggleEvent).newState === 'closed') at.current = performance.now()
    }
    document.addEventListener('toggle', onToggle, true)
    return () => document.removeEventListener('toggle', onToggle, true)
  }, [])
  return at
}

/**
 * A click-capture handler for everything that sits under the banner's menus (the line, its switch and checkboxes, the cards
 * below): the second click of a double click on a menu option, landing right after the menu closed, is dropped, so it can
 * neither press Start nor flip Team / Ask or a group (Reviewer P11 M1).
 */
export function useStrayClickGuard(): (e: MouseEvent) => void {
  const menuClosedAt = useMenuClosedAt()
  return (e: MouseEvent): void => {
    if (isStrayPrimaryClick(e.detail, performance.now() - menuClosedAt.current, 'send')) {
      e.preventDefault()
      e.stopPropagation()
    }
  }
}

/**
 * The line under the New run box (pages/NewRun.md "Under the box"): the Team / Ask switch, who will work on the run (role
 * avatars and names), the likely cost and time for exactly that team, then "Save as a schedule", the key hint and the page's
 * one Start (the message box's own send, drawn here through `send`). Under it the notes (where the estimate comes from, where
 * the run pauses), the Ask lead, and for a team run the "Who works on it" disclosure: the orchestrator (always on) and one
 * checkbox per group that leaves the group and everyone below it out of this run. Unknown cost is never shown as zero.
 */
export function WhoWorksLine({
  project,
  mode,
  rootName,
  excluded,
  onToggleGroup,
  send,
  startLabel,
  limitUsd,
  onSchedule,
  modeSwitch,
  askLead,
  proactive,
  before
}: {
  project: Project
  mode: RunEstimateMode
  rootName: string
  /** Group ids (direct reports of the orchestrator) the user turned off. */
  excluded: readonly string[]
  onToggleGroup: (groupId: string, on: boolean) => void
  /** The message box's send: Start here is the one Start of the page. */
  send: ComposerSendApi
  startLabel: string
  /** The limit set for this run, when valid. */
  limitUsd: number | null
  onSchedule: () => void
  /** The Team / Ask switch, at the start of the line. */
  modeSwitch?: ReactNode
  /** The Ask mode's one-line explanation. */
  askLead?: string
  /** The lead can start temporary specialists in eligible Team runs. This applies to the draft alone. */
  proactive?: { checked: boolean; onChange: (checked: boolean) => void }
  /** Shown first, right under the box (the refused-limit line). */
  before?: ReactNode
}): ReactElement {
  const estimate = useRunEstimate(project.id, mode, excluded)
  const noteId = useId()
  const [open, setOpen] = useState(false)
  const guardClick = useStrayClickGuard()
  const team = mode === 'team'
  const groups = team ? teamGroups(project.roles) : []
  const included = groups.filter((g) => !excluded.includes(g.id))
  const root = project.roles.find((r) => r.reportsTo === null)
  const count = team ? whoCountText(project.roles, excluded, project.maxAgentsPerRun) : '1 assistant'
  const names = team ? roleNamesLine([rootName, ...included.flatMap((g) => g.roleNames)]) : 'One assistant, no team, no plan'
  const people = team ? [{ name: rootName, color: root?.color }, ...included.map((g) => ({ name: g.name, color: g.color }))] : [{ name: 'Assistant', color: undefined }]
  const note = estimateNote(estimate)
  const cap = limitUsd ?? (typeof project.maxBudgetUsd === 'number' && project.maxBudgetUsd > 0 ? project.maxBudgetUsd : null)
  const promise = !team
    ? 'The assistant works in the project folder with this project’s permissions.'
    : cap !== null
      ? `The run pauses and asks at ${formatUsdCompact(cap)}.`
      : 'No spending limit is set for this run.'
  const live = `Likely cost ${costText(estimate)}. Likely time ${timeText(estimate)}.`
  const ready = estimate.state === 'ready'
  // A click that is the second of a double click right after a menu closed does nothing anywhere in the line (guardClick on
  // the root); a held key never starts twice.
  const guardKey = (e: KeyboardEvent): void => {
    if (e.repeat && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      e.stopPropagation()
    }
  }
  return (
    <div className="nr-under" data-testid="new-run-who" onClickCapture={guardClick}>
      {before}
      <div className="nr-line">
        {modeSwitch}
        <span className="nr-avatars" aria-hidden="true">
          {people.slice(0, AVATARS_MAX).map((p, i) => (
            <Avatar key={`${p.name}-${i}`} initials={avatarInitials(p.name)} hue={p.color} size={24} />
          ))}
        </span>
        <p className="nr-sum">
          <span className="nr-names">{names}</span>
          <span className="nr-dot" aria-hidden="true">
            {' · '}
          </span>
          <span data-testid="new-run-who-count">{count}</span>
          <span className="nr-dot" aria-hidden="true">
            {' · '}
          </span>
          <span className="nr-estimate" data-testid="new-run-estimate" data-state={estimate.state}>
            {ready ? 'likely ' : 'cost '}
            <span className="nr-fig" data-testid="new-run-estimate-cost">
              {costText(estimate)}
            </span>
            <span aria-hidden="true">{' · '}</span>
            {ready ? '' : 'time '}
            <span className="nr-fig" data-testid="new-run-estimate-time">
              {timeText(estimate)}
            </span>
          </span>
        </p>
        <span className="nr-end">
          <Button variant="ghost" onClick={onSchedule} testId="new-run-schedule">
            Save as a schedule
          </Button>
          <kbd className="kbd-hint" aria-hidden="true">
            {SEND_KEYS}
          </kbd>
          <span className="nr-start" onKeyDownCapture={guardKey}>
            <Button variant="primary" disabled={!send.canSend} title={send.canSend ? undefined : send.reason} ariaDescribedBy={send.canSend ? undefined : send.reasonId} onClick={send.submit} testId="new-run-start">
              {startLabel}
            </Button>
          </span>
          <span id={send.reasonId} className="sr-only">
            {send.reason}
          </span>
        </span>
      </div>
      <p className="ui-hint nr-notes">
        {note && (
          <span id={noteId} data-testid="new-run-estimate-note">
            {note}{' '}
          </span>
        )}
        <span data-testid="new-run-promise">{promise}</span>
      </p>
      {!team && askLead && (
        <p className="ui-hint nr-notes" data-testid="new-run-ask-lead">
          {askLead}
        </p>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {estimate.state === 'loading' ? '' : live}
      </p>
      {team && (
        <Disclosure label={`Who works on it (${count})`} open={open} onToggle={setOpen} testId="new-run-who-groups" headTestId="new-run-who-toggle">
          <ul className="nr-who">
            <li className="nr-who-row">
              <Avatar initials={avatarInitials(rootName)} hue={root?.color} size={24} />
              <Checkbox
                checked
                disabled
                onChange={() => undefined}
                testId="new-run-role-root"
                title="The orchestrator always works on the run."
                label={
                  <>
                    {rootName} <span className="nr-who-n">· always</span>
                  </>
                }
              />
            </li>
            {groups.map((g) => {
              const on = !excluded.includes(g.id)
              return (
                <li key={g.id} className="nr-who-row is-group" data-testid="new-run-group" data-on={on}>
                  <Avatar initials={avatarInitials(g.name)} hue={g.color} size={24} done={!on} />
                  <Checkbox
                    checked={on}
                    onChange={(next) => onToggleGroup(g.id, next)}
                    testId="new-run-group-check"
                    label={
                      <>
                        {g.name}{' '}
                        <span className="nr-who-n">
                          · {g.agents !== null ? `up to ${g.agents}` : `${g.count} ${g.count === 1 ? 'role' : 'roles'}`}
                        </span>
                      </>
                    }
                    description={g.roleNames.length > 1 ? roleNamesLine(g.roleNames) : undefined}
                  />
                </li>
              )
            })}
          </ul>
          {proactive && (
            <div className="nr-who-specialists">
              <Checkbox
                {...proactive}
                label="Let the lead add specialists"
                description="The lead can prepare follow-up work, choose models and reuse checked methods within this team’s permissions and spending limit."
                testId="new-run-proactive"
              />
            </div>
          )}
        </Disclosure>
      )}
    </div>
  )
}
