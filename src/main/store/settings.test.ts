import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_APPEARANCE } from '@shared/defaults'
import { SettingsStore, normalizeAppearance, normalizeSettings, reconcileAnthropicAuth, reconcileNearLimit } from './settings'

describe('schedulesPaused (Schedules global pause)', () => {
  it('is exactly true or absent', () => {
    expect(normalizeSettings({ schedulesPaused: true } as never).schedulesPaused).toBe(true)
    for (const v of [false, 'true', 1, null, undefined]) expect('schedulesPaused' in normalizeSettings({ schedulesPaused: v } as never)).toBe(false)
  })
})

describe('displayName', () => {
  const name = (v: unknown): string | undefined => normalizeSettings({ displayName: v } as never).displayName
  it('round trips and collapses whitespace', () => {
    expect(name('Ada')).toBe('Ada')
    expect(name('  Ada \n  Lovelace ')).toBe('Ada Lovelace')
    const once = normalizeSettings({ displayName: 'Ada' } as never)
    expect(normalizeSettings(once).displayName).toBe('Ada')
  })
  it('refuses hidden characters', () => {
    for (const v of ['A‮da', 'A​da', 'A\u0000da']) expect('displayName' in normalizeSettings({ displayName: v } as never)).toBe(false)
  })
  it('accepts 40 characters and refuses 41', () => {
    expect(name('a'.repeat(40))).toBe('a'.repeat(40))
    expect('displayName' in normalizeSettings({ displayName: 'a'.repeat(41) } as never)).toBe(false)
  })
  it('refuses non-strings and clears when absent', () => {
    for (const v of [5, null, {}, ['a'], '', '   ']) expect('displayName' in normalizeSettings({ displayName: v } as never)).toBe(false)
    expect('displayName' in normalizeSettings({} as never)).toBe(false)
  })
})

describe('unreadable settings.json logging', () => {
  it('never logs file content or the parse error message', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orgai-settings-log-'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      writeFileSync(join(dir, 'settings.json'), '{"settings":{"displayName":"Zebediah Quux" oops}}', 'utf8')
      const store = new SettingsStore(dir)
      expect(store.get().displayName).toBeUndefined()
      expect(spy).toHaveBeenCalled()
      const text = spy.mock.calls.map((c) => c.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')).join('\n')
      expect(text).not.toContain('Zebediah')
      expect(text).not.toContain('Quux')
      expect(text).toContain('SyntaxError')
    } finally {
      spy.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('tier model validation', () => {
  it('drops renderer or file tier models that are not valid model ids', () => {
    const tierModels = { top: '--help', deep: ' opus ', everyday: 'has space', fast: 'bell\u0007' }
    const s = normalizeSettings({ connections: { anthropic: { tierModels } }, proxies: [{ id: 'litellm', name: 'P', tierModels: { deep: 'x'.repeat(201), fast: 'openai/gpt-ok' } }] } as never)
    expect(s.connections.anthropic.tierModels).toEqual({ deep: 'opus' })
    expect(s.proxies[0].tierModels).toEqual({ fast: 'openai/gpt-ok' })
  })

  it('SettingsStore.set drops them too', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orgai-set-'))
    try {
      const store = new SettingsStore(dir)
      const base = store.get()
      store.set({ ...base, connections: { ...base.connections, openai: { ...base.connections.openai, tierModels: { deep: '-c', fast: 'gpt-mini' } } } })
      expect(store.get().connections.openai.tierModels).toEqual({ fast: 'gpt-mini' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('modelPrices', () => {
  const price = { inputPerToken: 1e-6, outputPerToken: 2e-6 }

  it('normalizes defaultRootModel / defaultReportModel as model refs (review fix-up)', () => {
    const d = normalizeSettings({})
    for (const bad of ['a b', 'new\nline', 'inherit', 'x'.repeat(201), 'caf\u00e9', 42]) {
      const s = normalizeSettings({ defaultRootModel: bad, defaultReportModel: bad } as never)
      expect(s.defaultRootModel, String(bad)).toBe(d.defaultRootModel)
      expect(s.defaultReportModel, String(bad)).toBe(d.defaultReportModel)
    }
    expect(normalizeSettings({ defaultRootModel: ' openai/gpt-5 ', defaultReportModel: 'everyday' }).defaultRootModel).toBe('openai/gpt-5')
    expect(normalizeSettings({ defaultReportModel: 'everyday' }).defaultReportModel).toBe('everyday')
  })

  it('defaults to an empty list and ignores non-arrays', () => {
    expect(normalizeSettings({}).modelPrices).toEqual([])
    expect(normalizeSettings({ modelPrices: { model: 'x', price } } as never).modelPrices).toEqual([])
    expect(normalizeSettings({ modelPrices: 'x' } as never).modelPrices).toEqual([])
  })

  it('keeps valid entries as fresh plain objects and trims the model', () => {
    const input = [{ model: '  gpt-5 ', connection: 'litellm', price: { ...price, cacheReadPerToken: 1e-7, evil: 1 }, extra: true }]
    const out = normalizeSettings({ modelPrices: input as never }).modelPrices!
    expect(out).toEqual([{ model: 'gpt-5', connection: 'litellm', price: { inputPerToken: 1e-6, outputPerToken: 2e-6, cacheReadPerToken: 1e-7 } }])
    expect(out[0]).not.toBe(input[0])
    expect(out[0]!.price).not.toBe(input[0]!.price)
  })

  it('drops invalid entries', () => {
    const bad = [
      null, 'x', 4, [], { price },
      { model: '', price }, { model: '   ', price }, { model: 'x'.repeat(201), price }, { model: 5, price },
      { model: 'a', price: { inputPerToken: -1, outputPerToken: 1e-6 } },
      { model: 'b', price: { inputPerToken: 1e-6, outputPerToken: Number.NaN } },
      { model: 'c', price: { inputPerToken: 1e-6, outputPerToken: 0.010001 } },
      { model: 'd', price: { inputPerToken: 1e-6 } },
      { model: 'e', price: null },
      { model: 'f', connection: 'nope', price }
    ]
    expect(normalizeSettings({ modelPrices: bad as never }).modelPrices).toEqual([])
    expect(normalizeSettings({ modelPrices: [{ model: 'ok', price: { ...price, cacheCreationPerToken: -1 } }] as never }).modelPrices).toEqual([{ model: 'ok', price }])
  })

  it('dedupes by normalized model and connection, the last one winning', () => {
    const p = (n: number) => ({ inputPerToken: n * 1e-6, outputPerToken: n * 1e-6 })
    const out = normalizeSettings({
      modelPrices: [
        { model: 'Claude-Sonnet-4-5', price: p(1) },
        { model: 'anthropic/claude-sonnet-4-5-20250929', price: p(2) },
        { model: 'claude-sonnet-4-5', connection: 'litellm', price: p(3) }
      ] as never
    }).modelPrices!
    expect(out).toEqual([
      { model: 'anthropic/claude-sonnet-4-5-20250929', price: p(2) },
      { model: 'claude-sonnet-4-5', connection: 'litellm', price: p(3) }
    ])
  })

  it('caps the list', () => {
    const many = Array.from({ length: 250 }, (_, i) => ({ model: `m${i}`, price }))
    expect(normalizeSettings({ modelPrices: many as never }).modelPrices).toHaveLength(200)
  })

  it('does not copy prototype keys', () => {
    const polluted = JSON.parse('{"model":"x","price":{"inputPerToken":1e-6,"outputPerToken":2e-6,"__proto__":{"polluted":1}},"__proto__":{"polluted":1}}')
    const out = normalizeSettings({ modelPrices: [polluted] as never }).modelPrices!
    expect(out).toHaveLength(1)
    expect(Object.keys(out[0]!.price)).toEqual(['inputPerToken', 'outputPerToken'])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('persists through the store, keeps them when a save leaves them out, and clears with an empty list', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orgai-set-'))
    try {
      const store = new SettingsStore(dir)
      store.set({ modelPrices: [{ model: 'gpt-5', price }, { model: 'bad', price: { inputPerToken: -1, outputPerToken: 1e-6 } }] })
      expect(store.get().modelPrices).toEqual([{ model: 'gpt-5', price }])
      expect(new SettingsStore(dir).get().modelPrices).toEqual([{ model: 'gpt-5', price }])
      store.set({ notifications: false })
      expect(store.get().modelPrices).toEqual([{ model: 'gpt-5', price }])
      store.set({ modelPrices: [] })
      expect(store.get().modelPrices).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('normalizeSettings', () => {
  it('defaults to the unattended permission mode', () => {
    expect(normalizeSettings(null).defaultPermissionMode).toBe('auto')
  })

  it('keeps every known mode and drops unknown ones', () => {
    for (const mode of ['auto', 'acceptEdits', 'default', 'dontAsk', 'plan', 'bypassPermissions'] as const) {
      expect(normalizeSettings({ defaultPermissionMode: mode }).defaultPermissionMode).toBe(mode)
    }
    expect(normalizeSettings({ defaultPermissionMode: 'yolo' as never }).defaultPermissionMode).toBe('auto')
  })
})

describe('built-in role models', () => {
  it('defaults every model setting to a tier, never a vendor alias', () => {
    const s = normalizeSettings({})
    expect(s).toMatchObject({ defaultRootModel: 'deep', defaultReportModel: 'everyday', setupModel: 'deep', mcpAssistModel: 'deep' })
  })

  it('keeps a model id and falls back on bad values', () => {
    expect(normalizeSettings({ setupModel: ' us.openai.gpt-5 ', mcpAssistModel: 'sonnet' })).toMatchObject({ setupModel: 'us.openai.gpt-5', mcpAssistModel: 'sonnet' })
    for (const bad of [42, '', '   ', 'inherit', 'two words', 'a\nb', 'x'.repeat(201), null, { id: 'opus' }]) {
      expect(normalizeSettings({ setupModel: bad, mcpAssistModel: bad } as never)).toMatchObject({ setupModel: 'deep', mcpAssistModel: 'deep' })
    }
  })

  it('migrates a saved value equal to the old Claude default to its tier, and only that', () => {
    expect(normalizeSettings({ defaultRootModel: 'opus', defaultReportModel: 'sonnet', setupModel: 'opus', mcpAssistModel: 'opus' })).toMatchObject({
      defaultRootModel: 'deep',
      defaultReportModel: 'everyday',
      setupModel: 'deep',
      mcpAssistModel: 'deep'
    })
    expect(normalizeSettings({ defaultRootModel: 'fable', defaultReportModel: 'haiku', setupModel: 'sonnet', mcpAssistModel: 'claude-opus-4-5' })).toMatchObject({
      defaultRootModel: 'fable',
      defaultReportModel: 'haiku',
      setupModel: 'sonnet',
      mcpAssistModel: 'claude-opus-4-5'
    })
  })
})

describe('assistant models', () => {
  it('defaults the Skill assistant to deep and the Chat assistant to everyday', () => {
    expect(normalizeSettings({})).toMatchObject({ skillAssistModel: 'deep', quickRunModel: 'everyday' })
  })

  it('keeps model ids, migrates an old opus Skill assistant model and drops bad values', () => {
    expect(normalizeSettings({ skillAssistModel: ' sonnet ', quickRunModel: 'gpt-5-mini' })).toMatchObject({ skillAssistModel: 'sonnet', quickRunModel: 'gpt-5-mini' })
    expect(normalizeSettings({ skillAssistModel: 'opus', quickRunModel: 'fast' })).toMatchObject({ skillAssistModel: 'deep', quickRunModel: 'fast' })
    for (const bad of [42, '', 'inherit', 'two words', 'x'.repeat(201), null, { id: 'opus' }]) {
      expect(normalizeSettings({ skillAssistModel: bad, quickRunModel: bad } as never)).toMatchObject({ skillAssistModel: 'deep', quickRunModel: 'everyday' })
    }
  })
})

describe('near-limit everyday steering', () => {
  it('reads the legacy field when the new one is missing and mirrors both', () => {
    expect(normalizeSettings({ defaultPreferSonnetNearLimit: true })).toMatchObject({ defaultPreferEverydayNearLimit: true, defaultPreferSonnetNearLimit: true })
    expect(normalizeSettings({ defaultPreferEverydayNearLimit: false, defaultPreferSonnetNearLimit: true })).toMatchObject({
      defaultPreferEverydayNearLimit: false,
      defaultPreferSonnetNearLimit: false
    })
    expect(normalizeSettings({})).toMatchObject({ defaultPreferEverydayNearLimit: false, communityPrices: true })
  })

  it('lets an older renderer that changes only the legacy field win', () => {
    const prev = normalizeSettings({})
    expect(reconcileNearLimit(prev, { ...prev, defaultPreferSonnetNearLimit: true }).defaultPreferEverydayNearLimit).toBe(true)
    expect(reconcileNearLimit(prev, { ...prev, defaultPreferEverydayNearLimit: true }).defaultPreferEverydayNearLimit).toBe(true)
  })
})

describe('connection autoTiers', () => {
  it('retains only boolean LiteLLM reporting overrides without changing legacy identity', () => {
    for (const value of [true, false, 'true', null]) {
      const p = normalizeSettings({ proxies: [{ id: 'litellm', name: 'P', kind: 'litellm', litellmFeatures: value }] } as never).proxies[0]
      expect(p).toMatchObject({ id: 'litellm', kind: 'litellm' })
      expect(p.litellmFeatures).toBe(typeof value === 'boolean' ? value : undefined)
    }
  })
  it('keeps known tiers once and leaves a missing list undefined', () => {
    const s = normalizeSettings({ proxies: [{ id: 'litellm', name: 'P', autoTiers: ['fast', 'fast', 'bogus', 'deep'] }] } as never)
    expect(s.proxies[0].autoTiers).toEqual(['fast', 'deep'])
    expect(normalizeSettings({}).connections.anthropic.autoTiers).toBeUndefined()
  })
})

describe('connections', () => {
  it('migrates settings saved before connections existed from providerAuth', () => {
    const s = normalizeSettings({ providerAuth: { kind: 'apiKey', envVar: 'MY_KEY' } })
    expect(s.connections.anthropic.auth).toEqual({ kind: 'apiKey', envVar: 'MY_KEY' })
    expect(s.providerAuth).toEqual({ kind: 'apiKey', envVar: 'MY_KEY' })
    expect(s.connections.anthropic.tierModels).toEqual({ top: 'fable', deep: 'opus', everyday: 'sonnet', fast: 'haiku' })
    expect(s.connections.openai).toMatchObject({ enabled: false, auth: { kind: 'chatgpt' } })
    expect(s.proxies).toEqual([])
    expect(s.connections).not.toHaveProperty('litellm')
    expect(s.defaultConnection).toBe('anthropic')
  })

  it('mirrors the connection auth into providerAuth and drops malformed entries', () => {
    const base = normalizeSettings(null)
    const s = normalizeSettings({
      ...base,
      providerAuth: { kind: 'subscription' },
      connections: {
        ...base.connections,
        anthropic: { ...base.connections.anthropic, auth: { kind: 'apiKey', envVar: 'K' } },
      },
      proxies: [{ id: 'litellm', name: 'P', kind: 'litellm', anthropicBaseUrl: ' http://localhost:4000/ ', enabled: false, hasApiKey: false, tierModels: { deep: 'a', bogus: 'b', fast: 3 } as never }],
      defaultConnection: 'nope' as never
    })
    expect(s.providerAuth).toEqual({ kind: 'apiKey', envVar: 'K' })
    expect(s.proxies[0].anthropicBaseUrl).toBe('http://localhost:4000')
    expect(s.proxies[0].tierModels).toEqual({ deep: 'a' })
    expect(s.defaultConnection).toBe('anthropic')
  })

  it('lets an older UI change providerAuth alone, and the connection win otherwise', () => {
    const prev = normalizeSettings(null)
    const legacy = reconcileAnthropicAuth(prev, { ...prev, providerAuth: { kind: 'apiKey', envVar: 'NEW' } })
    expect(normalizeSettings(legacy).connections.anthropic.auth).toEqual({ kind: 'apiKey', envVar: 'NEW' })
    const viaConnection = reconcileAnthropicAuth(prev, {
      ...prev,
      connections: { ...prev.connections, anthropic: { ...prev.connections.anthropic, auth: { kind: 'apiKey', envVar: 'C' } } }
    })
    expect(normalizeSettings(viaConnection).providerAuth).toEqual({ kind: 'apiKey', envVar: 'C' })
  })
})

describe('appearance', () => {
  it('fills defaults for settings saved before appearance existed', () => {
    expect(normalizeSettings({ notifications: false }).appearance).toEqual(DEFAULT_APPEARANCE)
    expect(DEFAULT_APPEARANCE.theme).toBe('dark')
  })

  it('keeps valid values and falls back field by field', () => {
    expect(
      normalizeAppearance({ theme: 'light', accent: '#22C58B', canvas: { pattern: 'grid', tint: false, edges: 'orthogonal', minimap: true }, reduceMotion: 'on' })
    ).toEqual({
      theme: 'light',
      accent: '#22c58b',
      canvas: { presentation: 'graph', scenePalette: 'color', pattern: 'grid', tint: false, edges: 'orthogonal', layout: 'top-down', nodeStyle: 'card', minimap: true },
      reduceMotion: 'on',
      noMotion: false,
      glass: true,
      textSize: 'default',
      density: 'comfortable',
      sidebarActivityDots: true,
      openOutputsBesideChat: true
    })
    expect(normalizeAppearance({ theme: 'sepia', accent: 'purple', canvas: { pattern: 'stars', tint: 'yes', edges: 3, layout: 'spiral', nodeStyle: 'blob' }, reduceMotion: 'always' })).toEqual(DEFAULT_APPEARANCE)
    expect(normalizeAppearance({ theme: 'system', accent: '#AbC' })).toMatchObject({ theme: 'system', accent: '#aabbcc' })
    expect(normalizeAppearance('nonsense')).toEqual(DEFAULT_APPEARANCE)
  })

  it('loads a canvas saved before layout and nodeStyle existed with their defaults', () => {
    const a = normalizeAppearance({ canvas: { pattern: 'grid', tint: false, edges: 'straight', minimap: true } })
    expect(a.canvas).toEqual({ presentation: 'graph', scenePalette: 'color', pattern: 'grid', tint: false, edges: 'straight', layout: 'top-down', nodeStyle: 'card', minimap: true })
  })

  it('defaults missing and unknown scene preferences independently', () => {
    for (const value of [undefined, null, '', 'future-scene', 7, {}, []]) {
      expect(normalizeAppearance({ canvas: { presentation: value, scenePalette: value } }).canvas)
        .toMatchObject({ presentation: 'graph', scenePalette: 'color' })
    }
    expect(normalizeAppearance({ canvas: { presentation: 'pocket-office', scenePalette: 'invalid' } }).canvas)
      .toMatchObject({ presentation: 'pocket-office', scenePalette: 'color' })
    expect(normalizeAppearance({ canvas: { presentation: 'invalid', scenePalette: 'green' } }).canvas)
      .toMatchObject({ presentation: 'graph', scenePalette: 'green' })
    for (const scenePalette of ['color', 'neutral', 'green']) {
      expect(normalizeAppearance({ canvas: { presentation: 'pocket-office', scenePalette } }).canvas)
        .toMatchObject({ presentation: 'pocket-office', scenePalette })
    }
  })

  it('keeps the factory-floor presentation and the saved scene palette', () => {
    expect(normalizeAppearance({ canvas: { presentation: 'factory-floor', scenePalette: 'green' } }).canvas)
      .toMatchObject({ presentation: 'factory-floor', scenePalette: 'green' })
    expect(normalizeAppearance({ canvas: { presentation: 'factory-floor', scenePalette: 'invalid' } }).canvas)
      .toMatchObject({ presentation: 'factory-floor', scenePalette: 'color' })
    const saved = normalizeAppearance({ canvas: { presentation: 'factory-floor' } })
    expect(normalizeAppearance(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
  })

  it('round-trips scene selection without losing any graph preference or palette', () => {
    const graph = normalizeAppearance({ canvas: { pattern: 'circuit', tint: false, edges: 'straight', layout: 'left-right', nodeStyle: 'station', minimap: true, scenePalette: 'green' } })
    const scene = normalizeAppearance({ ...graph, canvas: { ...graph.canvas, presentation: 'pocket-office' } })
    expect(scene.canvas).toEqual({ ...graph.canvas, presentation: 'pocket-office' })
    const saved = normalizeAppearance(JSON.parse(JSON.stringify(scene)))
    expect(saved).toEqual(scene)
    expect(normalizeAppearance({ ...saved, canvas: { ...saved.canvas, presentation: 'graph' } })).toEqual(graph)
  })

  it('keeps the new themed values and drops junk for pattern, layout and nodeStyle', () => {
    expect(normalizeAppearance({ canvas: { pattern: 'starfield', layout: 'radial', nodeStyle: 'hex' } }).canvas).toMatchObject({ pattern: 'starfield', layout: 'radial', nodeStyle: 'hex' })
    expect(normalizeAppearance({ canvas: { pattern: 7, layout: {}, nodeStyle: null } }).canvas).toMatchObject({ pattern: 'dots', layout: 'top-down', nodeStyle: 'card' })
  })
})

describe('UI overhaul appearance fields', () => {
  it('defaults to the pre-overhaul look when missing', () => {
    expect(normalizeAppearance({})).toMatchObject({ noMotion: false, glass: true, textSize: 'default', density: 'comfortable', sidebarActivityDots: true })
    expect(DEFAULT_APPEARANCE).toMatchObject({ noMotion: false, glass: true, textSize: 'default', density: 'comfortable', sidebarActivityDots: true })
  })

  it('keeps valid values', () => {
    expect(normalizeAppearance({ noMotion: true, glass: false, textSize: 'large', density: 'compact', sidebarActivityDots: false })).toMatchObject({
      noMotion: true,
      glass: false,
      textSize: 'large',
      density: 'compact',
      sidebarActivityDots: false
    })
    expect(normalizeAppearance({ textSize: 'small' }).textSize).toBe('small')
  })

  it('falls back field by field on invalid values', () => {
    expect(normalizeAppearance({ noMotion: 'yes', glass: 0, textSize: 'huge', density: 'tight', sidebarActivityDots: null })).toMatchObject({
      noMotion: false,
      glass: true,
      textSize: 'default',
      density: 'comfortable',
      sidebarActivityDots: true
    })
  })
})

describe('openOutputsBesideChat', () => {
  it('is true when missing, keeps a boolean and drops anything else', () => {
    expect(normalizeAppearance({}).openOutputsBesideChat).toBe(true)
    expect(DEFAULT_APPEARANCE.openOutputsBesideChat).toBe(true)
    expect(normalizeAppearance({ openOutputsBesideChat: false }).openOutputsBesideChat).toBe(false)
    expect(normalizeAppearance({ openOutputsBesideChat: true }).openOutputsBesideChat).toBe(true)
    for (const junk of ['false', 0, 1, null, {}, []]) expect(normalizeAppearance({ openOutputsBesideChat: junk }).openOutputsBesideChat).toBe(true)
    const saved = normalizeAppearance({ openOutputsBesideChat: false })
    expect(normalizeAppearance(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
  })
})

describe('UI overhaul app settings', () => {
  const defaults = {
    playSound: false,
    spendWarnPercent: null,
    openAtLogin: false,
    closeBehavior: 'quit',
    keepAwakeDuringRuns: false,
    notifyNeedsMe: true,
    notifyApprovals: true,
    notifyQuestions: true,
    notifyTurnEnded: true,
    notifyUsageLimit: true,
    notifyRunFinished: true,
    notifyRunFailed: true,
    notifyScheduleFindings: true,
    dateFormat: 'd MMM yyyy'
  }

  it('migrates the old notification switches without losing a saved choice', () => {
    const four = { notifyApprovals: false, notifyQuestions: false, notifyTurnEnded: false, notifyUsageLimit: false }
    const fourOn = { notifyApprovals: true, notifyQuestions: true, notifyTurnEnded: true, notifyUsageLimit: true }
    // Old file, needs-me off: the four successors are off, run switches untouched.
    const a = normalizeSettings({ notifyNeedsMe: false })
    expect(a).toMatchObject({ ...four, notifyNeedsMe: false, notifyRunFinished: true, notifyRunFailed: true })
    // Old file, run-finished off: failures follow it, requests stay on.
    const b = normalizeSettings({ notifyRunFinished: false })
    expect(b).toMatchObject({ ...fourOn, notifyNeedsMe: true, notifyRunFinished: false, notifyRunFailed: false })
    // Explicit new values beat the legacy ones; notifyNeedsMe becomes the OR of the four.
    const c = normalizeSettings({ notifyNeedsMe: false, notifyApprovals: true, notifyRunFinished: false, notifyRunFailed: true })
    expect(c).toMatchObject({ ...four, notifyApprovals: true, notifyNeedsMe: true, notifyRunFinished: false, notifyRunFailed: true })
    const d = normalizeSettings({ notifyNeedsMe: true, notifyQuestions: false, notifyTurnEnded: false })
    expect(d).toMatchObject({ notifyApprovals: true, notifyQuestions: false, notifyTurnEnded: false, notifyUsageLimit: true, notifyNeedsMe: true })
    // Once explicit, notifyNeedsMe no longer influences them, and normalizing again changes nothing.
    for (const s of [a, b, c, d]) {
      expect(normalizeSettings(JSON.parse(JSON.stringify(s)))).toEqual(s)
      expect(normalizeSettings({ ...s, notifyNeedsMe: !s.notifyNeedsMe })).toMatchObject({
        notifyApprovals: s.notifyApprovals,
        notifyQuestions: s.notifyQuestions,
        notifyTurnEnded: s.notifyTurnEnded,
        notifyUsageLimit: s.notifyUsageLimit
      })
    }
  })

  it('writes explicit contract defaults for settings saved before the fields existed', () => {
    expect(normalizeSettings(null)).toMatchObject(defaults)
    expect(normalizeSettings({ notifications: false })).toMatchObject(defaults)
  })

  it('keeps valid values', () => {
    const s = normalizeSettings({
      playSound: true,
      spendWarnPercent: 80,
      openAtLogin: true,
      closeBehavior: 'keepRunning',
      keepAwakeDuringRuns: true,
      notifyNeedsMe: false,
      notifyRunFinished: false,
      notifyScheduleFindings: false,
      dateFormat: 'yyyy-MM-dd'
    })
    expect(s).toMatchObject({
      playSound: true,
      spendWarnPercent: 80,
      openAtLogin: true,
      closeBehavior: 'keepRunning',
      keepAwakeDuringRuns: true,
      notifyNeedsMe: false,
      notifyRunFinished: false,
      notifyScheduleFindings: false,
      dateFormat: 'yyyy-MM-dd'
    })
    expect(normalizeSettings(JSON.parse(JSON.stringify(s)))).toEqual(s)
  })

  it('accepts spendWarnPercent only as an integer from 50 to 99', () => {
    for (const v of [50, 80, 99]) expect(normalizeSettings({ spendWarnPercent: v }).spendWarnPercent).toBe(v)
    for (const v of [49, 100, 0, -80, 80.5, NaN, Infinity, '80', null, undefined, {}, true]) {
      expect(normalizeSettings({ spendWarnPercent: v as never }).spendWarnPercent).toBeNull()
    }
  })

  it('falls back to the defaults on invalid values', () => {
    const junk = {
      playSound: 'yes',
      openAtLogin: 1,
      closeBehavior: 'minimize',
      keepAwakeDuringRuns: 'true',
      notifyNeedsMe: 'no',
      notifyRunFinished: 0,
      notifyScheduleFindings: null,
      dateFormat: 'dd/MM/yyyy'
    }
    // A non-boolean notify switch is not an explicit off: it stays on.
    expect(normalizeSettings(junk as never)).toMatchObject(defaults)
  })

  it('keeps stored values when a partial save leaves the fields out, and null turns the warning off', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orgai-settings-'))
    try {
      const store = new SettingsStore(dir)
      store.set({ ...store.get(), playSound: true, spendWarnPercent: 80, closeBehavior: 'keepRunning', notifyRunFinished: false, dateFormat: 'MMM d, yyyy' })
      const {
        playSound: _a,
        spendWarnPercent: _b,
        openAtLogin: _c,
        closeBehavior: _d,
        keepAwakeDuringRuns: _e,
        notifyNeedsMe: _f,
        notifyRunFinished: _g,
        notifyScheduleFindings: _h,
        dateFormat: _i,
        ...older
      } = store.get()
      store.set(older)
      expect(store.get()).toMatchObject({ playSound: true, spendWarnPercent: 80, closeBehavior: 'keepRunning', notifyRunFinished: false, dateFormat: 'MMM d, yyyy' })
      store.set({ ...store.get(), spendWarnPercent: null })
      expect(store.get().spendWarnPercent).toBeNull()
      expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).settings).toMatchObject({ spendWarnPercent: null, playSound: true })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('SettingsStore', () => {
  const tmp =(): string => mkdtempSync(join(tmpdir(), 'orgai-settings-'))

  it('migrates an old settings.json and keeps the stored appearance when a caller leaves it out', () => {
    const dir = tmp()
    try {
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, settings: { notifications: false, defaultKeepRuns: 7 } }))
      const store = new SettingsStore(dir)
      expect(store.get()).toMatchObject({ notifications: false, defaultKeepRuns: 7, appearance: DEFAULT_APPEARANCE })
      store.set({ ...store.get(), appearance: { ...DEFAULT_APPEARANCE, theme: 'light' } })
      const { appearance: _drop, ...older } = store.get()
      store.set(older)
      expect(store.get().appearance.theme).toBe('light')
      expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).settings.appearance.theme).toBe('light')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('merges a partial appearance over the stored one', () => {
    const dir = tmp()
    try {
      const store = new SettingsStore(dir)
      store.set({ ...store.get(), appearance: { ...DEFAULT_APPEARANCE, accent: '#22c58b', canvas: { ...DEFAULT_APPEARANCE.canvas, minimap: true } } })
      store.set({ ...store.get(), appearance: { theme: 'light', canvas: { pattern: 'grid' } } as never })
      expect(store.get().appearance).toEqual({ ...DEFAULT_APPEARANCE, theme: 'light', accent: '#22c58b', canvas: { ...DEFAULT_APPEARANCE.canvas, pattern: 'grid', minimap: true } })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('keeps stored layout and nodeStyle when a partial canvas is set', () => {
    const dir = tmp()
    try {
      const store = new SettingsStore(dir)
      store.set({ ...store.get(), appearance: { ...DEFAULT_APPEARANCE, canvas: { ...DEFAULT_APPEARANCE.canvas, layout: 'radial', nodeStyle: 'hex' } } })
      store.set({ ...store.get(), appearance: { canvas: { pattern: 'paper' } } as never })
      expect(store.get().appearance.canvas).toMatchObject({ pattern: 'paper', layout: 'radial', nodeStyle: 'hex' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('tells listeners about every save until they unsubscribe', () => {
    const dir = tmp()
    try {
      const store = new SettingsStore(dir)
      const seen: boolean[] = []
      const off = store.onChange((s) => seen.push(s.notifications !== false))
      store.set({ ...store.get(), notifications: false })
      store.set({ ...store.get(), notifications: true })
      off()
      store.set({ ...store.get(), notifications: false })
      expect(seen).toEqual([false, true])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('defaultConnectionChosen', () => {
  it('keeps an explicit boolean', () => {
    expect(normalizeSettings({ defaultConnectionChosen: true }).defaultConnectionChosen).toBe(true)
    expect(normalizeSettings({ defaultConnection: 'openai', defaultConnectionChosen: false }).defaultConnectionChosen).toBe(false)
    expect(normalizeSettings({ defaultConnection: 'anthropic', defaultConnectionChosen: true }).defaultConnectionChosen).toBe(true)
  })

  it('migrates a pre-merge file: a non-anthropic default was the user pick, anthropic is automatic', () => {
    expect(normalizeSettings({ defaultConnection: 'openai' }).defaultConnectionChosen).toBe(true)
    expect(normalizeSettings({ defaultConnection: 'litellm', proxies: [{ id: 'litellm', name: 'P' }] } as never).defaultConnectionChosen).toBe(true)
    // A default naming a proxy that does not exist falls back to automatic anthropic.
    const gone = normalizeSettings({ defaultConnection: 'proxy-0a1b2c3d', defaultConnectionChosen: true } as never)
    expect(gone.defaultConnection).toBe('anthropic')
    expect(gone.defaultConnectionChosen).toBe(false)
    expect(normalizeSettings({ defaultConnection: 'anthropic' }).defaultConnectionChosen).toBe(false)
    expect(normalizeSettings(null).defaultConnectionChosen).toBe(false)
    for (const v of ['true', 1, null, {}]) expect(normalizeSettings({ defaultConnection: 'anthropic', defaultConnectionChosen: v } as never).defaultConnectionChosen).toBe(false)
  })
})

describe('defaultConnectionReplaced', () => {
  it('keeps a valid id while automatic and drops it otherwise', () => {
    expect(normalizeSettings({ defaultConnection: 'openai', defaultConnectionChosen: false, defaultConnectionReplaced: 'anthropic' }).defaultConnectionReplaced).toBe('anthropic')
    expect(normalizeSettings({ defaultConnection: 'openai', defaultConnectionChosen: true, defaultConnectionReplaced: 'anthropic' })).not.toHaveProperty('defaultConnectionReplaced')
    expect(normalizeSettings({ defaultConnection: 'openai', defaultConnectionChosen: false, defaultConnectionReplaced: 'openai' })).not.toHaveProperty('defaultConnectionReplaced')
    for (const v of ['bogus', 'toString', 1, null, {}]) {
      expect(normalizeSettings({ defaultConnection: 'openai', defaultConnectionChosen: false, defaultConnectionReplaced: v } as never)).not.toHaveProperty('defaultConnectionReplaced')
    }
  })
})

describe('removed Terminal access keys', () => {
  const KEYS = ['terminalServer', 'terminalServerChosen', 'terminalAccessLevel', 'terminalAccessLevelChosen']

  it('are dropped on read', () => {
    const n = normalizeSettings({ terminalServer: true, terminalServerChosen: true, terminalAccessLevel: 'full', terminalAccessLevelChosen: true } as never)
    for (const k of KEYS) expect(n).not.toHaveProperty(k)
  })

  it('an old settings.json still loads, and the next write leaves the keys out', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orgai-term-'))
    try {
      writeFileSync(
        join(dir, 'settings.json'),
        JSON.stringify({ version: 1, settings: { notifications: false, terminalServer: true, terminalServerChosen: true, terminalAccessLevel: 'full', terminalAccessLevelChosen: true } })
      )
      const store = new SettingsStore(dir)
      expect(store.get().notifications).toBe(false)
      for (const k of KEYS) expect(store.get()).not.toHaveProperty(k)
      store.set({ ...store.get(), notifications: true })
      const saved = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as { settings: Record<string, unknown> }
      expect(saved.settings.notifications).toBe(true)
      for (const k of KEYS) expect(saved.settings).not.toHaveProperty(k)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
