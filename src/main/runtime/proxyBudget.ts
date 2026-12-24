import { defaultTierModels } from '@shared/defaults'
import { isBuiltinConnectionId, MODEL_TIERS, type ModelTier, type ProviderModel } from '@shared/types'
import type { RunConnection, RuntimeContext } from './types'

/**
 * One ledger per run. The key is the connection, not the agent or model name alone. A bridge
 * uses its own snapshot and protocol, but shares exhaustion with other sessions on that gateway.
 * Never derive authorization from an error message, a display name or a provider-suggested replacement.
 */
export class TeamGatewayBudget {
  private readonly exhausted = new Map<string, Set<string>>()
  private readonly redirects = new Map<RunConnection, Map<string, string>>()

  constructor(
    private readonly routes: readonly RunConnection[],
    private readonly catalog: () => readonly ProviderModel[],
    private readonly allowed: (connection: RunConnection, model: string, tier: ModelTier, previous?: ModelTier) => boolean,
    private readonly warn: (message: string) => void
  ) {}

  private eligible(route: RunConnection, id: string): boolean {
    return !isBuiltinConnectionId(route.connection) && this.routes.includes(route) &&
      (route.adapter === 'claude' || route.adapter === 'codex') && !!route.models?.includes(id)
  }

  exhaust(route: RunConnection, model: string): void {
    if (!route.budgetFallback || !this.eligible(route, model)) return
    const spent = this.exhausted.get(route.connection) ?? new Set<string>()
    spent.add(model)
    this.exhausted.set(route.connection, spent)
  }

  /** Strictly synchronous. The gateway writes the approved body immediately after this check. */
  select(route: RunConnection, requested: string, rejected: boolean): string | undefined {
    if (!route.budgetFallback) return
    if (rejected) this.exhaust(route, requested)
    const spent = this.exhausted.get(route.connection)
    if (!spent?.has(requested) || !this.eligible(route, requested)) return
    const next = this.choose(route, requested, spent, false)
    if (next) return next
    this.warn('No other compatible model tier is available under the current spending limits. Check the gateway budget and tier mappings.')
    if (!rejected) throw new Error('No compatible model under current spending limits.')
    return undefined
  }

  /** Report-local, with no impact on the budget ledger or any other agent. */
  reportAlternative(route: RunConnection, requested: string, pinned?: string): string | undefined {
    if (!route.reportServerFallback || route.adapter !== 'codex' || !this.eligible(route, requested)) return
    return this.choose(route, requested, this.exhausted.get(route.connection) ?? new Set(), true, pinned)
  }

  private choose(route: RunConnection, requested: string, spent: ReadonlySet<string>, report: boolean, pinned?: string): string | undefined {
    const compatible = this.catalog().filter(m => m.connection === route.connection && m.adapter === route.adapter &&
      m.id !== 'inherit' && route.models!.includes(m.id))
    const byId = new Map(compatible.map(m => [m.id, m]))
    // A proxy has one set of tier controls even when it exposes both protocols. Prefer the
    // configured model, then the catalog's same-protocol choice if the tier uses another runtime.
    const defaults = defaultTierModels(compatible)
    const previous = MODEL_TIERS.find(t => route.tierModels?.[t] === requested) ?? byId.get(requested)?.tier
    const choices = new Set<string>()
    for (const tier of MODEL_TIERS) {
      const saved = route.tierModels?.[tier]
      const model = saved && byId.has(saved) ? saved : defaults[tier]
      if (!model || model === requested || spent.has(model) || choices.has(model) || (pinned && model !== pinned)) continue
      choices.add(model)
      if (!this.allowed(route, model, tier, previous)) continue
      if (report) {
        if (!pinned) this.warn(`A delegated Codex request returned server_error again before producing output. Trying the ${tier} tier on the same gateway.`)
        return model
      }
      const changes = this.redirects.get(route) ?? new Map<string, string>()
      if (changes.get(requested) !== model) {
        this.warn(`Gateway budget exhausted. Continuing the ${route.adapter === 'claude' ? 'Claude' : 'Codex'} request on the ${tier} tier of the same proxy.`)
      }
      changes.set(requested, model)
      this.redirects.set(route, changes)
      return model
    }
    return undefined
  }

  /** Only accept an observed lead change that follows an authorized chain on the original connection. */
  redirected(route: RunConnection, from: string, to: string): boolean {
    const changes = this.redirects.get(route)
    if (!changes || from === to) return false
    let current: string | undefined = from
    for (let i = 0; i < changes.size && current; i++) {
      current = changes.get(current)
      if (current === to) return true
    }
    return false
  }
}

/** Bind the session's actual route. A bridged child cannot choose its parent's provider. */
export function gatewayBudgetOptions(
  ctx: RuntimeContext,
  stopped: () => boolean,
  selected?: (model: string, threadId?: string) => void,
  activeThread?: (threadId: string | undefined) => boolean
) {
  const { connection, gatewayBudget } = ctx
  if (!connection?.budgetFallback || !gatewayBudget || isBuiltinConnectionId(connection.connection)) return {}
  return {
    budgetFallback(model: string, rejected: boolean, threadId?: string) {
      if (stopped() || ctx.assignmentCurrent?.() === false) throw new Error('The assignment ended.')
      // An older client can omit thread-id on ordinary traffic. Do not authorize new charges
      // or update any agent for such a request, even when the lead appears to be the only active turn.
      if (activeThread && !activeThread(threadId)) return undefined
      const next = gatewayBudget.select(connection, model, rejected)
      if (next) selected?.(next, threadId)
      return next
    },
    onTierExhausted(model: string, threadId?: string) {
      if (!activeThread || activeThread(threadId)) gatewayBudget.exhaust(connection, model)
    }
  }
}
