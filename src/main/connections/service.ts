import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  adapterForFamily,
  adapterForProject,
  builtinModels,
  connectionConfigured,
  connectionIds,
  connectionInUse,
  connectionName,
  connectionProviderLabel,
  connectionRecord,
  connectionUsable,
  creationConnection,
  effectiveDefaultConnection,
  isConnectionId,
  isKnownConnection,
  modelFamily,
  modelForTier,
  nearestTiers,
  projectConnection,
  roleConnection,
  proxyModelsUrl,
  proxyOf,
  proxyOpenAIBase,
  settingTier,
  staffingModeOf
} from '@shared/defaults'
import { MODEL_TIERS, PROXIES_MAX, PROXY_KINDS, isBuiltinConnectionId, isProxyConnection } from '@shared/types'
import type {
  ProxyConnection,
  ProxyCreateInput,
  ProxyRemoveResult,
  ModelPriceInfo,
  ModelPricesQuery,
  AdapterChoice,
  ConnectionEvent,
  AppSettings,
  ConnectionChecks,
  ConnectionDefaultInput,
  ConnectionId,
  ConnectionInfo,
  ConnectionLoginMethod,
  ConnectionLoginStart,
  ConnectionLoginUpdate,
  ConnectionSecretInput,
  ConnectionStatus,
  ConnectionUpdateInput,
  ModelRef,
  ModelTier,
  ModelsQuery,
  Project,
  ProviderAuth,
  ProviderConnection,
  ProviderId,
  ProviderModel,
  ProxyRoute,
  RemapModelsInput,
  RemapModelsOutput,
  RemapReason,
  RemapResult,
  UsageStatus
} from '@shared/types'
import { CodexAppServer, codexHomeDir } from '../runtime/codexAppServer'
import { checkCodexRuntime, type CodexRuntimeCheck } from '../runtime/codexBinary'
import { listModelPrices, sanitizeModelPrice } from '../runtime/pricing'
import type { ProjectStore } from '../store/projects'
import { proxySecretKey, type SecretStore } from '../store/secrets'
import type { SettingsStore } from '../store/settings'
import { SyncedFile, storeSyncFor, type StoreSync } from '../store/shared/storeSync'
import type { AdapterModelInfo, RunConnection } from '../runtime/types'
import { anthropicStatus } from './anthropicAuth'
import { anthropicModelsToCatalog, builtinTierModels, makeDiscoveredModel, newerClaudeModel, openaiDiscoveredTier, suggestTierModels } from './catalog'
import { cancelLogin, listModels, validModelId, MODEL_TEXT_MAX, logoutAccount, onLoginCompleted, readAccount, readRateLimits, startLogin, type CodexRpc } from './codexAccount'
import { mapCodexRateLimits } from './codexUsage'
import { LITELLM_MAX_MODELS, catalogEcho, fetchLiteLLMKeyInfo, fetchLiteLLMSpend, fetchProxyModels, normalizeBaseUrl } from './litellm'
import { pricingFromCatalog } from '../runtime/pricing'
import { remapProject } from './remap'
import { defaultRefusal, withoutReplaced } from './defaultPick'
import { cleanProxyKey, cleanProxyName, isMockProxyUrl, newProxyId, normalizeProxyUrl } from './proxy'

export interface ConnectionServiceDeps {
  dataDir: string
  settings: SettingsStore
  projects: ProjectStore
  secrets: SecretStore
  broadcast(e: ConnectionEvent): void
  openExternal(url: string): Promise<void>
  fetch?: typeof fetch
  /** Create the (not yet started) Codex app-server client. Default: a CodexAppServer with OrgAI's CODEX_HOME. */
  codexFactory?: () => CodexAppServer
  /**
   * Where Codex is and whether its version is supported (cli-standalone 6.2), checked by the OpenAI probe for every
   * auth kind. Default: codexBinary.ts checkCodexRuntime (a file-system lookup plus a cached `codex --version`).
   */
  codexRuntime?: () => Promise<CodexRuntimeCheck>
  now?: () => number
  /** Info-level log line (default console.info; index.ts passes the main log). */
  logInfo?: (message: string) => void
  /** Probe the Anthropic connection. Default: anthropicAuth.anthropicStatus (runs `claude auth status`). */
  anthropicProbe?: typeof anthropicStatus
  /**
   * The models the Claude login offers right now (the adapter's listModels / SDK supportedModels). null = could not
   * say; the catalog is kept. Missing = no Anthropic discovery (builtin aliases only).
   */
  anthropicModels?: (auth: ProviderAuth) => Promise<AdapterModelInfo[] | null>
  /**
   * Called when effectiveDefault() may have moved (a status change, also in chosen mode, a key removed, a connection
   * turned off). index.ts re-broadcasts settings:changed when the effective default differs from the last one sent.
   */
  onDefaultChanged?: () => void
}

/** startDiscovery options. */
export interface DiscoveryOptions {
  /** Wait before the first check after boot. Default 20 s. */
  bootDelayMs?: number
  /** Time between checks. Default 60 minutes. */
  checkEveryMs?: number
  /** A connection whose last successful discovery is older than this is refreshed. Default 24 h. */
  staleAfterMs?: number
}

interface CodexLease {
  server: CodexAppServer
  leases: number
  offLogin: () => void
}

interface PendingLogin {
  lease: CodexLease
  method: ConnectionLoginMethod
}

type Tiers = Partial<Record<ModelTier, ModelRef>>

const sameTiers = (a: Tiers, b: Tiers): boolean => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b))
const sortKeys = (o: Tiers): [string, string | undefined][] => Object.entries(o).sort(([x], [y]) => x.localeCompare(y))

/** `{ baseUrl }` for a proxy model: claude family -> the Anthropic base URL, else the OpenAI base; {} when that is empty. */
function withBaseUrl(proxy: ProxyConnection, m: Pick<ProviderModel, 'family'>): { baseUrl?: string } {
  const url = m.family === 'claude' ? proxy.anthropicBaseUrl.trim().replace(/\/+$/, '') : proxyOpenAIBase(proxy)
  return url ? { baseUrl: url } : {}
}

/** discover(): a ChatGPT connection with no signed-in account has nothing to discover (not an error). */
const SIGNED_OUT = 'signed-out' as const
/** Version 2 proxy rows have been checked for raw and hashed credentials before persistence. */
const MODELS_FILE_VERSION = 2

/** A separate digest namespace prevents a quarantined ID equal to a key from storing the key's SHA-256. */
function quarantinedModelDigest(model: string): string {
  return createHash('sha256').update('OrgAI quarantined proxy model\0').update(model.trim()).digest('hex')
}

/** The provider label a project stores for a connection ('Claude', 'Codex (ChatGPT)' or the proxy's name). */
function providerLabelFor(id: ConnectionId, v: Pick<AppSettings, 'proxies'>): string {
  return id === 'anthropic' ? 'Claude' : id === 'openai' ? 'Codex (ChatGPT)' : connectionName(id, v)
}

/** Origins (scheme + host + port) that receive a proxy's key: base, effective OpenAI base and effective models URL. */
function proxyOrigins(p: ProxyConnection): Set<string> {
  const out = new Set<string>()
  for (const u of [p.anthropicBaseUrl, p.openaiBaseUrl || p.anthropicBaseUrl, p.modelsUrl || p.anthropicBaseUrl]) {
    if (!u) continue
    try {
      out.add(new URL(u).origin)
    } catch {
      // an unparsable stored value never counts as an origin
    }
  }
  return out
}

function sameProxyRoute(a: ProxyRoute, b: ProxyRoute): boolean {
  return a.anthropicBaseUrl === b.anthropicBaseUrl && (a.openaiBaseUrl ?? '') === (b.openaiBaseUrl ?? '') &&
    (a.modelsUrl ?? '') === (b.modelsUrl ?? '')
}

/**
 * Connections and the model catalog: probes, logins, discovery, tier mapping, project remaps and the per-run
 * model access (RunConnection). Proxy connections (AppSettings.proxies) are any number; each has its own key in the
 * SecretStore. Nothing here ever returns, broadcasts or logs a proxy key.
 * Statuses are cached; init(), test() and connect() refresh them, list() answers from the cache.
 */
export class ConnectionService {
  private statuses: Partial<Record<ConnectionId, ConnectionStatus>> = {}
  private discovered: Partial<Record<ConnectionId, ProviderModel[]>> = {}
  private modelsFile: string
  /** When each connection's discovery last succeeded (epoch ms), persisted in models.json. */
  private refreshedAt: Partial<Record<ConnectionId, number>> = {}
  /** The last scheduled-discovery failure per connection (cleared by a success). */
  private modelsErrors: Partial<Record<ConnectionId, string>> = {}
  private discoveryTimers: ReturnType<typeof setTimeout>[] = []
  private discoveryBusy = false
  private codex: Promise<CodexLease> | null = null
  /** The started lease; cleared synchronously when the server is released or exits. */
  private codexLease: CodexLease | null = null
  private pendingLogins = new Map<string, PendingLogin>()
  /** Activity (activeOAuthFlows): provider logins (ChatGPT browser / device code) still waiting for the user. */
  pendingLoginCount(): number { return this.pendingLogins.size }
  private disposed = false
  /** Aborts in-flight `claude auth status` children at dispose (they hold a cwd under the data folder). */
  private stopSignal = new AbortController()
  /**
   * Connections whose current 'disconnected' status is tentative (a LiteLLM base URL change or a saved key waiting
   * for Test and connect): effectiveDefault reads them as 'unknown', so they never move the default. Cleared by the
   * next definite status.
   */
  private tentative = new Set<ConnectionId>()
  /** Proxy ids removed in this session; a new id never reuses one (a run record or usage row may still name it). */
  private removedProxyIds = new Set<string>()

  /** Keeps models.json correct when several orgai sessions share the data folder (store/shared/storeSync.ts). */
  private modelsSync: SyncedFile
  private readonly storeSync: StoreSync
  private readonly overlayRoutes = new Map<string, ProxyRoute>()
  private readonly quarantinedModels = new Map<ConnectionId, Set<string>>()
  private readonly legacyModelCandidates = new Map<ConnectionId, Set<string>>()

  constructor(private deps: ConnectionServiceDeps) {
    this.modelsFile = join(deps.dataDir, 'models.json')
    this.storeSync = storeSyncFor(deps.dataDir)
    this.storeSync.locked(() => {
      for (const proxy of this.settingsNow().proxies) {
        if (!deps.secrets.fromOverlay(proxySecretKey(proxy.id))) continue
        const { anthropicBaseUrl, openaiBaseUrl, modelsUrl } = proxy
        this.overlayRoutes.set(proxy.id, { anthropicBaseUrl, openaiBaseUrl, modelsUrl })
      }
    })
    this.modelsSync = new SyncedFile(this.modelsFile, this.storeSync, (first) => this.loadModels(first))
    deps.settings.setProxyReadView((proxy) => this.readableProxy(proxy))
    deps.projects.setModelReadView((project) => this.readableProject(project))
  }

  private quarantined(id: ConnectionId, model: string): boolean {
    const digests = this.quarantinedModels.get(id)
    return !!digests?.size && digests.has(quarantinedModelDigest(model))
  }

  private quarantineReadReference(id: ConnectionId, model: string): boolean {
    if (this.quarantined(id, model)) return true
    const candidates = this.legacyModelCandidates.get(id)
    if (!candidates?.size) return false
    const digest = quarantinedModelDigest(model)
    if (!candidates.has(digest)) return false
    return this.storeSync.locked(() => {
      const route = this.deps.settings.proxyRoute(id)
      const key = route && this.proxyCredential(route).key
      if (!key || !catalogEcho(key)(model)) return false
      this.rememberModelDigests(this.quarantinedModels, id, [digest])
      return true
    })
  }

  private readableProxy(proxy: ProxyConnection): ProxyConnection {
    if (!this.quarantinedModels.has(proxy.id) && !this.legacyModelCandidates.has(proxy.id)) return proxy
    const tierModels = { ...proxy.tierModels }
    for (const tier of MODEL_TIERS) {
      const model = tierModels[tier]
      if (model && this.quarantineReadReference(proxy.id, model)) delete tierModels[tier]
    }
    return { ...proxy, tierModels }
  }

  private readableProject(project: Project): Project {
    if (!this.quarantinedModels.size && !this.legacyModelCandidates.size) return project
    return { ...project, roles: project.roles.map((role) =>
      this.quarantineReadReference(roleConnection(role, project), role.model) ? { ...role, model: 'inherit' } : role) }
  }

  private settingsNow(): AppSettings {
    return this.deps.settings.get()
  }

  /** The record of a built-in or existing proxy connection, or undefined. */
  private record(id: ConnectionId): ProviderConnection | undefined {
    return connectionRecord(this.settingsNow(), id)
  }

  /** The record of a known connection; throws "Unknown connection" for anything else (prototype keys included). */
  private need(id: unknown): ProviderConnection {
    const rec = isKnownConnection(this.settingsNow(), id) ? this.record(id) : undefined
    if (!rec) throw new Error('Unknown connection')
    return rec
  }

  private allIds(): ConnectionId[] {
    return connectionIds(this.settingsNow())
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now()
  }

  // ---------- persistence of discovered catalogs ----------

  /**
   * Read models.json into the catalogs. A re-read (`first` false: another orgai session discovered models) replaces
   * the lists the file holds and keeps the rest; when the file cannot be read then, the catalogs in memory stay.
   */
  private loadModels(first: boolean): void {
    try {
      if (!existsSync(this.modelsFile)) return
      const parsed = JSON.parse(readFileSync(this.modelsFile, 'utf8')) as {
        version?: number; models?: Record<string, unknown>; refreshedAt?: Record<string, unknown>
        quarantine?: Record<string, unknown>; legacyCandidates?: Record<string, unknown>
      }
      // Only connections that exist now: entries of a removed proxy (or junk ids) in an old file are left behind.
      for (const id of this.allIds()) {
        // Old proxy catalogs can contain credentials. Drop their freshness stamp too, so discovery runs again.
        if (!isBuiltinConnectionId(id) && parsed.version !== MODELS_FILE_VERSION) {
          this.quarantineLegacyModels(id, parsed.models?.[id])
          delete this.discovered[id]
          delete this.refreshedAt[id]
          continue
        }
        if (!isBuiltinConnectionId(id)) {
          this.rememberModelDigests(this.quarantinedModels, id, parsed.quarantine?.[id])
          this.rememberModelDigests(this.legacyModelCandidates, id, parsed.legacyCandidates?.[id])
        }
        const at = parsed.refreshedAt?.[id]
        if (typeof at === 'number' && Number.isFinite(at) && at > 0) this.refreshedAt[id] = at
        const list = parsed.models?.[id]
        if (Array.isArray(list)) {
          this.discovered[id] = list
            .slice(0, LITELLM_MAX_MODELS)
            .filter((m): m is ProviderModel => !!m && typeof m === 'object' && typeof (m as ProviderModel).id === 'string' && validModelId((m as ProviderModel).id) && (m as ProviderModel).connection === id)
            .map((m) => {
              // A stored price is untrusted file data: keep it only when it is valid, as a fresh object.
              const { price: stored, ...rest } = m
              const price = sanitizeModelPrice(stored)
              const capped: ProviderModel = {
                ...rest,
                ...(typeof rest.label === 'string' ? { label: rest.label.slice(0, MODEL_TEXT_MAX) } : {}),
                ...(typeof rest.hint === 'string' ? { hint: rest.hint.slice(0, MODEL_TEXT_MAX) } : {})
              }
              if (id === 'openai' && capped.source === 'discovered') {
                const { tier: _stale, ...withoutTier } = capped
                const tier = openaiDiscoveredTier(withoutTier.id, withoutTier.hint, withoutTier.recommended)
                const refreshed: ProviderModel = tier ? { ...withoutTier, tier } : withoutTier
                return price ? { ...refreshed, price } : refreshed
              }
              return price ? { ...capped, price } : capped
            })
        }
      }
    } catch (e) {
      if (!first) {
        console.error('Failed to read models.json again, keeping the catalogs in memory:', (e as Error).message)
        return
      }
      console.error('Failed to read models.json, starting empty:', (e as Error).message)
      this.discovered = {}
    }
  }

  private quarantineLegacyModels(id: ConnectionId, list: unknown): void {
    if (!Array.isArray(list)) return
    const models = list.slice(0, LITELLM_MAX_MODELS).flatMap((entry) => {
      const model: unknown = entry?.id
      return typeof model === 'string' && validModelId(model) ? [model] : []
    })
    this.rememberModelDigests(this.legacyModelCandidates, id, models.map(quarantinedModelDigest))
    this.storeSync.locked(() => {
      const route = this.deps.settings.proxyRoute(id)
      const key = route && this.proxyCredential(route).key
      if (!key) return
      this.rememberModelDigests(this.quarantinedModels, id, models.filter(catalogEcho(key)).map(quarantinedModelDigest))
    })
  }

  private rememberModelDigests(index: Map<ConnectionId, Set<string>>, id: ConnectionId, digests: unknown): void {
    if (!Array.isArray(digests) || !digests.length) return
    const all = index.get(id) ?? new Set<string>()
    for (const digest of digests.slice(0, LITELLM_MAX_MODELS)) {
      if (all.size >= LITELLM_MAX_MODELS) break
      if (typeof digest === 'string' && /^[0-9a-f]{64}$/.test(digest)) all.add(digest)
    }
    if (all.size) index.set(id, all)
  }

  private persistModels(): void {
    mkdirSync(dirname(this.modelsFile), { recursive: true })
    const tmp = `${this.modelsFile}.tmp`
    const quarantine = Object.fromEntries([...this.quarantinedModels].map(([id, digests]) => [id, [...digests]]))
    const legacyCandidates = Object.fromEntries([...this.legacyModelCandidates].map(([id, digests]) => [id, [...digests]]))
    writeFileSync(tmp, JSON.stringify({ version: MODELS_FILE_VERSION, models: this.discovered, refreshedAt: this.refreshedAt, quarantine, legacyCandidates }, null, 2), 'utf8')
    renameSync(tmp, this.modelsFile)
  }

  // ---------- catalog ----------

  private catalogFor(id: ConnectionId): ProviderModel[] {
    // Models another orgai session discovered since this one last looked.
    this.modelsSync.fresh()
    const found = (this.discovered[id] ?? []).filter((model) => !this.quarantined(id, model.id))
    if (id === 'anthropic') {
      // Discovered entries first (newest or recommended first), then any builtin alias discovery did not list: saved
      // roles keep working with their alias.
      const listed = new Set(found.map((m) => m.id))
      return [...found.map((m) => ({ ...m })), ...builtinModels('anthropic').filter((m) => !listed.has(m.id))]
    }
    // OpenAI placeholders stand in until model/list has answered.
    if (id === 'openai') return found.length ? found.map((m) => ({ ...m })) : builtinModels('openai')
    // Proxy models: baseUrl is derived here, at read time, from the proxy's current URLs (so a URL change shows at
    // once, without rediscovery); discovery stamps the same value into the stored entries.
    const proxy = proxyOf(this.settingsNow(), id)
    return found.map((m) => {
      const { baseUrl: _stale, ...rest } = m
      return proxy ? { ...rest, ...withBaseUrl(proxy, m) } : rest
    })
  }

  /** Every connection's catalog, for adapterForProject. */
  catalog(): ProviderModel[] {
    return this.allIds().flatMap((id) => this.catalogFor(id))
  }

  /** The last background discovery failure of a connection (ConnectionInfo.modelsError), or undefined. */
  modelsErrorFor(id: ConnectionId): string | undefined {
    return this.modelsErrors[id]
  }

  /** The catalog of one connection, or of every enabled connection. */
  models(query?: ModelsQuery): ProviderModel[] {
    if (query?.connection !== undefined) this.need(query.connection)
    if (query?.connection) return this.catalogFor(query.connection)
    return this.allIds().filter((id) => this.record(id)?.enabled).flatMap((id) => this.catalogFor(id))
  }

  /** models:prices: user overrides, proxy prices from the catalogs and the built-in table (pricing.ts listModelPrices). */
  prices(query?: ModelPricesQuery): ModelPriceInfo[] {
    return listModelPrices(query, this.deps.settings.get().modelPrices ?? [], this.allIds().flatMap((id) => this.catalogFor(id)))
  }

  /** Re-discover models (proxies, Codex) and return the new catalog. A failed discovery keeps the old catalog and sets an error status. */
  async refresh(query?: ModelsQuery): Promise<ProviderModel[]> {
    if (query?.connection !== undefined) this.need(query.connection)
    const ids = query?.connection ? [query.connection] : this.allIds().filter((id) => this.record(id)?.enabled)
    const results: RemapResult[] = []
    for (const id of ids) {
      const request = this.proxyRequest(id)
      try {
        const found = await this.discover(id)
        this.finishProxyRequest(request, () => {
          if (Array.isArray(found)) results.push(...this.applyCatalog(id, found, ['catalog']))
          else if (found === SIGNED_OUT) delete this.modelsErrors[id]
        })
      } catch (e) {
        this.finishProxyRequest(request, () =>
          this.setStatus(id, { state: 'error', detail: this.safeMessage(e), checkedAt: this.now() }))
      }
    }
    this.broadcastRemaps(results)
    return this.models(query)
  }

  /**
   * Ask the connection for its models, keeping only entries whose id passes validModelId (every provider's ids are
   * untrusted and flow into options.model and ANTHROPIC_DEFAULT_*_MODEL). null = nothing was discovered;
   * SIGNED_OUT = a ChatGPT connection without an account (nothing to discover, not an error).
   */
  private async discover(id: ConnectionId): Promise<ProviderModel[] | null | typeof SIGNED_OUT> {
    const found = await this.discoverRaw(id)
    return Array.isArray(found) ? found.filter((m) => validModelId(m.id) && !this.quarantined(id, m.id)) : found
  }

  private async discoverRaw(id: ConnectionId): Promise<ProviderModel[] | null | typeof SIGNED_OUT> {
    const route = this.storeSync.locked(() => {
      const proxy = proxyOf(this.settingsNow(), id)
      if (!proxy) return undefined
      if (!proxy.anthropicBaseUrl) throw new Error(`${proxy.name} has no base URL`)
      return { proxy, key: this.proxyKey(proxy, `${proxy.name} has no API key`) }
    })
    if (route) {
      const { proxy, key } = route
      const models = await fetchProxyModels(proxyModelsUrl(proxy), key, this.deps.fetch ?? fetch, { kind: proxy.kind, litellmFeatures: proxy.litellmFeatures, connection: proxy.id, baseUrl: proxy.anthropicBaseUrl })
      return models.map((m) => ({ ...m, ...withBaseUrl(proxy, m) }))
    }
    if (id === 'openai') {
      if (this.deps.settings.get().connections.openai.auth.kind !== 'chatgpt') return null
      const list = await this.withCodex(async (rpc) => {
        const account = await readAccount(rpc)
        return account.account ? listModels(rpc) : null
      })
      if (!list) return SIGNED_OUT
      return list.map((m) => {
        const tier = openaiDiscoveredTier(m.id, m.description, m.isDefault)
        return makeDiscoveredModel('openai', { id: m.id, label: m.label, family: 'openai', hint: m.description, recommended: m.isDefault, ...(tier ? { tier } : {}) })
      })
    }
    const list = await this.deps.anthropicModels?.(this.deps.settings.get().connections.anthropic.auth)
    if (!list?.length) return null
    const found = anthropicModelsToCatalog(list)
    return found.length ? found : null
  }

  /**
   * Store a discovered catalog, refill the tier mapping and remap the connection's projects. Returns the
   * remap results (callers broadcast them). Broadcasts models.updated when the catalog's ids changed.
   * An empty OpenAI list is ignored so the placeholders stay.
   */
  private applyCatalog(id: ConnectionId, found: ProviderModel[], reasons: RemapReason[]): RemapResult[] {
    // Central id check (discover() already filters; this guards any other caller).
    found = found.filter((m) => validModelId(m.id))
    if (id === 'openai' && found.length === 0) return []
    const before = this.catalogFor(id)
    const beforeIds = before.map((m) => m.id).join('\n')
    const previousSuggestion = suggestTierModels(id, before)
    const refreshedAt = this.now()
    this.modelsSync.change(() => {
      this.discovered[id] = found
      this.refreshedAt[id] = refreshedAt
      this.persistModels()
    })
    delete this.modelsErrors[id]
    const catalog = this.catalogFor(id)
    const changed = beforeIds !== catalog.map((m) => m.id).join('\n')
    const { previous, next } = this.retier(id, catalog, previousSuggestion)
    this.deps.broadcast({ type: 'models.updated', connection: id, models: catalog, changed, refreshedAt })
    const results: RemapResult[] = []
    for (const reason of reasons) results.push(...this.remapConnectionProjects(id, next, previous, reason))
    return results
  }

  /** Tiers whose mapping follows the catalog's suggestion: autoTiers, else derived from the stored mapping. */
  private autoTiersOf(id: ConnectionId, tierModels: Tiers, stored: ModelTier[] | undefined, suggestion: Tiers): Set<ModelTier> {
    if (stored) return new Set(stored)
    const builtin = builtinTierModels(id)
    const out = new Set<ModelTier>()
    for (const tier of MODEL_TIERS) {
      const cur = tierModels[tier]?.trim()
      if (!cur || cur === builtin[tier] || cur === suggestion[tier]) out.add(tier)
    }
    return out
  }

  /**
   * Re-derive the tier mapping against a catalog and save it with autoTiers when either changed. An auto tier
   * follows the catalog's suggestion; a user tier is kept while its model is still listed, else it falls back to the
   * suggestion and becomes auto. Returns the mapping before and after.
   */
  private retier(id: ConnectionId, catalog: readonly ProviderModel[], previousSuggestion: Tiers): { previous: Tiers; next: Tiers } {
    const conn = this.need(id)
    const previous = conn.tierModels
    const suggestion = suggestTierModels(id, catalog)
    const ids = new Set(catalog.map((m) => m.id))
    const auto = this.autoTiersOf(id, previous, conn.autoTiers, previousSuggestion)
    const next: Tiers = {}
    for (const tier of MODEL_TIERS) {
      const cur = previous[tier]?.trim()
      const want = suggestion[tier]
      if (!cur) {
        if (want) {
          next[tier] = want
          auto.add(tier)
        }
      } else if (auto.has(tier)) {
        const keep = want ?? (ids.has(cur) ? cur : undefined)
        if (keep) next[tier] = keep
        else auto.delete(tier)
      } else if (ids.has(cur)) next[tier] = cur
      else if (want) {
        next[tier] = want
        auto.add(tier)
      }
    }
    const autoTiers = MODEL_TIERS.filter((t) => auto.has(t) && next[t])
    if (!sameTiers(previous, next) || JSON.stringify(conn.autoTiers) !== JSON.stringify(autoTiers)) {
      this.saveConnection({ ...conn, tierModels: next, autoTiers } as ProviderConnection)
    }
    return { previous, next }
  }

  // ---------- statuses ----------

  /**
   * Store and broadcast a status. A definite status (probe results, logout, a removed key) may rewrite the automatic
   * default; `definite: false` (a base URL change, a saved key waiting for Test and connect) never does, and
   * effectiveDefault reads that status as 'unknown' until the next definite one.
   */
  private setStatus(id: ConnectionId, status: ConnectionStatus, opts: { definite?: boolean } = {}): ConnectionStatus {
    this.need(id)
    const before = this.effectiveDefault()
    this.statuses[id] = status
    if (opts.definite === false) this.tentative.add(id)
    else this.tentative.delete(id)
    this.deps.broadcast({ type: 'connection.status', connection: id, status })
    if (opts.definite !== false && (status.state === 'connected' || status.state === 'disconnected' || status.state === 'error')) this.rewriteDefault()
    this.defaultMayHaveMoved(before)
    return status
  }

  /** Tell index.ts (onDefaultChanged) when the effective default differs from `before`. */
  private defaultMayHaveMoved(before: ConnectionId): void {
    if (this.effectiveDefault() === before) return
    try {
      this.deps.onDefaultChanged?.()
    } catch (e) {
      console.warn(`Default connection listener failed: ${this.safeMessage(e)}`)
    }
  }

  /**
   * While the user has not picked a default, keep the stored default equal to the effective one. effectiveDefault
   * moves only after a definite 'disconnected' (or a connection turned off), never on 'error', 'connecting' or
   * 'unknown'. The first rewrite remembers what it replaced (AppSettings.defaultConnectionReplaced); when that
   * connection reports 'connected' again the default moves back and the field is cleared. Writes chosen false.
   */
  private rewriteDefault(): void {
    let s = this.deps.settings.get()
    if (s.defaultConnectionChosen === true) return
    // A replaced connection that is no longer configured can never be moved back to: forget it.
    const old = s.defaultConnectionReplaced
    if (old !== undefined && !(isConnectionId(old) && connectionConfigured(old, s))) {
      s = this.deps.settings.set({ ...withoutReplaced(s), defaultConnectionChosen: false })
    }
    const next = this.effectiveDefault()
    const replaced = s.defaultConnectionReplaced
    if (next === s.defaultConnection) {
      if (replaced === next) this.deps.settings.set({ ...withoutReplaced(s), defaultConnectionChosen: false })
      return
    }
    const back = next === replaced
    this.deps.settings.set(
      back
        ? { ...withoutReplaced(s), defaultConnection: next, defaultConnectionChosen: false }
        : { ...s, defaultConnection: next, defaultConnectionChosen: false, defaultConnectionReplaced: replaced ?? s.defaultConnection }
    )
    const label = (id: ConnectionId): string => connectionName(id, s)
    const why = back ? `${label(next)} is connected again` : `${label(s.defaultConnection)} is not connected`
    ;(this.deps.logInfo ?? ((m) => console.info(m)))(`Default connection is now ${label(next)} (automatic: ${why})`)
  }

  /** Whether a connection can be the default now (configured and connected). */
  isUsable(id: ConnectionId): boolean {
    return connectionUsable(id, this.settingsNow(), this.statuses[id]?.state)
  }

  /** The refusal for making an unusable connection the default, or null when it is usable. */
  defaultRefusalFor(id: ConnectionId): string | null {
    return this.isUsable(id) ? null : defaultRefusal(id, this.settingsNow())
  }

  /** Settings as consumers should see them: defaultConnection is the effective default. */
  effectiveSettings(): AppSettings {
    const s = this.deps.settings.get()
    const eff = this.effectiveDefault()
    return eff === s.defaultConnection ? s : { ...s, defaultConnection: eff }
  }

  /** Pick the default connection (an id) or go back to automatic (null). */
  async setDefault(input: ConnectionDefaultInput): Promise<ConnectionInfo[]> {
    const s = this.deps.settings.get()
    if (input === null) {
      this.deps.settings.set({ ...withoutReplaced(s), defaultConnectionChosen: false })
      this.rewriteDefault()
    } else {
      this.need(input)
      // Re-choosing the stored default needs only that it is still configured (its live state may be anything);
      // any other connection must be usable now.
      const refusal =
        input === s.defaultConnection
          ? connectionConfigured(input, s) ? null : defaultRefusal(input, s)
          : this.defaultRefusalFor(input)
      if (refusal) throw new Error(refusal)
      this.deps.settings.set({ ...withoutReplaced(s), defaultConnection: input, defaultConnectionChosen: true })
    }
    return this.list()
  }

  /** Call under the data-folder lock with the current saved proxy. An environment key is valid only on its startup route. */
  private proxyCredential(proxy: ProxyRoute & { id: string }): { key?: string; unreadable?: string } {
    const name = proxySecretKey(proxy.id)
    if (this.deps.secrets.fromOverlay(name)) {
      const startup = this.overlayRoutes.get(proxy.id)
      if (!startup || !sameProxyRoute(startup, proxy)) {
        return { unreadable: 'The proxy addresses changed since this session started. Restart the CLI to use an environment key.' }
      }
    }
    const key = this.deps.secrets.get(name)
    if (key) return { key }
    const status = this.deps.secrets.status(name)
    return typeof status === 'object' ? { unreadable: status.unreadable } : {}
  }

  /**
   * The stored key of a proxy connection, else a throw: a key that is stored but cannot be read here says why with the store's reason
   * (Wave 7, 5.4: saved by the OrgAI app and not yet shared, a locked or damaged vault), never "no API key" (which would
   * send the user to type it again); `missing` is the sentence for a key that is not stored at all.
   */
  private proxyKey(proxy: ProxyConnection, missing: string): string {
    const { key, unreadable } = this.proxyCredential(proxy)
    if (unreadable) throw new Error(`The ${proxy.name} API key cannot be read here: ${unreadable.replace(/[.\s]+$/, '')}.`)
    if (!key) throw new Error(missing)
    return key
  }

  /** Compare a network request's route and key against the current stores before applying its result. */
  private proxyRequest(id: ConnectionId): (() => boolean) | undefined {
    if (isBuiltinConnectionId(id)) return undefined
    const snapshot = () => {
      const conn = proxyOf(this.settingsNow(), id)
      return conn ? JSON.stringify([
        conn.anthropicBaseUrl, conn.openaiBaseUrl, conn.modelsUrl, conn.enabled, conn.name, conn.litellmFeatures,
        conn.hasApiKey, this.proxyCredential(conn).key
      ]) : undefined
    }
    const before = this.storeSync.locked(snapshot)
    return () => before !== undefined && before === snapshot()
  }

  private finishProxyRequest<T>(current: (() => boolean) | undefined, apply: () => T): T | undefined {
    if (!current) return apply()
    return this.storeSync.locked(() => current() ? apply() : undefined)
  }

  private safeMessage(e: unknown): string {
    return this.storeSync.locked(() => {
      let msg = e instanceof Error ? e.message : String(e)
      for (const p of this.settingsNow().proxies) {
        const { key } = this.proxyCredential(p)
        if (key) msg = msg.split(key).join('***')
      }
      return msg.slice(0, 200)
    })
  }

  /**
   * The effective default connection (defaults.ts effectiveDefaultConnection) over the stored setting and the live
   * statuses of the configured connections ('unknown' before their first probe). Every consumer of the default reads
   * this, never AppSettings.defaultConnection alone.
   */
  effectiveDefault(): ConnectionId {
    const s = this.deps.settings.get()
    const states: Partial<Record<ConnectionId, ConnectionStatus['state'] | 'unknown'>> = {}
    for (const id of connectionIds(s)) {
      if (!connectionConfigured(id, s)) continue
      states[id] = this.tentative.has(id) ? 'unknown' : (this.statuses[id]?.state ?? 'unknown')
    }
    return effectiveDefaultConnection({ stored: s.defaultConnection, chosen: s.defaultConnectionChosen === true, replaced: s.defaultConnectionReplaced, proxies: s.proxies, states })
  }

  private info(id: ConnectionId, effective: ConnectionId = this.effectiveDefault()): ConnectionInfo {
    const connection = this.need(id)
    const refreshed = this.refreshedAt[id]
    const error = this.modelsErrors[id]
    const users = isProxyConnection(connection)
      ? this.deps.projects
          .list()
          .filter((p) => projectConnection(p) === id || p.roles.some((r) => roleConnection(r, p) === id))
          .slice(0, 50)
          .map((p) => ({ id: p.id, name: p.name }))
      : undefined
    return {
      connection,
      status: this.statuses[id] ?? { state: 'disconnected' },
      modelCount: this.catalogFor(id).length,
      isDefault: id === effective,
      ...(users ? { usedBy: users } : {}),
      ...(refreshed ? { modelsRefreshedAt: refreshed } : {}),
      ...(error ? { modelsError: error } : {})
    }
  }

  async list(): Promise<ConnectionInfo[]> {
    const effective = this.effectiveDefault()
    return this.allIds().map((id) => this.info(id, effective))
  }

  /** Probe one connection without touching its catalog or enabled flag. Returns the status (not stored). */
  private async probe(id: ConnectionId): Promise<ConnectionStatus> {
    const s = this.deps.settings.get()
    try {
      if (id === 'anthropic') {
        const probe = this.deps.anthropicProbe ?? anthropicStatus
        return { ...(await probe(s.connections.anthropic.auth, process.env, { dataDir: this.deps.dataDir, signal: this.stopSignal.signal })), checkedAt: this.now() }
      }
      if (id === 'openai') return await this.probeOpenAI()
      const proxy = proxyOf(s, id)
      if (!proxy) return { state: 'disconnected', detail: 'This connection no longer exists.', checkedAt: this.now() }
      return await this.probeProxy(proxy.id)
    } catch (e) {
      return { state: 'error', detail: this.safeMessage(e), checkedAt: this.now() }
    }
  }

  private async probeOpenAI(): Promise<ConnectionStatus> {
    const auth = this.deps.settings.get().connections.openai.auth
    const checkedAt = this.now()
    // Every auth kind runs through the Codex CLI: no supported Codex is an error (never a definite disconnect, which
    // would move an automatic default connection), so the probe and runs agree (cli-standalone 6.2).
    const runtime = await (this.deps.codexRuntime ?? (() => checkCodexRuntime()))()
    if (!runtime.ok) return { state: 'error', detail: runtime.reason, checkedAt }
    const note = runtime.warning ? ` ${runtime.warning}` : ''
    if (auth.kind === 'apiKey') {
      return this.env(auth.envVar)
        ? { state: 'connected', detail: `Using ${auth.envVar}${note ? `.${note}` : ''}`, checkedAt }
        : { state: 'disconnected', detail: `${auth.envVar} is not set in OrgAI's environment`, checkedAt }
    }
    const state = await this.withCodex((rpc) => readAccount(rpc))
    const a = state.account
    if (a?.type === 'chatgpt') {
      const account = [a.email, a.planType].filter(Boolean).join(' · ') || 'ChatGPT'
      return { state: 'connected', detail: `Signed in with ChatGPT${note ? `.${note}` : ''}`, account, checkedAt }
    }
    if (a) return { state: 'connected', detail: `Signed in to Codex${note ? `.${note}` : ''}`, checkedAt }
    return { state: 'disconnected', detail: 'Not signed in. Sign in with ChatGPT.', checkedAt }
  }

  private async probeProxy(id: ConnectionId): Promise<ConnectionStatus> {
    const checkedAt = this.now()
    const route = this.storeSync.locked((): ConnectionStatus | { conn: ProxyConnection; key: string } => {
      const conn = proxyOf(this.settingsNow(), id)
      if (!conn?.anthropicBaseUrl) return { state: 'disconnected', detail: 'Set the proxy base URL.', checkedAt }
      // An unreadable key is an error, so it does not move the automatic default.
      const { key, unreadable } = this.proxyCredential(conn)
      if (unreadable) return { state: 'error', detail: unreadable, checkedAt }
      if (!key && conn.hasApiKey) return { state: 'error', detail: 'The stored key could not be read. Set the API key again.', checkedAt }
      if (!key) return { state: 'disconnected', detail: 'Set an API key.', checkedAt }
      return { conn, key }
    })
    if (!('conn' in route)) return route
    const { conn, key } = route
    // The list alone answers "reachable and the key works"; prices (LiteLLM /model/info) wait for discovery.
    let models: ProviderModel[]
    try {
      models = await fetchProxyModels(proxyModelsUrl(conn), key, this.deps.fetch ?? fetch, { kind: conn.kind, connection: conn.id, listOnly: true })
    } catch (e) {
      const detail = this.safeMessage((e instanceof Error ? e.message : String(e)).split(key).join('***'))
      const refused = /invalid key|\(40[13]\)|\b40[13] from/i.test(detail)
      const unreachable = !refused && /Could not reach|Timed out|redirected/i.test(detail)
      const checks: ConnectionChecks = { reached: !unreachable, keyAccepted: refused ? false : null, modelCount: null, reportsPrices: null, reportsSpend: null }
      return { state: 'error', detail, checkedAt, checks }
    }
    // Prices are only known after discovery: until a catalog exists they are undetermined (null).
    const known = this.discovered[conn.id]
    const mock = isMockProxyUrl(conn.anthropicBaseUrl) || isMockProxyUrl(proxyModelsUrl(conn))
    const reportsPrices = mock ? false : known?.length ? known.some((m) => m.price !== undefined) : null
    let reportsSpend: boolean | null = false
    if (mock) reportsSpend = false
    else if (conn.litellmFeatures ?? conn.kind === 'litellm') {
      try {
        reportsSpend = (await fetchLiteLLMKeyInfo(conn.anthropicBaseUrl, key, this.deps.fetch ?? fetch)) !== null
      } catch {
        reportsSpend = false
      }
    }
    return {
      state: 'connected',
      detail: `${models.length} model${models.length === 1 ? '' : 's'} available`,
      checkedAt,
      checks: { reached: true, keyAccepted: true, modelCount: models.length, reportsPrices, reportsSpend }
    }
  }

  private env(name: string): string | undefined {
    return process.env[name]?.trim() || undefined
  }

  async test(id: ConnectionId): Promise<ConnectionStatus> {
    this.need(id)
    const request = this.proxyRequest(id)
    const status = await this.probe(id)
    return this.finishProxyRequest(request, () => this.setStatus(id, status)) ??
      { state: 'disconnected', detail: 'Changed. Test and connect to apply.', checkedAt: this.now() }
  }

  // ---------- settings records ----------

  private saveConnection(c: ProviderConnection): void {
    const current = this.deps.settings.get()
    if (isProxyConnection(c)) {
      if (!proxyOf(current, c.id)) throw new Error('Unknown connection')
      // Applied to the list as stored at that moment (another orgai session may have added a proxy since `current`).
      this.deps.settings.setProxies((list) => list.map((p) => (p.id === c.id ? c : p)))
      return
    }
    if (!isBuiltinConnectionId(c.id)) throw new Error('Unknown connection')
    this.deps.settings.set({ ...current, connections: { ...current.connections, [c.id]: c } })
  }

  /** A proxy record from the renderer, validated over the stored one: id, kind and hasApiKey cannot change. */
  private editedProxy(old: ProxyConnection, c: unknown): ProxyConnection {
    const i = (c && typeof c === 'object' ? c : {}) as Partial<ProxyConnection>
    if (i.litellmFeatures !== undefined && typeof i.litellmFeatures !== 'boolean') throw new Error('LiteLLM reporting must be enabled or disabled')
    const others = this.settingsNow().proxies.filter((p) => p.id !== old.id).map((p) => p.name)
    const optional = (v: unknown, label: string): string | undefined => {
      if (v === undefined || v === null) return undefined
      if (typeof v === 'string' && !v.trim()) return undefined
      return normalizeProxyUrl(v, label)
    }
    const baseRaw = typeof i.anthropicBaseUrl === 'string' ? i.anthropicBaseUrl : old.anthropicBaseUrl
    const anthropicBaseUrl = baseRaw.trim() ? normalizeProxyUrl(baseRaw, 'Base URL') : ''
    const openaiBaseUrl = optional(i.openaiBaseUrl, 'OpenAI base URL')
    const modelsUrl = optional(i.modelsUrl, 'Models URL')
    const { openaiBaseUrl: _o, modelsUrl: _m, ...rest } = old
    return {
      ...rest,
      ...(i.litellmFeatures !== undefined ? { litellmFeatures: i.litellmFeatures } : {}),
      name: cleanProxyName(i.name ?? old.name, others),
      anthropicBaseUrl,
      ...(openaiBaseUrl ? { openaiBaseUrl } : {}),
      ...(modelsUrl ? { modelsUrl } : {}),
      enabled: typeof i.enabled === 'boolean' ? i.enabled : old.enabled,
      tierModels: i.tierModels && typeof i.tierModels === 'object' ? { ...i.tierModels } : { ...old.tierModels }
    }
  }

  async update(c: ConnectionUpdateInput, options: { requireExpectedRoute?: boolean } = {}): Promise<ConnectionInfo> {
    return this.storeSync.locked(() => this.updateConnection(c, options.requireExpectedRoute === true))
  }

  private updateConnection(c: ConnectionUpdateInput, requireExpectedRoute: boolean): ConnectionInfo {
    if (!c || typeof c !== 'object') throw new Error('Unknown connection')
    const old = this.need(c.id)
    const { expectedRoute, budgetFallbackChange, reportServerFallbackChange, ...record } = c
    let incoming: ProviderConnection
    if (isProxyConnection(old)) {
      incoming = this.editedProxy(old, record)
      const routeChanged = !sameProxyRoute(old, incoming)
      const fallbackChanges = { budgetFallback: budgetFallbackChange, reportServerFallback: reportServerFallbackChange }
      const needsExpectedRoute = Object.values(fallbackChanges).some((value) => value !== undefined) || (requireExpectedRoute && routeChanged)
      if (expectedRoute ? !sameProxyRoute(old, expectedRoute) : needsExpectedRoute) {
        throw new Error('The proxy addresses could not be confirmed. Reload the connection and confirm the addresses before saving changes.')
      }
      for (const key of ['budgetFallback', 'reportServerFallback'] as const) {
        const value = fallbackChanges[key]
        if (value !== undefined && typeof value !== 'boolean') throw new Error('Gateway fallback must be enabled or disabled.')
        if (routeChanged) delete incoming[key]
        else if (value !== undefined) incoming[key] = value
      }
    } else {
      if (isProxyConnection(c)) throw new Error('Unknown connection')
      incoming = record
    }
    const before = this.effectiveDefault()
    const wasConfigured = connectionConfigured(c.id, this.settingsNow())
    // autoTiers is main-owned (the renderer's copy is ignored): a tier the caller changed is the user's from now on.
    const wasAuto = this.autoTiersOf(c.id, old.tierModels, old.autoTiers, suggestTierModels(c.id, this.catalogFor(c.id)))
    for (const tier of MODEL_TIERS) if ((incoming.tierModels?.[tier] ?? '') !== (old.tierModels[tier] ?? '')) wasAuto.delete(tier)
    let revokedKey = false
    if (isProxyConnection(old) && isProxyConnection(incoming)) {
      const oldOrigins = proxyOrigins(old)
      if ([...proxyOrigins(incoming)].some((origin) => !oldOrigins.has(origin))) {
        const key = proxySecretKey(old.id)
        revokedKey = old.hasApiKey || this.deps.secrets.status(key) !== 'unset'
        // Revoke before publishing a destination that must never receive the previous key.
        this.deps.secrets.clear(key)
        if (this.deps.secrets.status(key) !== 'unset') {
          throw new Error('The saved key could not be removed. The proxy address was not changed.')
        }
        incoming = { ...incoming, hasApiKey: false }
      }
    }
    this.saveConnection({ ...incoming, autoTiers: MODEL_TIERS.filter((t) => wasAuto.has(t)) } as ProviderConnection)
    const fresh = this.need(c.id)
    if (isProxyConnection(old) && isProxyConnection(fresh)) {
      const moved = (['name', 'anthropicBaseUrl', 'openaiBaseUrl', 'modelsUrl'] as const).some((k) => (old[k] ?? '') !== (fresh[k] ?? ''))
      if (revokedKey) {
        this.setStatus(
          old.id,
          { state: 'disconnected', detail: 'The address moved to another host, so the saved key was removed. Enter the key again.', checkedAt: this.now() },
          { definite: false }
        )
      } else if (moved) {
        this.setStatus(old.id, { state: 'disconnected', detail: 'Changed. Test and connect to apply.', checkedAt: this.now() }, { definite: false })
      }
    }
    if (!sameTiers(old.tierModels, fresh.tierModels)) {
      this.broadcastRemaps(this.remapConnectionProjects(c.id, fresh.tierModels, old.tierModels, 'tierModels'))
    }
    // Turning a connection off (Anthropic's Disconnect) or on, or clearing / setting a proxy's base URL, changes what
    // is configured: a definite change.
    if (old.enabled !== fresh.enabled || wasConfigured !== connectionConfigured(c.id, this.settingsNow())) this.rewriteDefault()
    this.defaultMayHaveMoved(before)
    if (isProxyConnection(fresh)) this.deps.broadcast({ type: 'connections.changed' })
    return this.info(c.id)
  }

  /** Throws SecretStore.clearRefusal's sentence for the LiteLLM key (vault damaged; app-only key on a Node host). */
  private refuseClear(key: string): void {
    const refusal = this.deps.secrets.clearRefusal(key)
    if (refusal) throw new Error(refusal)
  }

  async setSecret(input: ConnectionSecretInput): Promise<ConnectionInfo> {
    return this.storeSync.locked(() => this.setProxySecret(input))
  }

  private setProxySecret(input: ConnectionSecretInput): ConnectionInfo {
    const id = input?.id
    const proxy = typeof id === 'string' ? proxyOf(this.settingsNow(), id) : undefined
    if (!proxy) {
      if (isBuiltinConnectionId(id)) throw new Error('Only proxy connections have a stored secret')
      throw new Error('Unknown connection')
    }
    const key = cleanProxyKey(input.apiKey)
    if (key) {
      const expected = input.expectedRoute
      if (!expected || !sameProxyRoute(proxy, expected)) {
        throw new Error('The proxy addresses could not be confirmed. Reload the connection and confirm the addresses before saving the API key.')
      }
    }
    // An explicit clear is checked before anything changes (Wave 7, 5.5 Deletes).
    if (!key) this.refuseClear(proxySecretKey(proxy.id))
    const before = this.effectiveDefault()
    this.deps.secrets.set(proxySecretKey(proxy.id), key)
    this.deps.settings.setProxyKeyStored(proxy.id, !!key)
    // A saved key waits for Test and connect (tentative); a removed key is a definite disconnect.
    this.setStatus(
      proxy.id,
      { state: 'disconnected', detail: key ? 'Key saved. Test and connect to apply.' : 'Set an API key.', checkedAt: this.now() },
      { definite: !key }
    )
    this.defaultMayHaveMoved(before)
    this.deps.broadcast({ type: 'connections.changed' })
    return this.info(proxy.id)
  }

  /**
   * Add a proxy connection. Enabled and not yet connected: the caller connects or tests next. Refused with a readable
   * message at PROXIES_MAX, on a duplicate or invalid name, or on an invalid URL / kind / key. The key (optional) is
   * stored like setSecret and never returned.
   */
  async createProxy(input: ProxyCreateInput): Promise<ConnectionInfo> {
    if (!input || typeof input !== 'object') throw new Error('Give the connection a name and a base URL.')
    const s = this.settingsNow()
    if (s.proxies.length >= PROXIES_MAX) throw new Error(`You can add at most ${PROXIES_MAX} proxy connections. Remove one first.`)
    const name = cleanProxyName(input.name, s.proxies.map((p) => p.name))
    const kind = input.kind === undefined ? 'openai-compatible' : PROXY_KINDS.find((k) => k === input.kind)
    if (!kind) throw new Error('Unknown proxy kind')
    if (input.litellmFeatures !== undefined && typeof input.litellmFeatures !== 'boolean') throw new Error('LiteLLM reporting must be enabled or disabled')
    const anthropicBaseUrl = normalizeProxyUrl(input.anthropicBaseUrl, 'Base URL')
    const openaiBaseUrl = input.openaiBaseUrl?.trim() ? normalizeProxyUrl(input.openaiBaseUrl, 'OpenAI base URL') : undefined
    const modelsUrl = input.modelsUrl?.trim() ? normalizeProxyUrl(input.modelsUrl, 'Models URL') : undefined
    const key = cleanProxyKey(input.apiKey)
    const id = newProxyId([...s.proxies.map((p) => p.id), ...this.removedProxyIds])
    const before = this.effectiveDefault()
    if (key) this.deps.secrets.set(proxySecretKey(id), key)
    try {
      this.deps.settings.setProxies((list) => {
        // Checked again on the stored list: another orgai session may have added proxies since `s` was read.
        if (list.length >= PROXIES_MAX) throw new Error(`You can add at most ${PROXIES_MAX} proxy connections. Remove one first.`)
        return [
          ...list,
          { id, name, kind, ...(input.litellmFeatures !== undefined ? { litellmFeatures: input.litellmFeatures } : {}), anthropicBaseUrl, ...(openaiBaseUrl ? { openaiBaseUrl } : {}), ...(modelsUrl ? { modelsUrl } : {}), enabled: true, hasApiKey: !!key, tierModels: {} }
        ]
      })
    } catch (e) {
      this.deps.secrets.delete(proxySecretKey(id))
      throw e
    }
    this.setStatus(id, { state: 'disconnected', detail: 'Not connected yet. Test and connect.', checkedAt: this.now() }, { definite: false })
    this.defaultMayHaveMoved(before)
    this.deps.broadcast({ type: 'connections.changed' })
    return this.info(id)
  }

  /**
   * Delete a proxy connection: its record, stored key, catalog entries and status. Refused while any project's
   * connection is this proxy. A chosen default pointing at it returns to automatic. Run records and usage rows that
   * name the id are kept.
   */
  async removeProxy(id: string): Promise<ProxyRemoveResult> {
    const proxy = typeof id === 'string' ? proxyOf(this.settingsNow(), id) : undefined
    if (!proxy) throw new Error('Unknown connection')
    const users = this.deps.projects.list().filter((p) => projectConnection(p) === proxy.id || p.roles.some((r) => roleConnection(r, p) === proxy.id))
    if (users.length) {
      const shown = users.slice(0, 5).map((p) => p.name)
      const more = users.length > 5 ? ` and ${users.length - 5} more` : ''
      throw new Error(`${proxy.name} is used by ${shown.join(', ')}${more}. Move those projects to another connection first.`)
    }
    const before = this.effectiveDefault()
    this.deps.settings.setProxies((list) => list.filter((p) => p.id !== proxy.id))
    this.deps.secrets.delete(proxySecretKey(proxy.id))
    delete this.modelsErrors[proxy.id]
    delete this.statuses[proxy.id]
    this.tentative.delete(proxy.id)
    this.removedProxyIds.add(proxy.id)
    this.modelsSync.change(() => {
      delete this.discovered[proxy.id]
      delete this.refreshedAt[proxy.id]
      this.persistModels()
    })
    this.rewriteDefault()
    this.defaultMayHaveMoved(before)
    this.deps.broadcast({ type: 'connections.changed' })
    return { connections: await this.list() }
  }

  // ---------- connect / logout ----------

  async connect(id: ConnectionId): Promise<ConnectionInfo> {
    const request = this.storeSync.locked(() => {
      const conn = this.need(id)
      if (!conn.enabled) this.saveConnection({ ...conn, enabled: true } as ProviderConnection)
      this.setStatus(id, { state: 'connecting', checkedAt: this.now() })
      return this.proxyRequest(id)
    })
    const probed = await this.probe(id)
    const status = this.finishProxyRequest(request, () => this.setStatus(id, probed))
    if (status?.state === 'connected') {
      try {
        const found = await this.discover(id)
        this.finishProxyRequest(request, () => {
          const results = Array.isArray(found) ? this.applyCatalog(id, found, ['connected', 'catalog']) : this.reapplyTiers(id)
          if (Array.isArray(found) && status.checks) {
            this.setStatus(id, { ...status, checks: { ...status.checks, modelCount: found.length, reportsPrices: found.some((m) => m.price !== undefined) } })
          }
          this.broadcastRemaps(results)
        })
      } catch (e) {
        this.finishProxyRequest(request, () =>
          this.setStatus(id, { state: 'error', detail: this.safeMessage(e), checkedAt: this.now() }))
      }
    }
    return this.info(id)
  }

  /** No discovery (Anthropic, API-key OpenAI): still fill missing tiers from the catalog and remap. */
  private reapplyTiers(id: ConnectionId): RemapResult[] {
    const catalog = this.catalogFor(id)
    const { previous, next } = this.retier(id, catalog, suggestTierModels(id, catalog))
    return this.remapConnectionProjects(id, next, previous, 'connected')
  }

  async logout(id: ConnectionId): Promise<ConnectionInfo> {
    this.need(id)
    const before = this.effectiveDefault()
    const checkedAt = this.now()
    if (id === 'openai') {
      if (this.deps.settings.get().connections.openai.auth.kind === 'chatgpt') {
        try {
          await this.withCodex((rpc) => logoutAccount(rpc))
        } catch (e) {
          this.setStatus('openai', { state: 'error', detail: `Could not sign out: ${this.safeMessage(e)}`, checkedAt })
          return this.info('openai')
        }
      }
      this.setStatus('openai', { state: 'disconnected', detail: 'Signed out', checkedAt })
    } else if (!isBuiltinConnectionId(id)) {
      this.storeSync.locked(() => {
        this.need(id)
        // Refuse an explicit clear before anything changes when it cannot be recorded.
        this.refuseClear(proxySecretKey(id))
        this.deps.secrets.clear(proxySecretKey(id))
        this.deps.settings.setProxyKeyStored(id, false)
        this.setStatus(id, { state: 'disconnected', detail: 'API key removed', checkedAt })
        this.deps.broadcast({ type: 'connections.changed' })
      })
    } else {
      this.setStatus('anthropic', { state: 'disconnected', detail: 'Marked disconnected', checkedAt })
    }
    this.defaultMayHaveMoved(before)
    return this.info(id)
  }

  // ---------- Codex app-server and ChatGPT login ----------

  private createCodex(): CodexAppServer {
    if (this.deps.codexFactory) return this.deps.codexFactory()
    const home = codexHomeDir(this.deps.dataDir)
    mkdirSync(home, { recursive: true })
    return new CodexAppServer({ cwd: this.deps.dataDir, env: { CODEX_HOME: home } })
  }

  private acquireCodex(): Promise<CodexLease> {
    if (this.disposed) return Promise.reject(new Error('Connections are shutting down'))
    if (!this.codex) {
      this.codex = (async () => {
        const server = this.createCodex()
        const lease: CodexLease = { server, leases: 0, offLogin: () => {} }
        await server.start()
        lease.offLogin = onLoginCompleted(server as CodexRpc, (r) => this.onLoginCompleted(lease, r))
        server.onExit(() => this.onCodexExit(lease))
        this.codexLease = lease
        return lease
      })()
      this.codex.catch(() => {
        this.codex = null
      })
    }
    return this.codex.then((lease) => {
      lease.leases++
      return lease
    })
  }

  private releaseCodex(lease: CodexLease): void {
    lease.leases = Math.max(0, lease.leases - 1)
    if (lease.leases > 0) return
    lease.offLogin()
    lease.server.close()
    this.forgetCodex(lease)
  }

  private forgetCodex(lease: CodexLease): void {
    if (this.codexLease !== lease) return
    this.codexLease = null
    this.codex = null
  }

  private async withCodex<T>(fn: (rpc: CodexRpc) => Promise<T>): Promise<T> {
    const lease = await this.acquireCodex()
    try {
      return await fn(lease.server as CodexRpc)
    } finally {
      this.releaseCodex(lease)
    }
  }

  private onCodexExit(lease: CodexLease): void {
    this.forgetCodex(lease)
    for (const [loginId, p] of [...this.pendingLogins]) {
      if (p.lease !== lease) continue
      this.pendingLogins.delete(loginId)
      this.emitLogin({ loginId, connection: 'openai', state: 'error', detail: 'The Codex process stopped before the sign-in finished.' })
    }
    lease.leases = 0
  }

  private emitLogin(login: ConnectionLoginUpdate): void {
    this.deps.broadcast({ type: 'connection.login', login })
  }

  async login(id: 'openai', method: ConnectionLoginMethod = 'browser'): Promise<ConnectionLoginStart> {
    if (id !== 'openai') throw new Error('Only the OpenAI connection has a sign-in')
    const lease = await this.acquireCodex() // the lease is held until the login ends
    let started
    try {
      started = await startLogin(lease.server as CodexRpc, method)
    } catch (e) {
      this.releaseCodex(lease)
      throw e
    }
    this.pendingLogins.set(started.loginId, { lease, method })
    this.emitLogin({ loginId: started.loginId, connection: 'openai', state: 'pending' })
    if (started.method === 'browser') {
      try {
        await this.deps.openExternal(started.authUrl)
      } catch {
        // The renderer also gets authUrl and can show it.
      }
      return { loginId: started.loginId, connection: 'openai', method: 'browser', authUrl: started.authUrl }
    }
    return {
      loginId: started.loginId,
      connection: 'openai',
      method: 'deviceCode',
      verificationUrl: started.verificationUrl,
      userCode: started.userCode,
      ...(started.expiresAt ? { expiresAt: started.expiresAt } : {})
    }
  }

  private onLoginCompleted(lease: CodexLease, r: { loginId: string | null; success: boolean; error: string | null }): void {
    const mine = [...this.pendingLogins].filter(([, p]) => p.lease === lease)
    const loginId = r.loginId && this.pendingLogins.has(r.loginId) ? r.loginId : mine.length === 1 ? mine[0][0] : null
    if (!loginId) return
    this.pendingLogins.delete(loginId)
    void (async () => {
      try {
        if (!r.success) {
          this.emitLogin({ loginId, connection: 'openai', state: 'error', detail: r.error ?? 'Sign-in failed' })
          return
        }
        // Refresh status and models while the lease is still held, then report success.
        const info = await this.connect('openai')
        this.emitLogin({ loginId, connection: 'openai', state: 'success', account: info.status.account })
      } catch (e) {
        this.emitLogin({ loginId, connection: 'openai', state: 'error', detail: this.safeMessage(e) })
      } finally {
        this.releaseCodex(lease)
      }
    })()
  }

  async cancelLogin(loginId: string): Promise<void> {
    const p = this.pendingLogins.get(loginId)
    if (!p) return
    this.pendingLogins.delete(loginId)
    try {
      await cancelLogin(p.lease.server as CodexRpc, loginId)
    } catch {
      // the login may already be over
    } finally {
      this.releaseCodex(p.lease)
    }
    this.emitLogin({ loginId, connection: 'openai', state: 'cancelled' })
  }

  // ---------- remaps ----------

  private broadcastRemaps(results: RemapResult[]): void {
    const changed = results.filter((r) => r.changes.length)
    if (changed.length) this.deps.broadcast({ type: 'projects.remapped', results: changed })
  }

  /** Apply a remap to a project and keep provider.id on the adapter its models need. */
  private remapOne(project: Project, id: ConnectionId, tierModels: Tiers, previous: Tiers | undefined, reason: RemapReason): { project: Project; result: RemapResult } {
    // Only roles running on `id` (roleConnection) are touched; on 'switched' only roles without their own connection.
    const include = (role: Project['roles'][number]): boolean =>
      reason === 'switched' ? role.reportsTo === null || !role.connection : roleConnection(role, project) === id
    const out = remapProject(project, { connection: id, tierModels, previousTierModels: previous, catalog: this.catalogFor(id), reason, include })
    let next = out.project
    if (reason === 'switched' || out.result.changes.length) {
      next = this.withAdapter(next)
    }
    return { project: next, result: out.result }
  }

  /** Remap every connection a project's roles run on, each through its own tier mapping; one merged result. */
  private remapEachConnection(project: Project, reason: RemapReason): { project: Project; result: RemapResult } {
    const own = projectConnection(project)
    let current = project
    const changes: RemapResult['changes'] = []
    const ids = new Set<ConnectionId>([own, ...project.roles.map((r) => roleConnection(r, project))])
    for (const id of ids) {
      const record = this.record(id)
      if (!record) continue
      const out = this.remapOne(current, id, record.tierModels, undefined, reason)
      current = out.project
      changes.push(...out.result.changes)
    }
    return { project: current, result: { projectId: project.id, connection: own, reason, changes } }
  }

  /**
   * Put a freshly built project on settings.defaultConnection (when usable): provider fields, tier models of that
   * connection and the adapter its models need. Nothing is saved or broadcast.
   */
  prepareNewProject(project: Project): Project {
    const settings = this.effectiveSettings()
    const id = creationConnection(settings)
    if (id === 'anthropic') return project
    const mapped = this.record(id)?.tierModels ?? {}
    const tierModels: Tiers = {}
    for (const tier of MODEL_TIERS) {
      const source = nearestTiers(tier).find((candidate) => {
        const model = mapped[candidate]?.trim()
        return model && model !== 'inherit' &&
          (!project.askBeforeStrongerModel || MODEL_TIERS.indexOf(candidate) >= MODEL_TIERS.indexOf(tier))
      })
      if (source) tierModels[tier] = mapped[source]?.trim()
    }
    // The local fallback supplies a model without changing the role's desired tier or the connection's mappings.
    const unmapped = project.roles.some((r) =>
      (r.reportsTo === null || !r.connection) && r.tier && r.model !== 'inherit' && !tierModels[r.tier])
    if (unmapped || (!Object.keys(tierModels).length && !this.catalogFor(id).length)) {
      console.warn(`New project stays on Anthropic: the ${id} connection has no model for every tier the roles use.`)
      return project
    }
    const provider = { ...project.provider, connection: id, label: connectionProviderLabel(id, settings.providerAuth, settings) }
    return this.remapOne({ ...project, provider }, id, tierModels, undefined, 'switched').project
  }

  /** The agent importer's view of a connection: its catalog and tier mapping (src/main/setup/import/model.ts). */
  importModelContext(id: ConnectionId): { connection: ConnectionId; connectionName: string; catalog: ProviderModel[]; tierModels: Tiers } {
    return { connection: id, connectionName: connectionName(id, this.deps.settings.get()), catalog: this.catalogFor(id), tierModels: { ...(this.record(id)?.tierModels ?? {}) } }
  }

  /** Keep provider.id on the adapter the project's models need (mock projects are left alone). Pure. */
  withAdapter(project: Project): Project {
    if (project.provider.id === 'mock') return project
    const adapter = adapterForProject(project, this.catalog()).adapter
    return adapter === project.provider.id ? project : { ...project, provider: { ...project.provider, id: adapter } }
  }

  private remapConnectionProjects(id: ConnectionId, tierModels: Tiers, previous: Tiers | undefined, reason: RemapReason): RemapResult[] {
    const results: RemapResult[] = []
    for (const p of this.deps.projects.list()) {
      if (projectConnection(p) !== id && !p.roles.some((r) => roleConnection(r, p) === id)) continue
      const { project, result } = this.remapOne(p, id, tierModels, previous, reason)
      if (!result.changes.length) continue
      this.deps.projects.save(project)
      results.push(result)
    }
    return results
  }

  /** The remap projects:remapModels would apply, without saving anything. */
  private computeRemap(input: RemapModelsInput): { project: Project; result: RemapResult } {
    const stored = this.deps.projects.get(input.projectId)
    if (!stored) throw new Error('Project not found')
    const connection = input.connection
    if (connection !== undefined) this.need(connection)
    const id = connection ?? projectConnection(stored)
    let project = stored
    if (connection) {
      project = { ...stored, provider: { ...stored.provider, connection, label: providerLabelFor(connection, this.settingsNow()) } }
    }
    if (!connection) return this.remapEachConnection(project, 'manual')
    const tierModels = this.need(id).tierModels
    return this.remapOne(project, id, tierModels, undefined, 'switched')
  }

  remapModels(input: RemapModelsInput): RemapModelsOutput {
    const out = this.computeRemap(input)
    const saved = this.deps.projects.save(out.project)
    return { result: out.result, project: saved }
  }

  /** projects:previewRemap: the same RemapResult as remapModels, with nothing saved or broadcast. */
  previewRemap(input: RemapModelsInput): RemapResult {
    return this.computeRemap(input).result
  }

  // ---------- per-run model access ----------

  /** Stale tier mappings already logged by anthropicTierEnv (`VAR=id`), so each is said once per process. */
  private staleTierWarned = new Set<string>()

  runConnection(project: Project | undefined, choice: AdapterChoice): RunConnection {
    return this.storeSync.locked(() => {
      const id = choice.connection
      const built = { ...this.buildRunConnection(project, choice), name: connectionName(id, this.deps.settings.get()) }
      if (choice.adapter === 'mock') return built
      const catalog = this.catalogFor(id)
      const codexProxy = choice.adapter === 'codex' && !isBuiltinConnectionId(id)
      return {
        ...built,
        tierModels: this.runTierModels(choice, this.record(id)?.tierModels, catalog),
        models: catalog.filter((m) => !codexProxy || m.adapter === 'codex').map((m) => m.id)
      }
    })
  }

  private runTierModels(
    choice: Pick<AdapterChoice, 'adapter' | 'connection'>,
    saved: ProviderConnection['tierModels'] | undefined,
    catalog: readonly ProviderModel[]
  ): ProviderConnection['tierModels'] {
    const tiers = { ...saved }
    if (choice.adapter === 'codex' && !isBuiltinConnectionId(choice.connection)) {
      const adapters = new Map(catalog.map((model) => [model.id, model.adapter]))
      for (const tier of MODEL_TIERS) {
        const model = tiers[tier]?.trim()
        if (model && (adapters.get(model) ?? adapterForFamily(modelFamily(model))) !== 'codex') delete tiers[tier]
      }
    }
    return tiers
  }

  /**
   * Multi-provider org charts: the RunConnection of a bridged role's child session (AdapterChoice.bridged entry), with
   * the same secret rules as runConnection. The project's own auth (an API-key env var) applies only when the target
   * is the project's connection; otherwise the connection's own record decides (the anthropic login or its key var).
   * Throws a readable error naming the connection when it cannot be used (no key, no base URL, gone).
   */
  runConnectionFor(project: Project, target: { connection: ConnectionId; adapter: ProviderId }): RunConnection {
    const own = projectConnection(project) === target.connection
    const choice: AdapterChoice = { adapter: target.adapter, connection: target.connection, mismatched: [] }
    const built = this.runConnection(own ? project : undefined, choice)
    // Another connection's run gets no project (its auth must not apply), so the staffing variables are added here.
    if (!own && target.connection === 'anthropic' && target.adapter === 'claude' && staffingModeOf(project) === 'auto') {
      return { ...built, env: { ...(built.env ?? {}), ...this.anthropicTierEnv() } }
    }
    return built
  }

  /**
   * Run staffing on the Anthropic connection (orchestration-efficiency 4.3): the ANTHROPIC_DEFAULT_*_MODEL variables a
   * proxy sets, for each tier the connection maps to a concrete model id, so that an alias written at spawn (the only
   * model a spawn may carry) means the connection's model for that tier. A value that is itself an alias or tier name
   * is skipped (the alias already resolves natively). Only `sonnet` on a subscription login is live-checked (smoke
   * check 10); the other three variables and an API-key login are unverified.
   */
  private anthropicTierEnv(): Record<string, string> {
    const t = this.record('anthropic')?.tierModels ?? {}
    const env: Record<string, string> = {}
    const catalog = this.catalogFor('anthropic')
    const set = (name: string, value: string | undefined): void => {
      const v = value?.trim()
      // Also an alias with a context suffix ("sonnet[1m]"): mapping an alias to itself would not resolve.
      if (!v || settingTier(v.replace(/\[[^\]]*\]$/, '')) !== undefined) return
      // Never force an alias onto an older model of its family than the CLI serves for it (or than the catalog lists):
      // the variable moves every spawn, the 'default' model and an alias root onto that id, and an older Claude model
      // can have a fifth of the context window (claude-opus-4-5: 200k, compacting at 167k; claude-opus-5-5: 1M). The
      // alias then resolves natively. Fixed by changing the tier mapping in Settings > Connections.
      const newer = newerClaudeModel(v, catalog)
      if (newer) {
        const key = `${name}=${v}`
        if (!this.staleTierWarned.has(key)) {
          this.staleTierWarned.add(key)
          ;(this.deps.logInfo ?? ((m) => console.info(m)))(`Anthropic tier mapping names ${v}, older than ${newer}; ${name} is not set, so the alias runs on the CLI's own current model.`)
        }
        return
      }
      env[name] = v
    }
    set('ANTHROPIC_DEFAULT_FABLE_MODEL', t.top)
    set('ANTHROPIC_DEFAULT_OPUS_MODEL', t.deep)
    set('ANTHROPIC_DEFAULT_SONNET_MODEL', t.everyday)
    set('ANTHROPIC_DEFAULT_HAIKU_MODEL', t.fast)
    return env
  }

  private buildRunConnection(project: Project | undefined, choice: AdapterChoice): RunConnection {
    const id = choice.connection
    const base: RunConnection = { connection: id, adapter: choice.adapter }
    if (choice.adapter === 'mock') return base
    const settings = this.deps.settings.get()
    const codexHome = (): Record<string, string> => ({ CODEX_HOME: codexHomeDir(this.deps.dataDir) })
    if (id === 'anthropic') {
      // Lets one-shot completions get the key even when the env var is not literally ANTHROPIC_API_KEY.
      const auth = project?.provider.auth ?? settings.connections.anthropic.auth
      const key = auth.kind === 'apiKey' ? this.env(auth.envVar) : undefined
      // Run staffing: only for a project the harness staffs ('fixed' keeps today's environment exactly).
      const tiers = choice.adapter === 'claude' && project && staffingModeOf(project) === 'auto' ? this.anthropicTierEnv() : {}
      return { ...base, env: { ...tiers, ...(key ? { ANTHROPIC_API_KEY: key } : {}) } }
    }
    if (id === 'openai') {
      const auth = settings.connections.openai.auth
      if (auth.kind === 'chatgpt') return { ...base, codexAuth: 'chatgpt', env: codexHome() }
      const apiKey = this.env(auth.envVar)
      if (!apiKey) throw new Error(`${auth.envVar} is not set in OrgAI's environment.`)
      return { ...base, codexAuth: 'apiKey', apiKey, env: codexHome() }
    }
    const conn = proxyOf(settings, id)
    if (!conn) throw new Error('This connection no longer exists. Pick another one for the project in Settings > Connections.')
    if (!conn.anthropicBaseUrl) throw new Error(`${conn.name} has no base URL. Set it in Settings > Connections.`)
    const key = this.proxyKey(conn, `${conn.name} has no API key. Set it in Settings > Connections.`)
    const baseUrl = normalizeBaseUrl(conn.anthropicBaseUrl)
    // Prices from the catalog (LiteLLM /model/info only); runs on models without one get no estimate.
    const pricing = pricingFromCatalog(this.catalogFor(conn.id))
    const proxyOptions = { ...(pricing ? { pricing } : {}), ...(conn.budgetFallback ? { budgetFallback: true } : {}) }
    if (choice.adapter === 'codex') {
      return {
        ...base,
        codexAuth: 'apiKey',
        apiKey: key,
        openaiBaseUrl: proxyOpenAIBase(conn),
        ...(conn.reportServerFallback ? { reportServerFallback: true } : {}),
        env: codexHome(),
        ...proxyOptions
      }
    }
    const env: Record<string, string> = { ANTHROPIC_BASE_URL: baseUrl, ANTHROPIC_AUTH_TOKEN: key }
    const t = conn.tierModels
    if (t.top) env.ANTHROPIC_DEFAULT_FABLE_MODEL = t.top
    if (t.deep) env.ANTHROPIC_DEFAULT_OPUS_MODEL = t.deep
    if (t.everyday) env.ANTHROPIC_DEFAULT_SONNET_MODEL = t.everyday
    if (t.fast) env.ANTHROPIC_DEFAULT_HAIKU_MODEL = t.fast
    return { ...base, env, ...proxyOptions }
  }

  /**
   * The fast-tier model for one-shot helpers (run titles) on a run's connection: the connection's tierModels.fast,
   * else the catalog's suggestion for the nearest tier (modelForTier), if it runs on the run's adapter. undefined =
   * the adapter's default model. The mock adapter has none.
   */
  fastModel(choice: Pick<AdapterChoice, 'adapter' | 'connection'>): string | undefined {
    if (choice.adapter === 'mock') return undefined
    const conn = this.record(choice.connection)
    if (!conn) return undefined
    const catalog = this.catalogFor(choice.connection)
    const tierModels = this.runTierModels(choice, conn.tierModels, catalog)
    const fast = tierModels.fast?.trim()
    if (fast) return fast
    const choices = choice.adapter === 'codex' && !isBuiltinConnectionId(choice.connection)
      ? catalog.filter((model) => model.adapter === 'codex') : catalog
    const hit = modelForTier('fast', { connection: choice.connection, tierModels, catalog: choices })
    if (!hit) return undefined
    const family = catalog.find((m) => m.id === hit.model)?.family ?? modelFamily(hit.model)
    return adapterForFamily(family) === choice.adapter ? hit.model : undefined
  }

  // ---------- scheduled discovery ----------

  private configured(id: ConnectionId): boolean {
    return this.storeSync.locked(() => {
      const conn = this.record(id)
      if (!conn?.enabled) return false
      if (id === 'anthropic') return true
      if (id === 'openai') return !isProxyConnection(conn) && conn.id === 'openai' && conn.auth.kind === 'chatgpt'
      return isProxyConnection(conn) && !!conn.anthropicBaseUrl && !!this.proxyCredential(conn).key
    })
  }

  /**
   * Refresh each configured, enabled connection whose last successful discovery is older than staleAfterMs. One run
   * at a time. A failure keeps the last good catalog, leaves the status alone, records modelsError and logs once.
   */
  async discoverStale(staleAfterMs = 24 * 3600_000): Promise<void> {
    if (this.disposed || this.discoveryBusy) return
    this.discoveryBusy = true
    try {
      const results: RemapResult[] = []
      for (const id of this.allIds()) {
        if (this.disposed) break
        if (!this.configured(id)) continue
        const at = this.refreshedAt[id]
        // A timestamp in the future (clock skew, a tampered file) counts as never refreshed.
        const now = this.now()
        if (at && at <= now && now - at < staleAfterMs) continue
        const request = this.proxyRequest(id)
        try {
          const found = await this.discover(id)
          if (this.disposed) continue
          this.finishProxyRequest(request, () => {
            if (found === SIGNED_OUT) delete this.modelsErrors[id]
            else if (found?.length) results.push(...this.applyCatalog(id, found, ['catalog']))
            else this.modelsErrors[id] = 'No models returned'
          })
        } catch (e) {
          this.finishProxyRequest(request, () => {
            const message = this.safeMessage(e)
            if (this.modelsErrors[id] !== message) console.warn(`Model discovery for ${id} failed: ${message}`)
            this.modelsErrors[id] = message
          })
        }
      }
      this.broadcastRemaps(results)
    } finally {
      this.discoveryBusy = false
    }
  }

  /** Discover models after a boot delay and then on every check (unref'd timers; dispose() clears them). */
  startDiscovery(opts: DiscoveryOptions = {}): void {
    if (this.disposed) return
    const { bootDelayMs = 20_000, checkEveryMs = 60 * 60_000, staleAfterMs = 24 * 3600_000 } = opts
    const tick = (): void => void this.discoverStale(staleAfterMs)
    const boot = setTimeout(() => {
      tick()
      const every = setInterval(tick, checkEveryMs)
      every.unref?.()
      this.discoveryTimers.push(every)
    }, bootDelayMs)
    boot.unref?.()
    this.discoveryTimers.push(boot)
  }

  // ---------- usage, boot, shutdown ----------

  /**
   * Codex (ChatGPT) plan limits, or null when OpenAI is off, not on a ChatGPT login, not in use (neither the default
   * connection nor any project's, `connectionInUse`; checked before the app-server is spawned) or not signed in.
   */
  async probeCodexUsage(): Promise<UsageStatus | null> {
    const settings = this.effectiveSettings()
    const conn = settings.connections.openai
    if (!conn.enabled || conn.auth.kind !== 'chatgpt') return null
    if (!connectionInUse('openai', settings, this.deps.projects.list())) return null
    try {
      const raw = await this.withCodex(async (rpc) => ((await readAccount(rpc)).account ? readRateLimits(rpc) : null))
      return raw ? mapCodexRateLimits(raw, this.now()) : null
    } catch {
      return null
    }
  }

  /**
   * One UsageStatus per enabled, configured, in-use proxy with LiteLLM reporting enabled: its spend and budget (GET
   * /key/info) plus its spend by UTC calendar period (the daily activity routes, keyed by the key's hash; a failure
   * there only sets `spend.periodsNote`). `connection` is that proxy's id. A proxy that is off, has no base URL or key,
   * is not in use (neither the default connection nor any project's, `connectionInUse`), has reporting disabled, is the
   * ORGAI_MOCK=1 mock host, or whose /key/info gave no spend (no DB, refused, timeout, junk) yields nothing. Never
   * throws; no key is logged. `updatedAt` is the instant the periods were computed from.
   */
  async probeProxyUsages(): Promise<UsageStatus[]> {
    const settings = this.effectiveSettings()
    const pending: { usage: UsageStatus; current?: () => boolean }[] = []
    for (const { id } of settings.proxies) {
      try {
        const route = this.storeSync.locked(() => {
          const current = this.effectiveSettings()
          const conn = proxyOf(current, id)
          if (!conn || !(conn.litellmFeatures ?? conn.kind === 'litellm') || !conn.enabled || !conn.anthropicBaseUrl) return
          if (isMockProxyUrl(conn.anthropicBaseUrl) || isMockProxyUrl(proxyModelsUrl(conn))) return
          if (!connectionInUse(id, current, this.deps.projects.list())) return
          const { key } = this.proxyCredential(conn)
          if (key) return { conn, key, request: this.proxyRequest(id) }
        })
        if (!route) continue
        const { conn, key, request } = route
        const now = this.now()
        const spend = await fetchLiteLLMSpend(conn.anthropicBaseUrl, key, this.deps.fetch ?? fetch, now)
        if (spend) pending.push({
          current: request,
          usage: { connection: conn.id, authMode: 'apiKey', subscriptionType: null, available: true, windows: {}, spend, updatedAt: now }
        })
      } catch {
        // a proxy that cannot report spend simply shows none
      }
    }
    try {
      return this.storeSync.locked(() => pending.filter(({ current }) => !current || current()).map(({ usage }) => usage))
    } catch {
      return []
    }
  }

  /** Kick off background status probes for enabled connections. Never blocks or throws. */
  init(): void {
    for (const id of this.allIds()) {
      if (!this.record(id)?.enabled) continue
      this.statuses[id] = { state: 'connecting' }
      const request = this.proxyRequest(id)
      void this.probe(id).then((status) => {
        if (!this.disposed) this.finishProxyRequest(request, () => this.setStatus(id, status))
      })
    }
  }

  /**
   * Boot migration of stored projects (provider.connection, Role.tier). ProjectStore already runs it when it
   * loads, so this is a no-op safety net that returns how many projects it changed.
   */
  migrateProjects(): number {
    return this.deps.projects.migrateAll()
  }

  /** Host drain: stop the `claude auth status` children and start no more (the drain then waits for their exit). */
  abortProbes(): void {
    this.stopSignal.abort()
  }

  dispose(): void {
    this.disposed = true
    this.stopSignal.abort()
    for (const t of this.discoveryTimers.splice(0)) {
      clearTimeout(t)
      clearInterval(t)
    }
    const codex = this.codex
    this.codex = null
    this.pendingLogins.clear()
    void codex?.then((l) => {
      l.offLogin()
      l.server.close()
    }).catch(() => {})
  }
}
