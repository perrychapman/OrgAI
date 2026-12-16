import { adapterForProject, adapterOnConnection, connectionProviderLabel, effortOptionsFor, importTierForModel, modelFamily, modelForTier, roleConnection, settingTier, type TierContext } from './defaults'
import type { ConnectionId, Project, ProviderAuth, ProxyConnection, Role } from './types'

export const runProviderModelId = (roleId: string, connection: ConnectionId): string => `${roleId}:${connection}`

/** Route a copy of a team through the selected account, including roles pinned to a different connection. */
export function projectForRunProvider(
  project: Project,
  context: TierContext & { anthropicAuth?: ProviderAuth; proxies?: ProxyConnection[] }
): Project {
  const { connection, catalog = [], anthropicAuth: auth = { kind: 'subscription' } } = context
  const tierContext = { ...context, catalog: catalog.some((entry) => entry.connection === connection) ? catalog : undefined }
  const choices = new Map(project.runProviderModels?.filter((entry) => entry.connection === connection).map((entry) => [entry.roleId, entry]))
  const roles = project.roles.map((role): Role => {
    const { connection: _connection, ...next } = role
    const choice = choices.get(role.id)
    if (choice?.effort !== undefined) next.effort = choice.effort ?? undefined
    if (choice?.maxEffort !== undefined && (next.staffing || choice.maxEffort !== null)) {
      next.staffing = { mode: 'auto', ...next.staffing, maxEffort: choice.maxEffort ?? undefined }
    }
    if (choice?.model !== undefined) {
      const mapped = choice.tier ? modelForTier(choice.tier, tierContext) : undefined
      return { ...next, model: mapped?.model ?? choice.model, tier: mapped?.tier ?? choice.tier }
    }
    const original = roleConnection(role, project)
    const known = catalog.find((entry) => entry.connection === original && entry.id === role.model)
    const tier = role.tier ?? known?.tier ?? settingTier(role.model) ?? importTierForModel(role.model)
    // Preserve inheritance and exact picks that already belong to the selected provider.
    if ((role.model === 'inherit' && role.reportsTo !== null) || (original === connection && (known || (connection === 'anthropic' && settingTier(role.model))))) return next
    const target = modelForTier(tier ?? (role.reportsTo === null ? 'deep' : 'everyday'), tierContext)
    return { ...next, model: target?.model ?? 'inherit', ...(target ? { tier: target.tier } : {}) }
  })
  const routed: Project = {
    ...project,
    provider: { ...project.provider, connection, label: connectionProviderLabel(connection, auth, context), auth },
    roles
  }
  const { adapter } = adapterForProject(routed, catalog)
  return {
    ...routed,
    provider: { ...routed.provider, id: adapter },
    roles: roles.map(({ effort, ...role }) => {
      const family = catalog.find((entry) => entry.connection === connection && entry.id === role.model)?.family ?? modelFamily(role.model)
      const roleAdapter = role.model === 'inherit' ? adapter : adapterOnConnection(connection, family)
      return effort && effortOptionsFor(roleAdapter).includes(effort) ? { ...role, effort } : role
    })
  }
}
