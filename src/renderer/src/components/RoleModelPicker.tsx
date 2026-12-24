import type { ReactElement } from 'react'
import { useEffect, useMemo, useState } from 'react'
import type { Effort, ModelTier, Project, Role } from '@shared/types'
import { MODEL_TIER_OPTIONS } from '@shared/types'
import { adapterForProject, adapterOnConnection, modelFamily, projectConnection, roleConnection, roleTierContext } from '@shared/defaults'
import { useAppStore } from '../store/useAppStore'
import { Button } from './ui/Button'
import { ChoiceCards } from './ui/ChoiceCards'
import { ModelSelect, type ModelGroup } from './ui/ModelSelect'
import { connectionLabel, isProxyId } from '../lib/connectionLabel'
import { roleTier } from '../lib/remap'
import { PLAIN_TIER_ORDER } from '../lib/tierWords'
import { connectionsViewOf, isPinned, isWriterRole, ownConnection, rootRunsOnLine, roleProblems, runsOnDefaultText, runsOnHintText, runsOnOptions, showRunsOn } from '../lib/roleConnection'
import { APP_SETTINGS_SECTIONS, requestAppSettingsSection } from '../lib/settingsTarget'
import { TIER_LABEL, applyExactModel, applyModelChoice, effortView, exactModelGroups, exactModelValue, roleModelChoice, tierOptionLabel } from '../lib/roleModels'
import { TIER_COST_RANK, TIER_USE, choiceControl } from './team/rolePanel'

/** Resolve the tier a role effectively has: its own, or through ancestors when it inherits. */
function resolveTier(project: Project, role: Role): { tier?: ModelTier; model?: string } {
  let cur: Role | undefined = role
  const seen = new Set<string>()
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    if (cur.model !== 'inherit') return { tier: roleTier(cur), model: cur.model }
    cur = project.roles.find((r) => r.id === cur!.reportsTo)
  }
  return {}
}

/**
 * The Model tab's rows under the tier cards (TeamRole.md 3.3): Model (Inherit or a tier, the only place to choose
 * Inherit), Exact model, Runs on and Effort. Effort is a segmented row when it has five options or fewer (Codex), a
 * selector when it has more (Claude). Every choice writes the same Role fields as before and applies at once; nothing here
 * raises a tier or an effort on its own.
 */
type ModelEdit = (choice: Pick<Role, 'model' | 'tier'>) => void

export default function RoleModelPicker({ project, role, appProvider, onModelChange, onEffortChange }: {
  project: Project
  role: Role
  appProvider?: boolean
  onModelChange: ModelEdit
  onEffortChange: (effort: Effort | undefined) => void
}): ReactElement {
  const updateRoles = useAppStore((s) => s.updateRoles)
  const setView = useAppStore((s) => s.setView)
  // Everything below follows the ROLE's connection: its own when pinned, else the project's (the root is always the project's).
  const base = projectConnection(project)
  const connection = roleConnection(role, project)
  const proxy = isProxyId(connection)
  const list = useAppStore((s) => s.connections)
  const info = list?.find((c) => c.connection.id === connection)
  const connectionsLoaded = list !== null
  const catalog = useAppStore((s) => s.models[connection])
  const error = useAppStore((s) => s.modelsError[connection])
  const loadModels = useAppStore((s) => s.loadModels)
  const loadConnections = useAppStore((s) => s.loadConnections)
  const isRoot = role.reportsTo === null

  useEffect(() => {
    if (!connectionsLoaded) void loadConnections()
  }, [connectionsLoaded, loadConnections])
  useEffect(() => {
    if (!catalog) void loadModels(connection)
  }, [catalog, connection, loadModels])

  const view = useMemo(() => connectionsViewOf(list), [list])
  const tierModels = useMemo(() => roleTierContext(role, project, view, catalog).tierModels, [role, project, view, catalog])
  const connected = info?.status.state === 'connected'
  const resolved = resolveTier(project, role)
  const effectiveModel = role.model === 'inherit' ? resolved.model : role.model
  const family = effectiveModel ? (catalog?.find((m) => m.id === effectiveModel)?.family ?? modelFamily(effectiveModel)) : undefined
  const adapter = isRoot ? adapterForProject(project, catalog ?? []).adapter : adapterOnConnection(connection, family)

  const runsOn = showRunsOn(role, project, list)
  const pinned = isPinned(role, project)
  const problem = roleProblems(project, list).find((p) => p.roleId === role.id)
  // What a Runs on change did to the model, said once under the select (only for the role it was made on).
  const [movedNote, setMovedNote] = useState<{ roleId: string; text: string } | null>(null)
  const moved = movedNote?.roleId === role.id ? movedNote.text : null
  const writer = isWriterRole(role)
  // A change of Runs on is said through a polite status region of its own.
  const [said, setSaid] = useState('')
  const runsOnId = `role-runs-on-${role.id}`
  const runsOnSelect = runsOn ? (
    <div className="role-trow role-runs-on">
      <span className="role-trow-text">
        <label className="role-trow-label" htmlFor={runsOnId}>
          Runs on
        </label>
        <span className="ui-hint">{appProvider ? 'Selected in App settings > AI providers.' : 'The connection this role uses.'}</span>
      </span>
      <select
        id={runsOnId}
        className="select"
        data-testid="role-runs-on"
        value={appProvider ? connection : ownConnection(role) ?? ''}
        disabled={appProvider}
        aria-describedby={problem || pinned || moved ? `role-runs-on-hint-${role.id}` : undefined}
        aria-invalid={problem ? true : undefined}
        onChange={(e) => {
          const v = e.target.value
          const next = v === '' ? undefined : v
          let note: string | null = null
          updateRoles(project.id, (roles) =>
            roles.map((r) => {
              if (r.id !== role.id) return r
              const moved = { ...r, connection: next }
              if (next === undefined) delete moved.connection
              if (r.model === 'inherit') return moved
              // A tier role follows its tier onto the new connection. A custom id the new connection does not serve (or
              // a tier it does not map) falls back like Exact model's "Not set": the saved tier, else Everyday, else the
              // first mapped tier, so a role never keeps a model its new connection cannot run (review M2).
              const target = roleConnection(moved, project)
              const targetCatalog = useAppStore.getState().models[target]
              const targetTiers = roleTierContext(moved, project, view, targetCatalog).tierModels
              const choice = roleModelChoice(r, tierModels)
              const served = choice === 'custom' && !!targetCatalog?.some((m) => m.id === r.model)
              const unknownCatalog = choice === 'custom' && !targetCatalog
              if (served || unknownCatalog) return moved
              const tier = choice === 'custom' || choice === 'inherit' ? undefined : choice
              const w = tier && targetTiers[tier] ? { model: targetTiers[tier]!, tier } : applyExactModel('', targetTiers, r)
              if (w.model !== r.model) {
                note = w.model === 'inherit' ? `Model set to inherit: ${connectionLabel(target)} maps no tier yet.` : `Model set to ${w.tier ? TIER_LABEL[w.tier] : w.model} (${w.model}) on ${connectionLabel(target)}.`
              }
              return { ...moved, model: w.model, tier: w.tier }
            })
          )
          setMovedNote(note ? { roleId: role.id, text: note } : null)
          const after = roleConnection(next === undefined ? { ...role, connection: undefined } : { ...role, connection: next }, project)
          setSaid(`${after !== base ? runsOnHintText(after, writer) : runsOnDefaultText(base)}${note ? ` ${note}` : ''}`)
        }}
      >
        {(appProvider ? [{ value: connection, label: connectionLabel(connection), disabled: false }] : runsOnOptions(role, project, list)).map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      {problem ? (
        <span className="ui-hint invalid-text role-trow-note" id={`role-runs-on-hint-${role.id}`} data-testid="role-runs-on-problem">
          {problem.text}
        </span>
      ) : pinned || moved ? (
        <span className="ui-hint role-trow-note" id={`role-runs-on-hint-${role.id}`} data-testid="role-runs-on-hint">
          {pinned ? runsOnHintText(connection, writer) : ''}
          {moved ? `${pinned ? ' ' : ''}${moved}` : ''}
        </span>
      ) : null}
      <span className="sr-only" role="status" aria-live="polite" data-testid="role-runs-on-status">
        {said}
      </span>
    </div>
  ) : null
  const rootLine = isRoot || (appProvider && !runsOn) ? (
    <div className="role-trow">
      <span className="role-trow-text">
        <span className="role-trow-label">Runs on</span>
        <span className="ui-hint" data-testid="role-runs-on-root">
          {appProvider ? `${connectionLabel(connection)} for new team runs. Change it in App settings > AI providers.` : rootRunsOnLine(base)}
        </span>
      </span>
    </div>
  ) : null

  const choice = roleModelChoice(role, tierModels)
  const groups: ModelGroup[] = useMemo(() => {
    const tierOptions = MODEL_TIER_OPTIONS.filter((o) => tierModels[o.value]).map((o) => ({ value: o.value as string, label: tierOptionLabel(o.value, tierModels, proxy ? catalog : undefined) }))
    const rows = [{ value: 'inherit', label: isRoot ? 'Use the connection default' : 'Inherit from parent' }, ...tierOptions]
    if (choice === 'custom') rows.push({ value: 'custom', label: proxy ? 'Exact model (set below)' : 'Custom (set below)' })
    return [{ options: rows }]
  }, [tierModels, isRoot, choice, proxy, catalog])

  const description =
    role.model === 'inherit'
      ? `Uses ${resolved.tier ? TIER_LABEL[resolved.tier] : 'the connection default'}${resolved.tier && tierModels[resolved.tier] ? ` (${tierModels[resolved.tier]})` : ''} from ${isRoot ? 'the connection' : 'its parent'}.`
      : undefined

  const pick = (value: string): void => {
    const w = applyModelChoice(value, tierModels)
    if (w) onModelChange(w)
  }

  if (!connected && connectionsLoaded) {
    return (
      <div className="role-model-field" data-state="not-connected">
        {runsOnSelect}
        {rootLine}
        <div className="role-trow is-select">
          <ModelSelect label="Model" value={role.model} groups={[{ options: [{ value: role.model, label: role.model === 'inherit' ? 'Inherit' : 'Custom' }] }]} disabled onChange={() => undefined} testId="role-model" />
          <span className="ui-hint role-trow-note">{!info ? 'Choose another Runs on to pick a model.' : `Connect ${connectionLabel(connection)} to choose a model.`}</span>
          {info && (
            <span className="role-trow-note">
              <Button
                size="sm"
                onClick={() => {
                  requestAppSettingsSection(APP_SETTINGS_SECTIONS.connections)
                  setView('appSettings')
                }}
              >
                Open connections
              </Button>
            </span>
          )}
        </div>
      </div>
    )
  }

  const effort = effortView(role.effort, adapter, connectionLabel(connection))
  const setEffort = (v: string): void => onEffortChange((v || undefined) as Effort | undefined)
  // Only a custom role shows a pinned id; tier and inherit roles read "Not set" (ux-review-config-2 N3).
  const exact = exactModelValue(role, tierModels)
  const stale = exact !== '' && !!catalog && !catalog.some((m) => m.id === exact)
  const name = connectionLabel(connection)
  const effortId = `role-effort-${role.id}`

  return (
    <div className="role-model-field">
      {error ? (
        <div className="role-trow">
          <span className="role-trow-text">
            <span className="role-trow-label">Model</span>
            <span className="ui-hint invalid-text">Could not load models</span>
          </span>
          <Button size="sm" variant="ghost" onClick={() => void loadModels(connection)}>
            Retry
          </Button>
        </div>
      ) : !catalog ? (
        <div className="role-trow">
          <span className="role-trow-text">
            <span className="role-trow-label">Model</span>
          </span>
          <div className="skeleton role-skel" aria-busy="true" />
        </div>
      ) : (
        <div className="role-trow is-select">
          <ModelSelect label="Model" value={choice} groups={groups} description={description} onChange={pick} testId="role-model" />
        </div>
      )}
      {catalog && (
        <div className="role-trow is-select">
          <ModelSelect
            label="Exact model"
            value={exact}
            groups={exactModelGroups(catalog, proxy, exact)}
            invalid={stale}
            message={stale ? `Not available on ${name}. Choose another model or Not set.` : undefined}
            description={proxy ? `Any model ${name} serves.` : 'Leave it on Not set to follow the tier.'}
            onChange={(v) => onModelChange(applyExactModel(v, tierModels, role))}
            testId="role-exact-model"
          />
        </div>
      )}
      {runsOnSelect}
      {rootLine}
      <div className="role-trow">
        <span className="role-trow-text">
          {choiceControl(effort.options.length) === 'segmented' ? (
            // A radiogroup is named by aria-labelledby; a label element cannot point at it.
            <span className="role-trow-label" id={`${effortId}-label`}>
              Effort
            </span>
          ) : (
            <label className="role-trow-label" htmlFor={effortId} id={`${effortId}-label`}>
              Effort
            </label>
          )}
          <span className="ui-hint">How hard it thinks. Default lets OrgAI choose per task.</span>
        </span>
        {choiceControl(effort.options.length) === 'segmented' ? (
          <div className="seg size-sm" role="radiogroup" aria-labelledby={`${effortId}-label`} id={effortId} data-testid="role-effort" aria-describedby={effort.note ? `role-effort-note-${role.id}` : undefined}>
            {effort.options.map((o) => (
              <label key={o.value} className={`seg-item ${(role.effort ?? '') === o.value ? 'on' : ''}`}>
                <input type="radio" name={`role-effort-${role.id}`} value={o.value} checked={(role.effort ?? '') === o.value} data-testid={`role-effort-${o.value || 'default'}`} onChange={() => setEffort(o.value)} />
                {o.label}
              </label>
            ))}
          </div>
        ) : (
          <select id={effortId} className="select" value={role.effort ?? ''} aria-describedby={effort.note ? `role-effort-note-${role.id}` : undefined} data-testid="role-effort" onChange={(e) => setEffort(e.target.value)}>
            {effort.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        {effort.note && (
          <span className="ui-hint role-trow-note" id={`role-effort-note-${role.id}`} data-testid="role-effort-unsupported">
            {effort.note}
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * The Model tab's tier cards (`.og-tier-card`, TeamRole.md 3.3): the tiers the role's connection maps, cheapest first, each
 * with the exact model it resolves to, a one-line use and a relative cost rank (1 to 4 marks; a rank, never a price, so
 * unknown cost is never shown as zero). Nothing is checked while the role inherits or pins an exact model. Hidden until
 * the connection is connected and its models are loaded, because no tier maps before that. Picking applies at once.
 */
export function RoleTierChoice({ project, role, onModelChange }: { project: Project; role: Role; onModelChange: ModelEdit }): ReactElement | null {
  const connection = roleConnection(role, project)
  const list = useAppStore((s) => s.connections)
  const catalog = useAppStore((s) => s.models[connection])
  const view = useMemo(() => connectionsViewOf(list), [list])
  const tierModels = useMemo(() => roleTierContext(role, project, view, catalog).tierModels, [role, project, view, catalog])
  const connected = list?.find((c) => c.connection.id === connection)?.status.state === 'connected'
  const tiers = PLAIN_TIER_ORDER.filter((t) => tierModels[t])
  if (!connected || !catalog || tiers.length === 0) return null
  const choice = roleModelChoice(role, tierModels)
  return (
    <ChoiceCards
      label="Model tier"
      testId="role-model-tiers"
      value={tiers.includes(choice as ModelTier) ? (choice as ModelTier) : null}
      options={tiers.map((t) => ({
        value: t, label: TIER_LABEL[t],
        detail: (isProxyId(connection) && catalog.find(m => m.id === tierModels[t])?.label) || tierModels[t],
        note: TIER_USE[t], costMarks: TIER_COST_RANK[t], testId: `role-model-tier-${t}`
      }))}
      onChange={(t) => {
        const w = applyModelChoice(t, tierModels)
        if (w) onModelChange(w)
      }}
    />
  )
}
