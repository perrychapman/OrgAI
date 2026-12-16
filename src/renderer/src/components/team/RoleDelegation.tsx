import type { ReactElement } from 'react'
import type { Role } from '@shared/types'
import { Avatar } from '../ui/Avatar'
import { Button, buttonClass } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { Switch } from '../ui/Switch'
import { NoRepeat } from './NoRepeat'
import { initials } from '../../lib/layout'
import { delegationView } from '../../lib/delegation'
import { withSpawnableToggled } from '../../lib/roleOps'
import { reportState, withReportState, type ReportState } from './rolePanel'

const ALWAYS_HINT = 'Every time this role finishes, the team must hand a task to this one.'

/** A segmented row of native radios (keyboard: Tab in, arrows move), with a test id on each option's input. */
function SegRow({ label, value, options, onChange, name }: { label: string; value: string; name: string; options: { value: string; label: string; testId: string; title?: string }[]; onChange: (v: string) => void }): ReactElement {
  return (
    <div className="seg size-sm" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} className={`seg-item ${value === o.value ? 'on' : ''}`} title={o.title}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} data-testid={o.testId} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </div>
  )
}

/** The avatar and name of one row. The name is cut with an ellipsis; the full name is the title. */
function RoleName({ r }: { r: Role }): ReactElement {
  return (
    <span className="role-list-who" title={r.name}>
      <Avatar initials={initials(r.name || 'Role')} hue={r.color} size={22} />
      <span className="role-list-text">{r.name}</span>
    </span>
  )
}

/**
 * The Teamwork tab's delegation (TeamRole.md 3.5): "Can hand work to other roles" (a switch), then each direct report as
 * one three-way row (Off / Can use / Always) and, behind a disclosure, the roles on other branches (Off / Can use; Always
 * exists only for direct reports). The role's manager chain is never offered; one the data already ticks shows as a line
 * with Remove (OPEN-QUESTIONS 39: the "hand work back to its manager" switch is left out).
 */
export default function RoleDelegation({
  roles,
  role,
  onChange,
  onAddReport,
  headingId
}: {
  roles: readonly Role[]
  role: Role
  onChange: (patch: Partial<Role>) => void
  onAddReport?: () => void
  /** The section heading's id, for the groups' accessible names. */
  headingId: string
}): ReactElement {
  const view = delegationView(roles, role)
  const toggle = (rid: string): void => onChange(withSpawnableToggled(role, rid))
  const setReport = (rid: string, state: ReportState): void => onChange(withReportState(role, rid, state))

  return (
    <>
      <section className="role-group" aria-labelledby={headingId} data-testid="role-delegation">
        <h3 className="sr-only" id={headingId}>
          Who it can delegate to
        </h3>
        <div className="role-rows">
          <div className="role-trow">
            <span className="role-trow-text">
              <span className="role-trow-label" id={`${headingId}-can`}>
                Can hand work to other roles
              </span>
              <span className="ui-hint" id={`${headingId}-can-hint`}>
                Off: it only does the work it is given.
              </span>
            </span>
            <NoRepeat>
              <Switch checked={role.canSpawn} onChange={(v) => onChange({ canSpawn: v })} testId="role-can-delegate" label="Can hand work to other roles" describedBy={`${headingId}-can-hint`} />
            </NoRepeat>
          </div>
        </div>
      </section>
      {role.canSpawn && (
        <section className="role-group" aria-labelledby={`${headingId}-direct`} data-testid="role-section-delegate">
          <h3 className="ui-sect-h" id={`${headingId}-direct`}>
            Its reports
          </h3>
          {view.direct.length > 0 ? (
            <>
              <ul className="role-list">
                {view.direct.map((r) => (
                  <li key={r.id} className="role-list-row" data-testid={`role-delegate-row-${r.slug}`}>
                    <RoleName r={r} />
                    <SegRow
                      label={`Delegation to ${r.name}`}
                      name={`role-report-${role.id}-${r.id}`}
                      value={reportState(role, r.id)}
                      onChange={(v) => setReport(r.id, v as ReportState)}
                      options={[
                        { value: 'off', label: 'Off', testId: `role-delegate-off-${r.slug}` },
                        { value: 'use', label: 'Can use', testId: `role-delegate-${r.slug}` },
                        { value: 'always', label: 'Always', testId: `role-required-report-${r.slug}`, title: ALWAYS_HINT }
                      ]}
                    />
                  </li>
                ))}
              </ul>
              <span className="ui-hint">Always: {ALWAYS_HINT}</span>
            </>
          ) : (
            <p className="ui-empty role-empty" data-testid="role-delegate-empty">
              <span>
                No reports yet. Add a role that reports to {role.name || 'this role'}.
                {onAddReport && (
                  <>
                    {' '}
                    <button type="button" className={buttonClass('link', 'sm')} data-testid="role-add-report" onClick={onAddReport}>
                      Add a report
                    </button>
                  </>
                )}
              </span>
            </p>
          )}

          {view.tickedAncestors.length > 0 && (
            <ul className="role-list" data-testid="role-delegate-up">
              {view.tickedAncestors.map((r) => (
                <li key={r.id} className="role-list-row">
                  <span className="role-list-text">
                    Also delegates to {r.id === role.reportsTo ? 'its manager ' : ''}
                    <strong title={r.name}>{r.name}</strong>.
                  </span>
                  <Button size="sm" variant="ghost" testId={`role-delegate-up-remove-${r.slug}`} ariaLabel={`Stop delegating to ${r.name}`} onClick={() => toggle(r.id)}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {view.otherCount > 0 && (
            <details className="ui-det role-det" open={view.otherTicked > 0} data-testid="role-delegate-other">
              <summary>
                Roles on other branches ({view.otherCount})
                {view.otherTicked > 0 && (
                  <span className="role-det-tag" data-testid="role-delegate-other-chip">
                    <Chip as="span">{view.otherTicked} on other branches</Chip>
                  </span>
                )}
              </summary>
              <div className="role-det-body">
                <p className="ui-hint">Delegating across branches skips the roles in between.</p>
                {view.branches.map((g) => {
                  // A branch of one role that heads itself needs no heading: the row is the branch.
                  const single = g.roles.length === 1 && g.roles[0].id === g.head.id
                  return (
                    <div key={g.head.id} className="role-branch" role={single ? undefined : 'group'} aria-label={single ? undefined : `${g.head.name} branch`}>
                      {!single && <span className="ui-label">{g.head.name} branch</span>}
                      <ul className="role-list">
                        {g.roles.map((r) => (
                          <li key={r.id} className="role-list-row">
                            <RoleName r={r} />
                            <SegRow
                              label={`Delegation to ${r.name}`}
                              name={`role-other-${role.id}-${r.id}`}
                              value={role.spawnable.includes(r.id) ? 'use' : 'off'}
                              onChange={(v) => {
                                if ((v === 'use') !== role.spawnable.includes(r.id)) toggle(r.id)
                              }}
                              options={[
                                { value: 'off', label: 'Off', testId: `role-delegate-off-${r.slug}` },
                                { value: 'use', label: 'Can use', testId: `role-delegate-${r.slug}` }
                              ]}
                            />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                })}
              </div>
            </details>
          )}
        </section>
      )}
    </>
  )
}
