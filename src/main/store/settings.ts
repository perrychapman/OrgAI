import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { storeSyncFor, type StoreSync } from './shared/storeSync'
import type {
  AppearanceSettings,
  NormalizedAppearanceSettings,
  AppSettings,
  ConnectionId,
  ModelPriceOverride,
  ModelRef,
  ModelTier,
  OpenAIAuth,
  ProviderAuth,
  ProviderConnections,
  ProxyConnection,
  ProxyRoute
} from '@shared/types'
import { DATE_FORMAT_SETTINGS, CANVAS_EDGE_STYLES, CANVAS_LAYOUTS, CANVAS_NODE_STYLES, CANVAS_PATTERNS, CANVAS_PRESENTATIONS, CANVAS_SCENE_PALETTES, PROXIES_MAX, PROXY_KINDS, THEME_MODES, isModelTier, isPermissionMode, isProxyConnectionId } from '@shared/types'
import { cleanDisplayName } from '@shared/displayName'
import { DEFAULT_APPEARANCE, DEFAULT_APP_SETTINGS, MAX_AUTO_CONTINUES_LIMIT, MODEL_PRICE_ID_MAX_CHARS, MODEL_PRICE_OVERRIDES_MAX, defaultConnections, isConnectionId, isKnownConnection } from '@shared/defaults'
import { normalizeProxyUrl, readableProxyName } from '../connections/proxy'
import { normalizeModelId, sanitizeModelPrice } from '../runtime/pricing'
import { validModelId } from '../connections/codexAccount'

const oneOf = <T extends string>(options: readonly T[], v: unknown, fallback: T): T =>
  (options as readonly unknown[]).includes(v) ? (v as T) : fallback

/**
 * Appearance from disk or the renderer over DEFAULT_APPEARANCE. Settings saved before it existed get the
 * defaults; unknown enum values fall back field by field; an accent that is not '#rrggbb' (or '#rgb') falls back.
 */
export function normalizeAppearance(raw: unknown): NormalizedAppearanceSettings {
  const d = DEFAULT_APPEARANCE
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof AppearanceSettings, unknown>>
  const c = (r.canvas && typeof r.canvas === 'object' ? r.canvas : {}) as Partial<Record<keyof AppearanceSettings['canvas'], unknown>>
  const accent = (): string => {
    if (typeof r.accent !== 'string') return d.accent
    const hex = r.accent.trim().toLowerCase()
    if (/^#[0-9a-f]{6}$/.test(hex)) return hex
    if (/^#[0-9a-f]{3}$/.test(hex)) return `#${[...hex.slice(1)].map((x) => x + x).join('')}`
    return d.accent
  }
  return {
    theme: oneOf(THEME_MODES, r.theme, d.theme),
    accent: accent(),
    canvas: {
      presentation: oneOf(CANVAS_PRESENTATIONS, c.presentation, d.canvas.presentation),
      scenePalette: oneOf(CANVAS_SCENE_PALETTES, c.scenePalette, d.canvas.scenePalette),
      pattern: oneOf(CANVAS_PATTERNS, c.pattern, d.canvas.pattern),
      tint: typeof c.tint === 'boolean' ? c.tint : d.canvas.tint,
      edges: oneOf(CANVAS_EDGE_STYLES, c.edges, d.canvas.edges),
      layout: oneOf(CANVAS_LAYOUTS, c.layout, d.canvas.layout),
      nodeStyle: oneOf(CANVAS_NODE_STYLES, c.nodeStyle, d.canvas.nodeStyle),
      minimap: typeof c.minimap === 'boolean' ? c.minimap : d.canvas.minimap
    },
    reduceMotion: oneOf(['system', 'on'] as const, r.reduceMotion, d.reduceMotion),
    // UI overhaul fields: explicit values, so a reader never has to know the default.
    noMotion: typeof r.noMotion === 'boolean' ? r.noMotion : (d.noMotion ?? false),
    glass: typeof r.glass === 'boolean' ? r.glass : (d.glass ?? true),
    textSize: oneOf(['small', 'default', 'large'] as const, r.textSize, d.textSize ?? 'default'),
    density: oneOf(['comfortable', 'compact'] as const, r.density, d.density ?? 'comfortable'),
    sidebarActivityDots: typeof r.sidebarActivityDots === 'boolean' ? r.sidebarActivityDots : (d.sidebarActivityDots ?? true),
    openOutputsBesideChat: typeof r.openOutputsBesideChat === 'boolean' ? r.openOutputsBesideChat : (d.openOutputsBesideChat ?? true)
  }
}

/**
 * The per-event notification switches, always explicit. An explicit boolean wins; a missing approvals / questions /
 * turn-ended / usage-limit switch falls back to the legacy notifyNeedsMe, a missing run-failed one to notifyRunFinished.
 * notifyNeedsMe is written as the OR of its four successors (an older build sharing the folder), so this is idempotent.
 */
export function normalizeNotifySwitches(r: Record<string, unknown>): Required<
  Pick<AppSettings, 'notifyNeedsMe' | 'notifyApprovals' | 'notifyQuestions' | 'notifyTurnEnded' | 'notifyUsageLimit' | 'notifyRunFinished' | 'notifyRunFailed'>
> {
  const legacy = r.notifyNeedsMe !== false
  const pick = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)
  const notifyApprovals = pick(r.notifyApprovals, legacy)
  const notifyQuestions = pick(r.notifyQuestions, legacy)
  const notifyTurnEnded = pick(r.notifyTurnEnded, legacy)
  const notifyUsageLimit = pick(r.notifyUsageLimit, legacy)
  const notifyRunFinished = r.notifyRunFinished !== false
  return {
    notifyApprovals,
    notifyQuestions,
    notifyTurnEnded,
    notifyUsageLimit,
    notifyNeedsMe: notifyApprovals || notifyQuestions || notifyTurnEnded || notifyUsageLimit,
    notifyRunFinished,
    notifyRunFailed: pick(r.notifyRunFailed, notifyRunFinished)
  }
}

/** AppSettings.spendWarnPercent: an integer 50..99 stays; anything else (including a fraction or a string) is off (null). */
export function normalizeSpendWarnPercent(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 50 && v <= 99 ? v : null
}

/**
 * AppSettings.modelPrices from disk or the renderer: an array only; invalid entries are dropped; duplicates (same
 * normalized model and connection) keep the last; capped at MODEL_PRICE_OVERRIDES_MAX. Fresh plain objects only.
 */
export function normalizeModelPrices(raw: unknown): ModelPriceOverride[] {
  if (!Array.isArray(raw)) return []
  const byKey = new Map<string, ModelPriceOverride>()
  // Bound the work on a hostile settings file: a few times the cap is plenty to find MODEL_PRICE_OVERRIDES_MAX valid ones.
  for (const item of raw.slice(0, MODEL_PRICE_OVERRIDES_MAX * 4)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const o = item as Record<string, unknown>
    const model = typeof o.model === 'string' ? o.model.trim() : ''
    if (!model || model.length > MODEL_PRICE_ID_MAX_CHARS) continue
    const price = sanitizeModelPrice(o.price)
    if (!price) continue
    let connection: ConnectionId | undefined
    if (o.connection !== undefined && o.connection !== null) {
      if (!isConnectionId(o.connection)) continue
      connection = o.connection as ConnectionId
    }
    const key = `${connection ?? '*'}|${normalizeModelId(model)}`
    byKey.delete(key) // last wins, and moves to the end
    byKey.set(key, connection ? { model, connection, price } : { model, price })
  }
  return [...byKey.values()].slice(0, MODEL_PRICE_OVERRIDES_MAX)
}

type RawConnection =Partial<{
  enabled: unknown
  auth: unknown
  tierModels: unknown
  autoTiers: unknown
  baseUrl: unknown
  hasApiKey: unknown
  id: unknown
  name: unknown
  kind: unknown
  litellmFeatures: unknown
  budgetFallback: unknown
  reportServerFallback: unknown
  anthropicBaseUrl: unknown
  openaiBaseUrl: unknown
  modelsUrl: unknown
}>

/** ConnectionBase.autoTiers: known tiers, each once; anything else (or a non-array) is undefined (derived later). */
function autoTiers(v: unknown): { autoTiers?: ModelTier[] } {
  if (!Array.isArray(v)) return {}
  return { autoTiers: [...new Set(v.filter((t): t is ModelTier => isModelTier(t)))] }
}

function tierModels(v: unknown, fallback: Partial<Record<ModelTier, ModelRef>>): Partial<Record<ModelTier, ModelRef>> {
  if (!v || typeof v !== 'object') return { ...fallback }
  const out: Partial<Record<ModelTier, ModelRef>> = {}
  for (const [tier, model] of Object.entries(v as Record<string, unknown>)) {
    // Renderer or file data that becomes options.model / ANTHROPIC_DEFAULT_*_MODEL: invalid ids are dropped.
    const id = typeof model === 'string' ? model.trim() : ''
    if (isModelTier(tier) && id && validModelId(id)) out[tier] = id
  }
  return out
}

/**
 * Connection records from disk or the renderer, over the defaults. Settings saved before connections existed
 * get the defaults, with the Anthropic connection taking the legacy providerAuth.
 */
export function normalizeConnections(raw: unknown, legacyAuth: ProviderAuth): ProviderConnections {
  const d = defaultConnections(legacyAuth)
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<ConnectionId, RawConnection>>
  const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)
  const a = r.anthropic ?? {}
  const o = r.openai ?? {}
  const anthropicAuth = (): ProviderAuth => {
    const x = a.auth as Partial<{ kind: string; envVar: string }> | undefined
    if (x?.kind === 'apiKey') return { kind: 'apiKey', envVar: typeof x.envVar === 'string' && x.envVar.trim() ? x.envVar.trim() : 'ANTHROPIC_API_KEY' }
    if (x?.kind === 'subscription') return { kind: 'subscription' }
    return { ...d.anthropic.auth }
  }
  const openaiAuth = (): OpenAIAuth => {
    const x = o.auth as Partial<{ kind: string; envVar: string }> | undefined
    if (x?.kind === 'apiKey') return { kind: 'apiKey', envVar: typeof x.envVar === 'string' && x.envVar.trim() ? x.envVar.trim() : 'OPENAI_API_KEY' }
    return { kind: 'chatgpt' }
  }
  return {
    anthropic: {
      id: 'anthropic',
      enabled: bool(a.enabled, d.anthropic.enabled),
      auth: anthropicAuth(),
      tierModels: tierModels(a.tierModels, d.anthropic.tierModels),
      ...autoTiers(a.autoTiers)
    },
    openai: { id: 'openai', enabled: bool(o.enabled, d.openai.enabled), auth: openaiAuth(), tierModels: tierModels(o.tierModels, d.openai.tierModels), ...autoTiers(o.autoTiers) }
  }
}

/** A stored LiteLLM record (settings saved before proxies) that holds anything worth migrating. */
function legacyLiteLLM(raw: unknown): RawConnection | undefined {
  const connections = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined
  const l = connections && Object.hasOwn(connections, 'litellm') ? connections.litellm : undefined
  if (!l || typeof l !== 'object' || Array.isArray(l)) return undefined
  const r = l as RawConnection
  const configured =
    r.enabled === true || r.hasApiKey === true || (typeof r.baseUrl === 'string' && r.baseUrl.trim() !== '') || (!!r.tierModels && typeof r.tierModels === 'object' && Object.keys(r.tierModels).length > 0)
  return configured ? r : undefined
}

/** A stored URL field: valid after proxy rules, else ''. Never throws. */
function storedUrl(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) return ''
  try {
    return normalizeProxyUrl(v, 'URL')
  } catch {
    return ''
  }
}

/**
 * AppSettings.proxies from disk or the renderer. An array is rebuilt entry by entry (at most PROXIES_MAX): the id must
 * have the proxy shape and be unique, the name is cleaned and made unique (a clash gets " 2", an unusable name drops
 * the entry, except the migrated 'litellm', which falls back to "LiteLLM"), kind defaults to 'openai-compatible'
 * ('litellm' for the id 'litellm'), URLs pass normalizeProxyUrl or become '' (unset for the optional ones), tierModels
 * and autoTiers read like the built-ins, junk is dropped. With no array, a stored `connections.litellm` that holds
 * anything migrates to proxies[0] (id 'litellm', name 'LiteLLM', kind 'litellm', anthropicBaseUrl = its old baseUrl); a
 * blank default record migrates to nothing. The old key is not written back (normalizeSettings never emits it).
 */
export function normalizeProxies(rawProxies: unknown, rawConnections?: unknown): ProxyConnection[] {
  let source: unknown[]
  if (Array.isArray(rawProxies)) source = rawProxies.slice(0, PROXIES_MAX * 4)
  else {
    const legacy = legacyLiteLLM(rawConnections)
    source = legacy ? [{ ...legacy, id: 'litellm', name: 'LiteLLM', kind: 'litellm', anthropicBaseUrl: legacy.baseUrl }] : []
  }
  const out: ProxyConnection[] = []
  const ids = new Set<string>()
  const names: string[] = []
  for (const item of source) {
    if (out.length >= PROXIES_MAX) break
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const p = item as RawConnection
    if (!isProxyConnectionId(p.id) || ids.has(p.id)) continue
    const name = readableProxyName(p.name ?? (p.id === 'litellm' ? 'LiteLLM' : undefined), names)
    if (!name) continue
    const kind = PROXY_KINDS.find((k) => k === p.kind) ?? (p.id === 'litellm' ? 'litellm' : 'openai-compatible')
    const openaiBaseUrl = storedUrl(p.openaiBaseUrl)
    const modelsUrl = storedUrl(p.modelsUrl)
    ids.add(p.id)
    names.push(name)
    out.push({
      id: p.id,
      name,
      kind,
      ...(typeof p.litellmFeatures === 'boolean' ? { litellmFeatures: p.litellmFeatures } : {}),
      ...(p.budgetFallback === true ? { budgetFallback: true } : {}),
      ...(p.reportServerFallback === true ? { reportServerFallback: true } : {}),
      anthropicBaseUrl: storedUrl(p.anthropicBaseUrl),
      ...(openaiBaseUrl ? { openaiBaseUrl } : {}),
      ...(modelsUrl ? { modelsUrl } : {}),
      enabled: p.enabled === true,
      hasApiKey: p.hasApiKey === true,
      tierModels: tierModels(p.tierModels, {}),
      ...autoTiers(p.autoTiers)
    })
  }
  return out
}

const sameAuth = (x: ProviderAuth | undefined, y: ProviderAuth | undefined): boolean =>
  x?.kind === y?.kind && (x?.kind !== 'apiKey' || x.envVar === (y as { envVar?: string }).envVar)

/**
 * Keep the legacy providerAuth and connections.anthropic.auth in step on settings:set. If the caller changed
 * only providerAuth (older UI), it wins and is copied into the connection; otherwise the connection's auth
 * wins and normalizeSettings mirrors it back into providerAuth.
 */
export function reconcileAnthropicAuth(prev: AppSettings, next: Partial<AppSettings>): Partial<AppSettings> {
  const legacyChanged = next.providerAuth !== undefined && !sameAuth(next.providerAuth, prev.providerAuth)
  const connAuth = next.connections?.anthropic?.auth
  const connChanged = connAuth !== undefined && !sameAuth(connAuth, prev.connections.anthropic.auth)
  if (legacyChanged && !connChanged && next.providerAuth) {
    const connections = next.connections ?? prev.connections
    return { ...next, connections: { ...connections, anthropic: { ...connections.anthropic, auth: { ...next.providerAuth } } } }
  }
  return next
}

/**
 * Keep defaultPreferEverydayNearLimit and its deprecated mirror defaultPreferSonnetNearLimit in step on settings:set:
 * an older renderer changes only the legacy field, which then wins; otherwise the new field wins.
 */
export function reconcileNearLimit(prev: AppSettings, next: Partial<AppSettings>): Partial<AppSettings> {
  const legacy = next.defaultPreferSonnetNearLimit
  const fresh = next.defaultPreferEverydayNearLimit
  const legacyChanged = typeof legacy === 'boolean' && legacy !== prev.defaultPreferSonnetNearLimit
  const freshChanged = typeof fresh === 'boolean' && fresh !== prev.defaultPreferEverydayNearLimit
  if (legacyChanged && !freshChanged) return { ...next, defaultPreferEverydayNearLimit: legacy }
  return next
}

/**
 * Model settings saved while the defaults were Claude aliases: a value equal to that old default becomes its tier
 * (defaultRootModel / setupModel / mcpAssistModel / skillAssistModel 'opus' -> 'deep', defaultReportModel 'sonnet' -> 'everyday').
 * Any other value, aliases included, is kept (a legacy alias still stands for its tier at resolution).
 */
const LEGACY_MODEL_DEFAULTS = { root: ['opus', 'deep'], report: ['sonnet', 'everyday'], builtin: ['opus', 'deep'] } as const
function migrateModelDefault(value: string, kind: keyof typeof LEGACY_MODEL_DEFAULTS): string {
  const [old, tier] = LEGACY_MODEL_DEFAULTS[kind]
  return value === old ? tier : value
}

/** Merge whatever is on disk (or sent by the renderer) over the defaults, dropping anything malformed. */
export function normalizeSettings(raw: Partial<AppSettings> | null | undefined): AppSettings {
  const d = DEFAULT_APP_SETTINGS
  const r = raw ?? {}
  const str = (v: unknown, fallback: string): string => (typeof v === 'string' && v.trim() ? v.trim() : fallback)
  const auth = (v: unknown): ProviderAuth => {
    const a = v as Partial<{ kind: string; envVar: string }> | undefined
    if (a?.kind === 'apiKey') return { kind: 'apiKey', envVar: str(a.envVar, 'ANTHROPIC_API_KEY') }
    if (a?.kind === 'subscription') return { kind: 'subscription' }
    return { ...d.providerAuth }
  }
  // A model id: one line of printable characters without spaces, at most 200 long; anything else is the default.
  const modelRef = (v: unknown, fallback: string): string => {
    const t = typeof v === 'string' ? v.trim() : ''
    return t && t !== 'inherit' && t.length <= 200 && /^[!-~]+$/.test(t) ? t : fallback
  }
  const budget = r.defaultMaxBudgetUsd
  const keep = Number(r.defaultKeepRuns)
  const threshold = Number(r.opusGuardThreshold)
  const maxContinues = Number(r.defaultMaxAutoContinues)
  const connections = normalizeConnections(r.connections, auth(r.providerAuth))
  const nearLimit =
    typeof r.defaultPreferEverydayNearLimit === 'boolean'
      ? r.defaultPreferEverydayNearLimit
      : typeof r.defaultPreferSonnetNearLimit === 'boolean'
        ? r.defaultPreferSonnetNearLimit
        : d.defaultPreferEverydayNearLimit
  const proxies = normalizeProxies(r.proxies, r.connections)
  const view = { proxies }
  // A default naming a proxy that no longer exists falls back to anthropic and automatic (nothing to be chosen).
  const knownDefault = isKnownConnection(view, r.defaultConnection)
  const defaultConnection: ConnectionId = knownDefault ? (r.defaultConnection as ConnectionId) : d.defaultConnection
  // Explicit booleans are kept. A file saved before the field existed: a default other than anthropic was the user's
  // pick (the old code never changed it on its own), anthropic is automatic. Automatic writes always store false.
  const defaultConnectionChosen =
    typeof r.defaultConnectionChosen === 'boolean' && (knownDefault || r.defaultConnection === undefined)
      ? r.defaultConnectionChosen
      : defaultConnection !== 'anthropic'
  const replaced =
    !defaultConnectionChosen && isKnownConnection(view, r.defaultConnectionReplaced) && r.defaultConnectionReplaced !== defaultConnection
      ? r.defaultConnectionReplaced
      : undefined
  const displayName = cleanDisplayName(r.displayName)
  return {
    defaultPermissionMode: isPermissionMode(r.defaultPermissionMode) ? r.defaultPermissionMode : d.defaultPermissionMode,
    defaultMaxBudgetUsd: typeof budget === 'number' && Number.isFinite(budget) && budget > 0 ? budget : d.defaultMaxBudgetUsd,
    defaultKeepRuns: Number.isFinite(keep) && keep >= 1 ? Math.floor(keep) : d.defaultKeepRuns,
    defaultIsolateWriters: typeof r.defaultIsolateWriters === 'boolean' ? r.defaultIsolateWriters : d.defaultIsolateWriters,
    defaultRootModel: migrateModelDefault(modelRef(r.defaultRootModel, d.defaultRootModel), 'root'),
    defaultReportModel: migrateModelDefault(modelRef(r.defaultReportModel, d.defaultReportModel), 'report'),
    setupModel: migrateModelDefault(modelRef(r.setupModel, d.setupModel), 'builtin'),
    mcpAssistModel: migrateModelDefault(modelRef(r.mcpAssistModel, d.mcpAssistModel), 'builtin'),
    skillAssistModel: migrateModelDefault(modelRef(r.skillAssistModel, d.skillAssistModel ?? 'deep'), 'builtin'),
    quickRunModel: modelRef(r.quickRunModel, d.quickRunModel ?? 'everyday'),
    ...(isKnownConnection(view, r.projectRunProvider) ? { projectRunProvider: r.projectRunProvider } : {}),
    // The connection is authoritative; the legacy field mirrors it (see reconcileAnthropicAuth).
    providerAuth: { ...connections.anthropic.auth },
    connections,
    proxies,
    defaultConnection,
    defaultConnectionChosen,
    ...(replaced !== undefined ? { defaultConnectionReplaced: replaced } : {}),
    notifications: typeof r.notifications === 'boolean' ? r.notifications : d.notifications,
    // Desktop updater's automatic checks: an explicit boolean, missing or malformed = on.
    autoUpdateCheck: typeof r.autoUpdateCheck === 'boolean' ? r.autoUpdateCheck : d.autoUpdateCheck !== false,
    // Schedules' global pause: exactly true, or absent (off).
    ...(r.schedulesPaused === true ? { schedulesPaused: true } : {}),
    // Dashboard greeting name: kept only when cleanDisplayName accepts it; absent or invalid clears it.
    ...(displayName !== undefined ? { displayName } : {}),
    appearance: normalizeAppearance(r.appearance),
    modelPrices: normalizeModelPrices(r.modelPrices),
    opusGuardThreshold:
      r.opusGuardThreshold != null && Number.isFinite(threshold) && threshold >= 1 && threshold <= 100 ? threshold : d.opusGuardThreshold,
    defaultPreferEverydayNearLimit: nearLimit,
    defaultPreferSonnetNearLimit: nearLimit,
    communityPrices: typeof r.communityPrices === 'boolean' ? r.communityPrices : d.communityPrices,
    defaultAutoContinue: typeof r.defaultAutoContinue === 'boolean' ? r.defaultAutoContinue : d.defaultAutoContinue,
    defaultMaxAutoContinues:
      r.defaultMaxAutoContinues != null && Number.isFinite(maxContinues) && maxContinues >= 0
        ? Math.min(MAX_AUTO_CONTINUES_LIMIT, Math.floor(maxContinues))
        : d.defaultMaxAutoContinues,
    // UI overhaul (General / Limits): explicit values with the contract's defaults; invalid values fall back to them.
    playSound: r.playSound === true,
    spendWarnPercent: normalizeSpendWarnPercent(r.spendWarnPercent),
    openAtLogin: r.openAtLogin === true,
    closeBehavior: r.closeBehavior === 'keepRunning' ? 'keepRunning' : 'quit',
    keepAwakeDuringRuns: r.keepAwakeDuringRuns === true,
    ...normalizeNotifySwitches(r),
    notifyScheduleFindings: r.notifyScheduleFindings !== false,
    dateFormat: oneOf(DATE_FORMAT_SETTINGS, r.dateFormat, 'd MMM yyyy')
  }
}

/** The optional AppSettings fields of the UI overhaul (General / Limits). */
const OVERHAUL_KEYS = [
  'playSound',
  'spendWarnPercent',
  'openAtLogin',
  'closeBehavior',
  'keepAwakeDuringRuns',
  'notifyNeedsMe',
  'notifyApprovals',
  'notifyQuestions',
  'notifyTurnEnded',
  'notifyUsageLimit',
  'notifyRunFinished',
  'notifyRunFailed',
  'notifyScheduleFindings',
  'dateFormat'
] as const satisfies readonly (keyof AppSettings)[]

/** Global app settings, stored as settings.json next to projects.json. */
export class SettingsStore {
  private file: string
  private settings: AppSettings = normalizeSettings(null)
  private listeners = new Set<(settings: AppSettings) => void>()
  /** How this store stays correct when several orgai sessions share the data folder (store/shared/storeSync.ts). */
  private sync: StoreSync
  /** True while listeners hear about a change another session saved (they read the store again; no second round). */
  private announcing = false

  /** `opts.sync` overrides the data folder's own sync (tests that put two sessions in one process). */
  constructor(readonly dataDir: string, opts: { sync?: StoreSync } = {}) {
    this.file = join(dataDir, 'settings.json')
    // Exists up front so "Open folder" works before anything has been saved.
    mkdirSync(dataDir, { recursive: true })
    this.sync = opts.sync ?? storeSyncFor(dataDir)
    this.sync.load(this.file, () => this.load(true))
  }

  /**
   * Read settings.json. A first read that fails uses the defaults, as before. A later re-read that fails (several orgai
   * sessions on one data folder) keeps what is in memory, so a save never writes defaults over a file damaged from outside.
   */
  private load(first: boolean): void {
    try {
      if (existsSync(this.file)) {
        const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as { settings?: Partial<AppSettings> }
        this.settings = normalizeSettings(parsed.settings)
      }
    } catch (e) {
      // Never log the error message: a JSON parse error can quote file text (which may hold displayName).
      const kind = e instanceof Error ? e.name : 'Error'
      if (!first) {
        console.error(`Failed to read settings.json again (${kind}), keeping the settings in memory. File: ${this.file}`)
        return
      }
      console.error(`Failed to read settings.json (${kind}), using defaults. File: ${this.file}`)
      this.settings = normalizeSettings(null)
    }
  }

  /**
   * Before a read: pick up what another session saved, and tell the listeners (settings:changed, the theme) when it
   * differs. Nothing to do with one process per data folder.
   */
  private fresh(): void {
    if (!this.sync.shared || this.announcing) return
    const before = this.settings
    if (!this.sync.refresh(this.file, () => this.load(false))) return
    if (isDeepStrictEqual(before, this.settings)) return
    this.announcing = true
    try {
      this.notify()
    } finally {
      this.announcing = false
    }
  }

  /** A change: under the write lock, on the newest content (shared), or directly (one process). */
  private change<T>(fn: () => T): T {
    return this.sync.write(this.file, () => this.load(false), fn)
  }

  private persist(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, settings: this.settings }, null, 2), 'utf8')
    renameSync(tmp, this.file)
  }

  get(): AppSettings {
    this.fresh()
    return this.readView()
  }

  /** Current destination fields for a credential check, including checks during construction of a read view. */
  proxyRoute(id: string): (ProxyRoute & { id: string }) | undefined {
    this.fresh()
    const proxy = this.settings.proxies.find((entry) => entry.id === id)
    if (!proxy) return undefined
    const { anthropicBaseUrl, openaiBaseUrl, modelsUrl } = proxy
    return { id, anthropicBaseUrl, openaiBaseUrl, modelsUrl }
  }

  private proxyReadView?: (proxy: ProxyConnection) => ProxyConnection

  /** Project saved proxy tiers onto a safe read view without rewriting settings on startup. */
  setProxyReadView(view: (proxy: ProxyConnection) => ProxyConnection): void {
    this.proxyReadView = view
  }

  private readView(): AppSettings {
    const settings = structuredClone(this.settings)
    if (this.proxyReadView) settings.proxies = settings.proxies.map(this.proxyReadView)
    return settings
  }

  /**
   * Save settings from the renderer. The proxy list (and with it every hasApiKey) is owned by the main process and
   * kept as stored: change it only with setProxies / setProxyKeyStored. An old renderer's `connections.litellm` is
   * ignored. appearance merges over the stored value, so a caller that leaves it out (or sends part of it) keeps the rest.
   */
  set(given: Partial<AppSettings>): AppSettings {
    const base = this.settings
    this.change(() => {
      // Another session saved meanwhile (the settings were re-read just now): the caller built `given` from the older
      // copy, so only the fields it really changed are taken, on top of what is stored now. Without this, saving one
      // setting here would put every other setting back to what this process last saw.
      const next = this.settings === base ? given : { ...this.settings, ...changedFields(base, given) }
      // A partial appearance (or none, from an older renderer) is merged over the stored one, not the defaults.
      const stored = this.settings.appearance
      const part = (next.appearance ?? {}) as Partial<AppearanceSettings>
      const appearance = { ...stored, ...part, canvas: { ...stored.canvas, ...(part.canvas ?? {}) } }
      // modelPrices left out (an older renderer) keeps the stored overrides; an array (even empty) replaces them.
      const modelPrices = next.modelPrices !== undefined ? next.modelPrices : this.settings.modelPrices
      const proxies = this.settings.proxies
      // The UI overhaul fields left out (an older renderer, a partial save) keep their stored value, like modelPrices.
      const overhaul: Partial<AppSettings> = {}
      for (const key of OVERHAUL_KEYS) if (next[key] === undefined) Object.assign(overhaul, { [key]: this.settings[key] })
      const normalized = normalizeSettings(reconcileNearLimit(this.settings, reconcileAnthropicAuth(this.settings, { ...next, ...overhaul, appearance, modelPrices, proxies })))
      this.settings = normalized
      this.persist()
    })
    return this.notify()
  }

  private notify(): AppSettings {
    const saved = this.readView()
    for (const listener of this.listeners) {
      try {
        listener(saved)
      } catch (e) {
        console.error(`Settings listener failed (${e instanceof Error ? e.name : 'Error'})`)
      }
    }
    return saved
  }

  /**
   * Replace the proxy list, or change it with an updater (main only: ConnectionService create / update / remove). The list is normalized (a name
   * clash is suffixed, junk dropped, PROXIES_MAX), a default naming a removed proxy returns to anthropic / automatic,
   * and the saved settings are sent to listeners like set().
   */
  setProxies(proxies: ProxyConnection[] | ((current: ProxyConnection[]) => ProxyConnection[])): AppSettings {
    this.change(() => {
      // An updater builds the new list from the one stored now. On a data folder several orgai sessions share that is
      // the list as another session may just have saved it, so adding or changing one proxy here never drops one it
      // added. A plain list replaces the stored one (a caller that holds the whole list on purpose).
      const next = typeof proxies === 'function' ? proxies(structuredClone(this.settings.proxies)) : proxies
      this.settings = normalizeSettings({ ...this.settings, proxies: next })
      this.persist()
    })
    return this.notify()
  }

  /** Called with the saved settings after every set(). Returns an unsubscribe function. */
  onChange(listener: (settings: AppSettings) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Record whether a proxy's key is stored in safeStorage (called by the connection service, never the renderer).
   * Does not notify listeners (the service announces the change). An unknown proxy id changes nothing.
   */
  setProxyKeyStored(id: string, stored: boolean): AppSettings {
    this.change(() => {
      const p = this.settings.proxies.find((x) => x.id === id)
      if (p && p.hasApiKey !== stored) {
        p.hasApiKey = stored
        this.persist()
      }
    })
    return this.get()
  }
}

/** The fields of `given` whose value differs from `base` (deep comparison): what a caller holding `base` changed. */
export function changedFields(base: AppSettings, given: Partial<AppSettings>): Partial<AppSettings> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(given)) {
    if (!isDeepStrictEqual(value, (base as unknown as Record<string, unknown>)[key])) out[key] = value
  }
  return out as Partial<AppSettings>
}
