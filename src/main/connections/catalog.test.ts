import { describe, expect, it } from 'vitest'
import type { ProviderModel } from '@shared/types'
import { autoFillTierModels, classifyFamily, inferTier, makeDiscoveredModel, openaiDiscoveredTier, suggestTierModels, tierFromDescription, uniqueModelLabels } from './catalog'

it('suggests proxy tiers by recommendation and then catalog order across model families', () => {
  const entry = (id: string, family: ProviderModel['family'], recommended = false): ProviderModel => ({
    id, label: id, connection: 'litellm', tier: 'deep', family,
    adapter: family === 'claude' ? 'claude' : 'codex', source: 'discovered', recommended
  })
  const gpt = entry('gpt-5', 'openai')
  const claude = entry('claude-sonnet', 'claude')
  expect(suggestTierModels('litellm', [gpt, claude]).deep).toBe(gpt.id)
  expect(suggestTierModels('litellm', [claude, { ...gpt, recommended: true }]).deep).toBe(gpt.id)
})

describe('classifyFamily', () => {
  it('recognizes dotted AWS ids without changing the request id or inventing metadata', () => {
    const id = 'us.openai.gpt-6.1-terra'
    expect(classifyFamily(id)).toBe('openai')
    expect(inferTier(id, 'openai')).toBe('everyday')
    expect(makeDiscoveredModel('litellm', { id })).toMatchObject({ id, family: 'openai', adapter: 'codex' })
    expect(makeDiscoveredModel('litellm', { id })).not.toHaveProperty('contextWindow')
    expect(makeDiscoveredModel('litellm', { id })).not.toHaveProperty('price')
  })
  it('uses litellm_provider first', () => {
    expect(classifyFamily('x', 'anthropic')).toBe('claude')
    expect(classifyFamily('anthropic.claude-3', 'bedrock')).toBe('claude')
    expect(classifyFamily('claude-3', 'vertex_ai-anthropic_models')).toBe('claude')
    expect(classifyFamily('my-model', 'openai')).toBe('openai')
    expect(classifyFamily('my-model', 'azure')).toBe('openai')
    expect(classifyFamily('llama', 'ollama')).toBe('other')
  })
  it('falls back to the id', () => {
    expect(classifyFamily('anthropic/claude-opus-4-5')).toBe('claude')
    expect(classifyFamily('gpt-5-mini')).toBe('openai')
    expect(classifyFamily('o3')).toBe('openai')
    expect(classifyFamily('mistral-large')).toBe('other')
  })
})

describe('inferTier', () => {
  it('claude by name', () => {
    expect(inferTier('claude-fable-1', 'claude')).toBe('top')
    expect(inferTier('anthropic/claude-opus-4-5', 'claude')).toBe('deep')
    expect(inferTier('claude-sonnet-4-5', 'claude')).toBe('everyday')
    expect(inferTier('claude-haiku-4-5', 'claude')).toBe('fast')
    expect(inferTier('claude-instant', 'claude')).toBeUndefined()
  })
  it('openai by suffix', () => {
    expect(inferTier('gpt-5-nano', 'openai')).toBe('fast')
    expect(inferTier('gpt-5-mini', 'openai')).toBe('everyday')
    expect(inferTier('gpt-5-codex', 'openai')).toBe('top')
    expect(inferTier('gpt-5', 'openai')).toBe('deep')
    expect(inferTier('o3', 'openai')).toBe('deep')
  })
  it('recognizes named GPT tiers through enterprise routes', () => {
    for (const [id, tier] of [['system.ai.gpt-6-astra', 'top'], ['system.ai.gpt-6-1-sol', 'deep'], ['system.ai.gpt-6-1-terra', 'everyday'], ['databricks-gpt-6-luna', 'fast']] as const) {
      const model = makeDiscoveredModel('litellm', { id })
      expect(model).toMatchObject({ id, tier, family: 'openai' })
    }
    expect(makeDiscoveredModel('litellm', { id: 'company_gateway_prod.services.gpt_terra_latest' })).toMatchObject({ family: 'openai', tier: 'everyday' })
    expect(makeDiscoveredModel('litellm', { id: 'company_astra_prod.services.gpt_luna_latest' })).toMatchObject({ family: 'openai', tier: 'fast' })
    expect(makeDiscoveredModel('litellm', { id: 'system.ai.gpt_6_1_terra' })).toMatchObject({ family: 'openai', tier: 'everyday' })
    expect(makeDiscoveredModel('litellm', { id: 'databricks-anthropic-opus' })).toMatchObject({ adapter: 'claude', tier: 'deep' })
    expect(makeDiscoveredModel('litellm', { id: 'company_gateway_prod.services.anthropic_opus_latest' })).toMatchObject({ family: 'claude', tier: 'deep' })
    expect(inferTier('team-terra', 'openai')).toBeUndefined()
  })
  it('other by size hints', () => {
    expect(inferTier('llama-3-8b', 'other')).toBe('fast')
    expect(inferTier('qwen-32b', 'other')).toBe('everyday')
    expect(inferTier('llama-3.1-70b', 'other')).toBe('deep')
    expect(inferTier('foo-flash', 'other')).toBe('fast')
    expect(inferTier('foo', 'other')).toBeUndefined()
  })
})

describe('makeDiscoveredModel', () => {
  it('builds a discovered model with adapter, tier and context window', () => {
    expect(makeDiscoveredModel('litellm', { id: 'claude-opus-4-5', litellmProvider: 'anthropic', contextWindow: 200000 })).toEqual({
      id: 'claude-opus-4-5',
      label: 'Claude Opus 4.5',
      connection: 'litellm',
      family: 'claude',
      adapter: 'claude',
      tier: 'deep',
      contextWindow: 200000,
      source: 'discovered'
    })
    const g = makeDiscoveredModel('openai', { id: 'gpt-5', family: 'openai', label: 'GPT-5' })
    expect(g).toMatchObject({ adapter: 'codex', label: 'GPT-5', tier: 'deep' })
    expect(g.contextWindow).toBeUndefined()
  })
  it('an explicit label wins over the derived one; the id is never changed', () => {
    expect(makeDiscoveredModel('litellm', { id: 'claude-opus-4-5', label: '  House Opus ' })).toMatchObject({ id: 'claude-opus-4-5', label: 'House Opus' })
    expect(makeDiscoveredModel('litellm', { id: 'team-fast', label: '   ' })).toMatchObject({ id: 'team-fast', label: 'team-fast' })
    expect(makeDiscoveredModel('litellm', { id: 'bedrock/anthropic.claude-3-5-haiku-20241022-v1:0' })).toMatchObject({
      id: 'bedrock/anthropic.claude-3-5-haiku-20241022-v1:0',
      label: 'Claude Haiku 3.5',
      tier: 'fast'
    })
  })
})

describe('uniqueModelLabels', () => {
  const mk = (ids: string[]): ProviderModel[] => ids.map((id) => makeDiscoveredModel('litellm', { id }))
  it('leaves a list without collisions alone', () => {
    const list = mk(['claude-opus-5', 'gpt-5', 'team-fast'])
    expect(uniqueModelLabels(list)).toBe(list)
  })
  it('appends the route to colliding labels', () => {
    const out = uniqueModelLabels(mk(['bedrock/claude-sonnet-4-5', 'vertex_ai/claude-sonnet-4-5', 'gpt-5']))
    expect(out.map((m) => m.label)).toEqual(['Claude Sonnet 4.5 (bedrock)', 'Claude Sonnet 4.5 (vertex_ai)', 'GPT-5'])
    expect(out.map((m) => m.id)).toEqual(['bedrock/claude-sonnet-4-5', 'vertex_ai/claude-sonnet-4-5', 'gpt-5'])
  })
  it('disambiguates enterprise aliases without changing ids', () => {
    const ids = ['one.ai.gpt-6-1-terra', 'two.ai.gpt-6-1-terra']
    const result = uniqueModelLabels(mk(ids))
    expect(new Set(result.map((m) => m.label)).size).toBe(2)
    expect(result.map((m) => m.id)).toEqual(ids)
  })
  it('uses catalog and schema routes to distinguish gateway aliases', () => {
    const ids = ['first_catalog.services.anything_else_latest', 'second_catalog.services.anything_else_latest']
    const result = uniqueModelLabels(mk(ids))
    expect(result.map((m) => m.label)).toEqual(['Anything Else (Latest) (First Catalog / Services)', 'Anything Else (Latest) (Second Catalog / Services)'])
    expect(result.map((m) => m.id)).toEqual(ids)
  })
  it('tells a dated id from an undated one and regions apart', () => {
    expect(uniqueModelLabels(mk(['claude-sonnet-4-5', 'claude-sonnet-4-5-20250929'])).map((m) => m.label)).toEqual(['Claude Sonnet 4.5', 'Claude Sonnet 4.5 (20250929)'])
    expect(uniqueModelLabels(mk(['us.anthropic.claude-opus-5-v1:0', 'eu.anthropic.claude-opus-5-v1:0'])).map((m) => m.label)).toEqual(['Claude Opus 5 (us)', 'Claude Opus 5 (eu)'])
  })
  it('uses route and date, then the raw id, when one qualifier is not enough', () => {
    const both = uniqueModelLabels(mk(['bedrock/claude-opus-5-20250101', 'bedrock/claude-opus-5-20250202']))
    expect(both.map((m) => m.label)).toEqual(['Claude Opus 5 (bedrock 20250101)', 'Claude Opus 5 (bedrock 20250202)'])
    const raw = uniqueModelLabels(mk(['claude-opus-5', 'claude_opus_5', 'x/claude-opus-5', 'y/claude-opus-5', 'y/claude-opus-5@latest']))
    expect(new Set(raw.map((m) => m.label)).size).toBe(raw.length)
    // a pair no qualifier separates ends on their raw ids
    const same = uniqueModelLabels(mk(['a/claude-opus-5', 'a/claude-opus-5@latest']))
    expect(same.map((m) => m.label)).toEqual(['a/claude-opus-5', 'a/claude-opus-5@latest'])
  })
})

describe('autoFillTierModels', () => {
  const m = (id: string, tier?: ProviderModel['tier']): ProviderModel => makeDiscoveredModel('litellm', { id, tier, family: 'other' })
  const models = [m('a', 'top'), m('b', 'deep'), m('c', 'deep'), m('d', 'fast')]
  it('fills an empty mapping from the catalog', () => {
    expect(autoFillTierModels({}, models)).toEqual({ top: 'a', deep: 'b', fast: 'd' })
  })
  it('keeps valid entries and replaces vanished ones', () => {
    expect(autoFillTierModels({ deep: 'c', top: 'gone', everyday: 'gone2' }, models)).toEqual({ top: 'a', deep: 'c', fast: 'd' })
  })
})

describe('Claude model versions (stale tier mappings)', () => {
  it('reads family and version from both id orders, without dates, prefixes or a context suffix', async () => {
    const { claudeModelVersion } = await import('./catalog')
    expect(claudeModelVersion('claude-opus-4-1-20250805')).toEqual({ family: 'opus', version: [4, 1] })
    expect(claudeModelVersion('anthropic/claude-sonnet-4-5[1m]')).toEqual({ family: 'sonnet', version: [4, 5] })
    expect(claudeModelVersion('claude-3-5-sonnet-20241022')).toEqual({ family: 'sonnet', version: [3, 5] })
    expect(claudeModelVersion('claude-opus-5')).toEqual({ family: 'opus', version: [5] })
    expect(claudeModelVersion('opus')).toBeUndefined()
    expect(claudeModelVersion('gpt-6.1-sol')).toBeUndefined()
  })

  it('names the newest model of the same family from ids and alias targets, only when it is newer', async () => {
    const { newerClaudeModel } = await import('./catalog')
    const catalog = [{ id: 'opus', upstream: 'claude-opus-5-5' }, { id: 'claude-sonnet-4-6' }, { id: 'sonnet', upstream: 'claude-sonnet-5-5' }]
    expect(newerClaudeModel('claude-opus-4-5', catalog)).toBe('claude-opus-5-5')
    expect(newerClaudeModel('claude-3-5-sonnet-20241022', catalog)).toBe('claude-sonnet-5-5')
    expect(newerClaudeModel('claude-opus-5-5', catalog)).toBeUndefined()
    expect(newerClaudeModel('claude-haiku-4-5', catalog)).toBeUndefined()
    expect(newerClaudeModel('opus', catalog)).toBeUndefined()
  })

  it('anthropicModelsToCatalog keeps an alias’s resolved model as upstream', async () => {
    const { anthropicModelsToCatalog } = await import('./catalog')
    const out = anthropicModelsToCatalog([{ id: 'opus', resolvedModel: 'claude-opus-5-5' }, { id: 'claude-opus-5-5', resolvedModel: 'claude-opus-5-5' }])
    expect(out.map((m) => [m.id, m.upstream])).toEqual([['opus', 'claude-opus-5-5'], ['claude-opus-5-5', undefined]])
  })
})

describe('openai ChatGPT discovery tiers and suggestTierModels', () => {
  it('classifies Codex ChatGPT models by suffix/description instead of collapsing all gpt-* to deep', () => {
    expect(tierFromDescription('Efficient model that excels at visual understanding and computer use.')).toBe('everyday')
    expect(tierFromDescription('Fast and affordable model for easier tasks.')).toBe('fast')
    expect(tierFromDescription('Legacy fast model for simpler tasks.')).toBe('fast')
    expect(tierFromDescription('Fast, go-to model for coding and everyday work.')).toBe('everyday')

    expect(openaiDiscoveredTier('gpt-6.2-sol', 'Fast, go-to model for coding and everyday work.', true)).toBe('everyday')
    expect(openaiDiscoveredTier('gpt-6.2-astra', 'Our most capable model for complex coding and professional work.')).toBe('top')
    expect(openaiDiscoveredTier('gpt-6.1-terra', 'Efficient model that excels at visual understanding and computer use.')).toBe('everyday')
    expect(openaiDiscoveredTier('gpt-6-astra', 'Previous generation model for complex coding and professional work.')).toBe('deep')
    expect(openaiDiscoveredTier('gpt-6-luna', 'Fast and affordable model for easier tasks.')).toBe('fast')
    expect(openaiDiscoveredTier('gpt-5.6-luna', 'Legacy fast model for simpler tasks.')).toBe('fast')
  })

  it('maps all 4 tiers across the 10-model Codex catalog without letting legacy deep shadow current models', () => {
    const raw: [string, string, boolean?][] = [
      ['gpt-6.2-sol', 'Fast, go-to model for coding and everyday work.', true],
      ['gpt-6.2-astra', 'Our most capable model for complex coding and professional work.'],
      ['gpt-6.1-terra', 'Efficient model that excels at visual understanding and computer use.'],
      ['gpt-6.1-sol', 'Previous generation model for coding and everyday work.'],
      ['gpt-6-astra', 'Previous generation model for complex coding and professional work.'],
      ['gpt-6-sol', 'Legacy model for coding and everyday work.'],
      ['gpt-6-luna', 'Fast and affordable model for easier tasks.'],
      ['gpt-5.6-sol', 'Legacy model for coding and everyday work.'],
      ['gpt-5.6-terra', 'Legacy balanced model for agentic coding.'],
      ['gpt-5.6-luna', 'Legacy fast model for simpler tasks.']
    ]
    const catalog: ProviderModel[] = raw.map(([id, description, recommended]) =>
      makeDiscoveredModel('openai', {
        id,
        family: 'openai',
        hint: description,
        recommended,
        tier: openaiDiscoveredTier(id, description, recommended)
      })
    )
    expect(suggestTierModels('openai', catalog)).toEqual({
      top: 'gpt-6.2-astra',
      deep: 'gpt-6.2-sol',
      everyday: 'gpt-6.2-sol',
      fast: 'gpt-6-luna'
    })
  })

  it('rule: with no current-generation deep model, deep takes everyday, never top (no ungated spend move on rediscovery)', () => {
    const mk = (id: string, tier: ProviderModel['tier'], hint?: string): ProviderModel => makeDiscoveredModel('openai', { id, family: 'openai', hint, tier })
    const catalog = [mk('gpt-9-astra', 'top'), mk('gpt-9-sol', 'everyday')]
    const out = suggestTierModels('openai', catalog)
    expect(out.deep).toBe('gpt-9-sol')
    expect(out.top).toBe('gpt-9-astra')
    // Only a top model: deep falls back to it, since nothing weaker exists.
    expect(suggestTierModels('openai', [mk('gpt-9-astra', 'top')]).deep).toBe('gpt-9-astra')
    // A real deep model is kept.
    expect(suggestTierModels('openai', [...catalog, mk('gpt-9-deep', 'deep')]).deep).toBe('gpt-9-deep')
  })
})
