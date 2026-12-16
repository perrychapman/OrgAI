import type { ReactElement } from 'react'
import type { Effort, ModelTier, Project, Role } from '@shared/types'
import { adapterForProject, adapterOnConnection, modelFamily, roleConnection } from '@shared/defaults'
import { useAppStore } from '../../store/useAppStore'
import { connectionLabel } from '../../lib/connectionLabel'
import { CONCURRENCY_MAX, CONCURRENCY_MIN, concurrencyText, roleConcurrency, roleStaffingControls, roleStaffingLine, withConcurrency, withMaxEffort, withMinTier, withStaffingMode, type StaffingModeChoice } from '../../lib/roleStaffing'
import { Minus, Plus } from 'lucide-react'
import { Icon } from '../ui/Icon'

/**
 * "How many at once" (`.og-stepper`, the kit's stepper look): a number up to `CONCURRENCY_MAX` or no limit of its own.
 * Not the plain `Stepper` primitive because "no limit" sits past the maximum: Fewer from no limit starts at the maximum,
 * More at the maximum goes back to no limit, and More is not offered while unset. A real pair of buttons and a polite
 * readout, so it works by keyboard and is announced.
 */
export function RoleConcurrency({ role, onChange }: { role: Role; onChange: (patch: Partial<Role>) => void }): ReactElement {
  const n = roleConcurrency(role)
  const labelId = `role-concurrency-${role.id}`
  return (
    <div className="role-trow" data-testid="role-concurrency">
      <span className="role-trow-text">
        <span className="role-trow-label" id={labelId}>
          How many at once
        </span>
        <span className="ui-hint" role="status" aria-live="polite" data-testid="role-concurrency-text">
          {concurrencyText(n)}
        </span>
      </span>
      <span className="ui-stepper" role="group" aria-labelledby={labelId}>
        <button
          type="button"
          aria-label="Fewer at once"
          disabled={n !== undefined && n <= CONCURRENCY_MIN}
          data-testid="role-concurrency-less"
          onClick={() => onChange(withConcurrency(n === undefined ? CONCURRENCY_MAX : n - 1))}
        >
          <Icon icon={Minus} size="sm" />
        </button>
        <b className="ui-stepper-value tabular" aria-hidden="true">
          {n ?? '∞'}
        </b>
        <button
          type="button"
          aria-label={n !== undefined && n >= CONCURRENCY_MAX ? 'No limit of its own' : 'More at once'}
          disabled={n === undefined}
          data-testid="role-concurrency-more"
          onClick={() => onChange(withConcurrency(n === undefined || n >= CONCURRENCY_MAX ? undefined : n + 1))}
        >
          <Icon icon={Plus} size="sm" />
        </button>
      </span>
    </div>
  )
}

/** The model a role effectively runs on: its own, or through its parents when it inherits. */
function effectiveModel(project: Project, role: Role): string | undefined {
  let cur: Role | undefined = role
  const seen = new Set<string>()
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    if (cur.model !== 'inherit') return cur.model
    cur = project.roles.find((r) => r.id === cur!.reportsTo)
  }
  return undefined
}

/**
 * The Model tab's "Staffing details" disclosure: how the model is chosen (mode), the cheapest model the role may use and
 * the most effort it may use, plus the notes that explain a setting that has no effect. Options come from
 * `roleStaffingControls` unchanged; saves through updateRoles like the model picker beside it.
 */
export default function RoleStaffingControls({ project, role, savedRole = role, onMaxEffortChange }: {
  project: Project
  role: Role
  savedRole?: Role
  onMaxEffortChange?: (effort: Effort | '') => void
}): ReactElement {
  const updateRoles = useAppStore((s) => s.updateRoles)
  const connection = roleConnection(role, project)
  const catalog = useAppStore((s) => s.models[connection])
  const isRoot = role.reportsTo === null
  const model = effectiveModel(project, role)
  const family = model ? (catalog?.find((m) => m.id === model)?.family ?? modelFamily(model)) : undefined
  const adapter = isRoot ? adapterForProject(project, catalog ?? []).adapter : adapterOnConnection(connection, family)
  const line = roleStaffingLine(role, project, isRoot)
  const c = roleStaffingControls(role, project, adapter, connectionLabel(connection))
  const id = (name: string): string => `role-staffing-${name}-${role.id}`

  const write = (staffing: Role['staffing']): void => {
    updateRoles(project.id, (roles) =>
      roles.map((r) => {
        if (r.id !== role.id) return r
        const { staffing: _old, ...rest } = r
        return staffing ? { ...rest, staffing } : rest
      })
    )
  }

  return (
    <div className="role-rows role-staffing" data-testid="role-staffing" data-kind={c.kind}>
      {line.note && (
        <span className="ui-hint" data-testid="role-staffing-note">
          {line.note}
        </span>
      )}
      {c.explanation && (
        <span className="ui-hint" data-testid="role-staffing-explain">
          {c.explanation}
        </span>
      )}
      {c.kind === 'editable' && (
        <>
          <div className="role-trow">
            <span className="role-trow-text">
              <label className="role-trow-label" htmlFor={id('mode')}>
                How the model is chosen
              </label>
            </span>
            <select id={id('mode')} className="select" data-testid="role-staffing-mode" value={c.mode} onChange={(e) => write(withStaffingMode(savedRole, e.target.value as StaffingModeChoice))}>
              {c.modeOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          {c.showBounds && (
            <>
              <div className="role-trow">
                <span className="role-trow-text">
                  <label className="role-trow-label" htmlFor={id('min-tier')}>
                    Cheapest model it may use
                  </label>
                </span>
                <select id={id('min-tier')} className="select" data-testid="role-staffing-min-tier" value={c.minTier} onChange={(e) => write(withMinTier(savedRole, e.target.value as ModelTier | ''))}>
                  {c.minTierOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="role-trow">
                <span className="role-trow-text">
                  <label className="role-trow-label" htmlFor={id('max-effort')}>
                    Most effort it may use
                  </label>
                </span>
                <select id={id('max-effort')} className="select" data-testid="role-staffing-max-effort" value={c.maxEffort} onChange={(e) => {
                  const effort = e.target.value as Effort | ''
                  if (onMaxEffortChange) onMaxEffortChange(effort)
                  else write(withMaxEffort(role, effort))
                }}>
                  {c.maxEffortOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}
