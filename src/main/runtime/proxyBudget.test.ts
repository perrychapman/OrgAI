import { describe, expect, it, vi } from 'vitest'
import type { ProviderModel } from '@shared/types'
import { TeamGatewayBudget } from './proxyBudget'
import type { RunConnection } from './types'

function setup() {
  const models: ProviderModel[] = []
  for (const connection of ['proxy-11111111', 'proxy-22222222']) {
    for (const [id, tier, adapter] of [
      ['claude-opus', 'deep', 'claude'], ['claude-sonnet', 'everyday', 'claude'], ['claude-haiku', 'fast', 'claude'],
      ['gpt-astra', 'top', 'codex'], ['gpt-terra', 'everyday', 'codex'], ['another-model', 'fast', 'codex']
    ] as const) {
      models.push({ id, label: id, tier, adapter, connection, source: 'discovered', family: adapter === 'claude' ? 'claude' : 'other' })
    }
  }
  const snapshot = (connection: string, adapter: 'claude' | 'codex'): RunConnection => ({
    connection, adapter, budgetFallback: true,
    tierModels: { top: 'gpt-astra', deep: 'claude-opus', everyday: 'gpt-terra', fast: 'another-model' },
    models: models.filter(m => m.connection === connection && m.adapter === adapter).map(m => m.id)
  })
  const lead = snapshot('proxy-11111111', 'codex')
  const report = snapshot('proxy-11111111', 'claude')
  const sibling = snapshot('proxy-11111111', 'claude')
  const other = snapshot('proxy-22222222', 'claude')
  const allow = vi.fn((_route: RunConnection, _model: string) => true)
  const warn = vi.fn()
  const policy = new TeamGatewayBudget([lead, report, sibling, other], () => models, allow, warn)
  return { policy, lead, report, sibling, other, allow, models, warn }
}

describe('gateway tier budgets across the team', () => {
  it('authorizes a report-only alternative independently of budget fallback without changing the lead or exhausting a tier', () => {
    const { policy, lead, report, allow } = setup()
    expect(policy.reportAlternative(lead, 'gpt-terra')).toBeUndefined()
    lead.reportServerFallback = report.reportServerFallback = true
    lead.budgetFallback = false
    expect(policy.reportAlternative(report, 'claude-haiku')).toBeUndefined()
    expect(policy.reportAlternative(lead, 'gpt-terra')).toBe('gpt-astra')
    expect(policy.redirected(lead, 'gpt-terra', 'gpt-astra')).toBe(false)
    lead.budgetFallback = true
    expect(policy.select(lead, 'gpt-terra', false)).toBeUndefined()
    allow.mockReturnValue(false)
    expect(policy.reportAlternative(lead, 'gpt-terra', 'gpt-astra')).toBeUndefined()
  })

  it('shares exhaustion across bridged agents without crossing a gateway, adapter or run boundary', () => {
    const { policy, lead, report, sibling, other, warn } = setup()
    expect(policy.select(report, 'claude-sonnet', true)).toBe('claude-opus')
    expect(policy.select(sibling, 'claude-sonnet', false)).toBe('claude-opus')
    expect(policy.select(other, 'claude-sonnet', false)).toBeUndefined()
    expect(policy.select(lead, 'gpt-terra', true)).toBe('gpt-astra')
    expect(policy.select(sibling, 'claude-opus', true)).toBe('claude-haiku')
    expect(policy.select(report, 'claude-sonnet', false)).toBe('claude-haiku')
    expect(policy.redirected(report, 'claude-sonnet', 'claude-haiku')).toBe(true)
    expect(policy.redirected(lead, 'gpt-terra', 'claude-haiku')).toBe(false)
    expect(policy.select(report, 'claude-haiku', true)).toBeUndefined()
    expect(() => policy.select(sibling, 'claude-sonnet', false)).toThrow(/spending limits/)
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/proxy-1|claude-opus/)
    const fresh = setup()
    expect(fresh.policy.select(fresh.report, 'claude-sonnet', false)).toBeUndefined()
  })

  it('rechecks current pricing permission and availability, excludes unregistered routes and new catalog entries', () => {
    const { policy, lead, allow, models } = setup()
    expect(policy.select({ ...lead }, 'gpt-terra', true)).toBeUndefined()
    expect(policy.select(lead, 'gpt-terra', false)).toBeUndefined()
    allow.mockImplementation((_route, id) => id !== 'gpt-astra')
    expect(policy.select(lead, 'gpt-terra', true)).toBe('another-model')
    allow.mockReturnValue(true)
    expect(policy.select(lead, 'gpt-terra', false)).toBe('gpt-astra')
    const entry = models.find(m => m.id === 'gpt-astra' && m.connection === lead.connection)!
    entry.id = 'unseen'
    expect(policy.select(lead, 'gpt-terra', false)).toBe('another-model')
    lead.budgetFallback = false
    expect(policy.select(lead, 'gpt-terra', false)).toBeUndefined()
  })
})
