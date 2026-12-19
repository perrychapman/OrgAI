import { describe, expect, it } from 'vitest'
import type { ProviderModel } from '@shared/types'
import { recommendRun } from './recommendRun'

const model = (id: string, tier: ProviderModel['tier']): ProviderModel => ({
  id, tier, label: id, connection: 'anthropic', adapter: 'claude', family: 'claude', source: 'builtin'
})
const catalog = [model('small', 'fast'), model('normal', 'everyday'), model('deep', 'deep'), model('top', 'top')]
const current = { model: 'normal', connection: 'anthropic', adapter: 'claude', label: 'normal' } as const

describe('recommendRun', () => {
  it('puts risk before speed and length', () => {
    expect(recommendRun({ text: 'Investigate a production race condition', goal: 'speed', current, catalog }))
      .toMatchObject({ model: { model: 'deep' }, effort: 'high' })
  })
  it('suggests a lighter model for small work and avoids unnecessary changes', () => {
    expect(recommendRun({ text: 'Fix a typo', goal: 'balanced', current, catalog }))
      .toMatchObject({ model: { model: 'small' }, effort: 'low' })
    expect(recommendRun({ text: 'Implement a feature', goal: 'balanced', current, catalog })).toBeNull()
    expect(recommendRun({ text: ' ', goal: 'cost', current, catalog })).toBeNull()
  })
  it('uses explicit mappings only when they identify one eligible model', () => {
    const input = { text: 'Fix a typo', goal: 'cost' as const, current, catalog }
    expect(recommendRun({ ...input, tierModels: { fast: 'deep' } })).toMatchObject({ model: { model: 'deep' } })
    expect(recommendRun({ ...input, tierModels: { fast: 'missing' } })).toBeNull()
    expect(recommendRun({ ...input, tierModels: { fast: 'top' } })).toBeNull()
    expect(recommendRun({ ...input, catalog: [...catalog, model('another', 'fast')] })).toBeNull()
    expect(recommendRun({ ...input, catalog: catalog.map((m) => ({ ...m, adapter: 'codex' })) })).toBeNull()
  })
  it('does not use length to override a risk signal', () => {
    expect(recommendRun({ text: `security ${'details '.repeat(500)}`, goal: 'cost', current, catalog }))
      .toMatchObject({ model: { model: 'deep' }, effort: 'high' })
  })
})
