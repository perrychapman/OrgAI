import type { ReactElement } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { Bot, Network, Sparkles } from 'lucide-react'
import type { ConnectionId, ConnectionInfo, Project } from '@shared/types'
import { adapterForProject, projectConnection, roleConnection } from '@shared/defaults'
import { useAppStore } from '../../store/useAppStore'
import { Avatar, avatarInitials } from '../ui/Avatar'
import { Badge } from '../ui/Badge'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Switch } from '../ui/Switch'
import { ConnectionStatusBadge } from '../ui/ConnectionStatusBadge'
import { rowClass } from '../ui/Row'
import { BrandMark } from '../brand/BrandMark'
import { brandMark } from '../brand/brandMarks'
import { Icon } from '../ui/Icon'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { ProjectCard } from '../settings/ProjectCard'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import RemapPreviewDialog from '../RemapPreviewDialog'
import { otherFamilyRoles, previewRemap, projectStartRefusal, proxyFamilyNotice, roleTier, routeLines, tierMappingLines, FAMILY_LABEL } from '../../lib/remap'
import { BRIDGED_NOTE, ownConnection } from '../../lib/roleConnection'
import { PLAIN_TIER_WORD } from '../../lib/tierWords'
import { connectionKindLabel, connectionLabel, connectionWithAuth, isProxyId } from '../../lib/connectionLabel'
import { APP_SETTINGS_SECTIONS, requestAppSettingsSection, requestModelPrice } from '../../lib/settingsTarget'

/** More entries than this and the list scrolls inside its own region (styles/settings.css, `.pconn-list`). */
export const PCONN_LIST_ROWS = 5

const NOT_CONNECTED_WHY = 'Not connected. Connect it in Settings > AI providers.'

function Mark({ id }: { id: ConnectionId }): ReactElement {
  if (brandMark(id)) return <BrandMark id={id} />
  return <Icon icon={id === 'openai' ? Bot : id === 'anthropic' ? Sparkles : Network} size="sm" />
}

/** App settings > AI providers. */
function openConnections(): void {
  requestAppSettingsSection(APP_SETTINGS_SECTIONS.connections)
  useAppStore.getState().setView('appSettings')
}

/** "3 roles use Anthropic by default · 1 runs on its own connection" (the line above the role list). */
export function rolesLineFor(project: Project, everyday: string | undefined): string {
  const current = projectConnection(project)
  const rolesOn = project.roles.length
  const ownCount = project.roles.filter((r) => ownConnection(r) !== undefined).length
  const defaultCount = rolesOn - ownCount
  return ownCount > 0
    ? `${defaultCount} ${defaultCount === 1 ? 'role uses' : 'roles use'} ${connectionLabel(current)} by default · ${ownCount} ${ownCount === 1 ? 'runs' : 'run'} on ${ownCount === 1 ? 'its own connection' : 'their own connections'}`
    : `${rolesOn} ${rolesOn === 1 ? 'role uses' : 'roles use'} ${connectionLabel(current)} by default${everyday ? ` · Everyday tier: ${everyday}` : ''}`
}

/**
 * Models > Role models (ProjectSettings.md 3.2): every role with its connection, its tier in plain words and its model
 * id, read only and always open; "Edit on Team" goes to the Team tab, and model prices stay a plain link to App
 * settings. Role names and model ids are plain text.
 */
export function RoleModelsCard({ project }: { project: Project }): ReactElement {
  const setView = useAppStore((s) => s.setView)
  const ownCount = project.roles.filter((r) => ownConnection(r) !== undefined).length
  const everyday = useAppStore((s) => s.connections?.find((c) => c.connection.id === projectConnection(project))?.connection.tierModels?.everyday)
  return (
    <ProjectCard
      id="settings-section-role-models"
      title="Role models"
      count={project.roles.length}
      testId="role-models"
      action={
        <Button variant="link" size="sm" testId="role-models-edit-team" onClick={() => setView('team')}>
          Edit on Team
        </Button>
      }
      hint={<span data-testid="project-connection-roles-line">{rolesLineFor(project, everyday)}</span>}
    >
      {ownCount > 0 && (
        <p className="settings-block-hint" data-testid="project-connection-bridged-note">
          {BRIDGED_NOTE}
        </p>
      )}
      <ul className="ui-list is-flush settings-bleed settings-plain-list" aria-label="Role models">
        {project.roles.map((r) => {
          const tier = r.model === 'inherit' ? undefined : roleTier(r)
          const own = ownConnection(r) !== undefined
          const conn = connectionLabel(roleConnection(r, project))
          const tierWord = tier ? PLAIN_TIER_WORD[tier] : r.model === 'inherit' ? 'Inherit' : 'Custom'
          return (
            <li key={r.id} className="ui-row" data-pinned={own ? 'true' : undefined} data-testid="role-model-row">
              <span className="ui-row-lead">
                <Avatar initials={avatarInitials(r.name)} hue={r.color} size={28} />
              </span>
              <span className="ui-row-main">
                <span className="ui-row-title">{r.name}</span>
                <span className="ui-row-meta">
                  <span data-testid="role-model-connection">{own ? `Runs on ${conn} (own)` : conn}</span>
                  {` · ${tierWord}`}
                </span>
              </span>
              <span className="ui-row-end mono settings-model-id">{r.model === 'inherit' ? "its parent's model" : r.model}</span>
            </li>
          )
        })}
      </ul>
      <p className="settings-block-hint" data-testid="model-prices-link">
        Model prices are set in App settings.{' '}
        <Button
          variant="link"
          size="sm"
          onClick={() => {
            requestModelPrice()
            setView('appSettings')
          }}
        >
          Open model prices
        </Button>
      </p>
    </ProjectCard>
  )
}

/**
 * Models > Testing (development builds, ProjectSettings.md 3.2): run the project on the scripted mock adapter. Shown when
 * the app has the mock adapter or the project is already on it; saved at once.
 */
export function MockAdapterCard({ project }: { project: Project }): ReactElement | null {
  const appInfo = useAppStore((s) => s.appInfo)
  const models = useAppStore((s) => s.models)
  const [error, setError] = useState<string | null>(null)
  const mock = project.provider.id === 'mock'
  if (!(appInfo?.mockAdapter || mock)) return null
  const catalog = models[projectConnection(project)] ?? []
  const toggleMock = async (on: boolean): Promise<void> => {
    setError(null)
    try {
      const provider = on
        ? { ...project.provider, id: 'mock' as const }
        : { ...project.provider, id: adapterForProject({ ...project, provider: { ...project.provider, id: 'claude' } }, catalog).adapter }
      await useAppStore.getState().saveProjectNow({ ...project, provider })
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <SettingsRowsCard id="settings-section-testing" title="Testing">
      <SettingRow
        id="mock-adapter-row"
        title="Run on the mock adapter"
        description={
          mock && !appInfo?.mockAdapter
            ? 'Not loaded in this app. Turn off to use your connection.'
            : mock
              ? 'On: runs use scripted data, not the connection above.'
              : 'Scripted runs, no tokens.'
        }
        control={<Switch checked={mock} onChange={(on) => void toggleMock(on)} label="Run on the scripted mock adapter" describedBy={settingDescId('mock-adapter-row')} testId="mock-adapter-toggle" />}
      />
      {error && (
        <Banner tone="danger" testId="mock-adapter-error">
          {error}
        </Banner>
      )}
    </SettingsRowsCard>
  )
}

/**
 * Models > Default connection for roles (ProjectSettings.md 3.2). One line while there is nothing to choose; otherwise a
 * radio list over every connection: pick one, review the remap in RemapPreviewDialog (a change of connection can raise
 * spend, so it always goes through that confirm), apply with Undo. On a proxy, other roles may run other model families.
 */
export default function ProjectConnection({ project }: { project: Project }): ReactElement {
  const connections = useAppStore((s) => s.connections)
  const connectionsError = useAppStore((s) => s.connectionsError)
  const loadConnections = useAppStore((s) => s.loadConnections)
  const models = useAppStore((s) => s.models)
  const loadModels = useAppStore((s) => s.loadModels)
  const appInfo = useAppStore((s) => s.appInfo)
  // The effective default (connections:list isDefault), never the raw setting.
  const defaultConnection = useAppStore((s) => s.defaultConnection)
  const loadDefault = useAppStore((s) => s.loadDefaultConnection)
  const loadAppInfo = useAppStore((s) => s.loadAppInfo)
  const current = projectConnection(project)
  const [pending, setPending] = useState<ConnectionId | null>(null)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const target = pending ?? current

  useEffect(() => {
    void loadAppInfo()
    void loadDefault()
  }, [loadAppInfo, loadDefault])
  useEffect(() => {
    if (!connections) void loadConnections()
  }, [connections, loadConnections])
  useEffect(() => {
    if (!models[target]) void loadModels(target)
  }, [target, models, loadModels])

  const infoOf = (id: ConnectionId): ConnectionInfo | undefined => connections?.find((c) => c.connection.id === id)
  const targetInfo = infoOf(target)
  const catalog = models[target] ?? []
  const tierModels = targetInfo?.connection.tierModels ?? {}
  const targetName = connectionLabel(target)

  const rootRole = project.roles.find((r) => r.reportsTo === null)
  const adapter = adapterForProject({ ...project, provider: { ...project.provider, connection: target } }, catalog)
  const targetIsProxy = isProxyId(target)
  const otherFamilies = useMemo(() => (targetIsProxy ? otherFamilyRoles(project, catalog) : []), [targetIsProxy, project, catalog])
  const familyNotice = proxyFamilyNotice(adapter.family, otherFamilies.length)
  const refusal = projectStartRefusal({ ...project, provider: { ...project.provider, connection: target } }, connections, catalog)

  const change = useMemo(
    () => previewRemap({ project, connection: target, tierModels, catalog, switching: pending !== null && pending !== current }),
    [project, target, tierModels, catalog, pending, current]
  )

  const apply = async (): Promise<void> => {
    if (!pending) return
    setBusy(true)
    setError(null)
    try {
      const before = project
      const out = await window.orgai.projects.remapModels({ projectId: project.id, connection: pending })
      useAppStore.getState().replaceProject(out.project)
      useAppStore.getState().pushRemapNotice(`after switching ${project.name} to ${connectionLabel(pending)}`, [out.result], [before])
      setPending(null)
      setPreview(false)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const mock = project.provider.id === 'mock'
  // While the project runs on the mock adapter the list is locked: drop a pick made before, so no "Review changes" stays.
  const lockedNow = mock && !!appInfo?.mockAdapter
  useEffect(() => {
    if (lockedNow) setPending(null)
  }, [lockedNow])
  const disconnected =(id: ConnectionId): boolean => infoOf(id)?.status.state !== 'connected'
  const noRootModel = targetIsProxy && rootRole?.model === 'inherit' && !tierModels.top
  const connectedCount = connections?.filter((c) => c.status.state === 'connected').length ?? 0
  // Nothing to choose: one connected connection and the project is on it.
  const simple = !!connections && connectedCount < 2 && !disconnected(current) && !pending

  const providersLink = (
    <Button variant="link" size="sm" testId="project-connection-providers" onClick={openConnections}>
      AI providers
    </Button>
  )

  if (connectionsError && !connections) {
    return (
      <ProjectCard id="settings-section-connection" title="Default connection for roles" action={providersLink}>
        <Banner tone="danger" title="Could not load connections" actions={<Button size="sm" onClick={() => void loadConnections()}>Retry</Button>}>
          {connectionsError}
        </Banner>
      </ProjectCard>
    )
  }

  // A proxy: one connection for the project, any model it serves; the orchestrator's family picks the adapter.
  const refusalBanner = refusal && (
    <Banner tone="danger" testId="project-start-refusal">
      {refusal}
    </Banner>
  )
  const proxyNotice = targetIsProxy && (
    <>
      {/* Only when some role is on another family (UI review L9); a refused start shows the danger banner instead. */}
      {familyNotice && !refusal && (
        <Banner tone="info">
          <span data-testid="proxy-family-notice"> {familyNotice}</span>
        </Banner>
      )}
      <SettingRow
        title="Orchestrator model family"
        description="Change the orchestrator's model to change the family."
        control={<Badge tone="neutral">{adapter.family ? FAMILY_LABEL[adapter.family] : 'Unknown'}</Badge>}
      />
    </>
  )

  if (simple) {
    const info = infoOf(current)
    return (
      <ProjectCard id="settings-section-connection" title="Default connection for roles" action={providersLink}>
        <p className="settings-block-line" data-testid="project-connection-line">
          Default connection for roles: {info ? connectionWithAuth(info) : connectionLabel(current)}.
        </p>
        {error && <Banner tone="danger">{error}</Banner>}
        {refusalBanner}
        {proxyNotice}
      </ProjectCard>
    )
  }

  // Only roles that follow the project move on a switch; roles on their own connection keep theirs.
  const tierLines = tierMappingLines(tierModels, pending !== null && pending !== current ? project.roles.filter((r) => ownConnection(r) === undefined) : project.roles, targetName)
  const routes = targetIsProxy ? routeLines(tierModels, catalog) : []
  const mappingExtra = (
    <div className="remap-mapping" data-testid="remap-mapping">
      <p className="remap-mapping-title">On {targetName}</p>
      <ul className="remap-mapping-list">
        {tierLines.map((l) => (
          <li key={l.tier} data-testid="remap-tier-line" data-tier={l.tier} data-mapped={l.model ? 'true' : 'false'}>
            {l.model ? (
              <>
                {l.tierLabel}: <span className="mono">{l.model}</span>
              </>
            ) : (
              l.text
            )}
          </li>
        ))}
      </ul>
      {routes.length > 0 && (
        <ul className="remap-mapping-list remap-routes" data-testid="remap-routes" aria-label="How the mapped models are reached">
          {routes.map((r) => (
            <li key={r.route} data-route={r.route}>
              {r.text}
              {r.url && <span className="mono muted"> {r.url}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )

  const scrolls = (connections?.length ?? 0) > PCONN_LIST_ROWS
  const locked = mock && !!appInfo?.mockAdapter
  const hint = mock && appInfo?.mockAdapter
    ? 'Runs use the mock adapter until you turn it off.'
    : `A role can use another connection.${defaultConnection && defaultConnection !== current ? ` App default: ${connectionLabel(defaultConnection)}.` : ''}`

  return (
    <ProjectCard id="settings-section-connection" title="Default connection for roles" action={providersLink} hint={hint}>
      {error && !preview && <Banner tone="danger">{error}</Banner>}
      {!connections ? (
        <div className="ui-list is-flush settings-bleed" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="ui-row">
              <div className="skeleton" />
            </div>
          ))}
        </div>
      ) : (
        <fieldset
          className="ui-list is-flush settings-bleed pconn-list"
          data-testid="project-connection"
          data-scroll={scrolls ? 'true' : undefined}
          disabled={locked}
          aria-disabled={locked ? true : undefined}
        >
          <legend className="sr-only">Default connection for roles; a role can run on another in its Runs on</legend>
          {connections.map((info) => {
            const id = info.connection.id
            const on = target === id
            const unavailable = info.status.state !== 'connected' && id !== current
            const whyId = `pconn-why-${project.id}-${id}`
            const models = info.modelCount === 1 ? '1 model' : `${info.modelCount} models`
            return (
              <label
                key={id}
                className={rowClass({ selected: on, className: `pconn-row${unavailable ? ' is-unavailable' : ''}` })}
                data-testid="project-connection-option"
                data-id={id}
                data-state={info.status.state}
              >
                <span className="ui-row-lead">
                  <input
                    type="radio"
                    name={`pconn-${project.id}`}
                    checked={on}
                    disabled={unavailable}
                    aria-describedby={unavailable ? whyId : undefined}
                    onChange={() => setPending(id === current ? null : id)}
                  />
                </span>
                <span className="ui-row-lead" aria-hidden="true">
                  <Mark id={id} />
                </span>
                <span className="ui-row-main">
                  <span className="ui-row-title">
                    {connectionLabel(id)}
                    {current === id && pending ? ' (current)' : ''}
                  </span>
                  <span className="ui-row-meta">
                    {unavailable ? (
                      <span id={whyId} data-testid="project-connection-why">
                        {NOT_CONNECTED_WHY}
                      </span>
                    ) : (
                      `${connectionKindLabel(info.connection)} · ${models}`
                    )}
                  </span>
                </span>
                <span className="ui-row-end">
                  <ConnectionStatusBadge state={info.status.state} />
                </span>
              </label>
            )
          })}
        </fieldset>
      )}

      {connections && !mock && disconnected(target) && (
        <Banner tone="warning" actions={<Button size="sm" onClick={openConnections}>Open AI providers</Button>}>
          {targetInfo ? `${targetName} is not connected. Connect it to run this project.` : "This project's connection was removed. Choose another one below."}
        </Banner>
      )}

      {pending && (
        <div className="settings-foot" data-testid="project-connection-foot">
          <span className="settings-foot-text">Changing this remaps every role's model; you review the changes first.</span>
          <Button variant="ghost" onClick={() => setPending(null)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => setPreview(true)} disabled={noRootModel} title={noRootModel ? 'Choose a model for the orchestrator first' : undefined}>
            Review changes
          </Button>
        </div>
      )}

      {refusalBanner}
      {proxyNotice}

      <RemapPreviewDialog
        open={preview}
        projects={[change]}
        busy={busy}
        error={error}
        extra={mappingExtra}
        onCancel={() => setPreview(false)}
        onConfirm={() => void apply()}
        confirmDisabled={!!pending && disconnected(pending)}
        disabledReason={`${connectionLabel(pending ?? target)} is not connected, so its models cannot be checked. Connect it in Settings > AI providers first.`}
      />
    </ProjectCard>
  )
}
