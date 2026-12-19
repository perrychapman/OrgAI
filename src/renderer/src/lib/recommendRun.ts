import type { Effort, ModelTier, ProviderModel, StaffingGoal } from '@shared/types'
import type { RunModel } from './runSettings'

export function recommendRun(input: {
  text: string
  goal: StaffingGoal
  current: RunModel
  catalog: ProviderModel[]
  effort?: Effort
  tierModels?: Partial<Record<ModelTier, string>>
}): { model: RunModel; effort: Effort; reason: string } | null {
  const text = input.text.trim()
  if (!text) return null

  // Risk and uncertainty take precedence over length and a speed or cost preference.
  const risky = /\b(security|permissions?|intermittent|regression|race|unauthori[sz]ed|authentication|authorization|payment|migration|production|data loss|privacy|unknown|uncertain|investigate|debug|root cause|architecture|concurrenc(?:y|e)|race condition)\b/i.test(text)
  const simple = /\b(typo|rename|summari[sz]e|format|spelling|copy edit)\b/i.test(text)
  const broad = text.length > 1200 || /\b(across|multiple|refactor|integrate|redesign|end.to.end)\b/i.test(text)
  const tier: ModelTier = risky ? 'deep' : !broad && (simple || (input.goal === 'cost' && /\b(list|find|explain)\b/i.test(text))) ? 'fast' : 'everyday'
  const effort: Effort = risky ? 'high' : tier === 'fast' ? 'low' : 'medium'
  const mapped = input.tierModels?.[tier]?.trim()
  const eligible = input.catalog.filter((m) => m.connection === input.current.connection && m.adapter === input.current.adapter)
  const matches = mapped ? eligible.filter((m) => m.id === mapped) : eligible.filter((m) => m.tier === tier)
  // A tier mapping must identify a concrete catalog model; never guess among candidates.
  if (matches.length !== 1 || matches[0].id === input.current.model || matches[0].tier === 'top' || matches[0].id === input.tierModels?.top) return null
  const choice = matches[0]
  return {
    model: { model: choice.id, connection: choice.connection, adapter: choice.adapter, label: choice.label || choice.id },
    effort,
    reason: risky ? 'The task mentions risk or uncertainty, so deeper reasoning may help.' : simple ? 'This looks like a small, straightforward task.' : tier === 'fast' ? 'A bounded lookup may need less work.' : 'An everyday model can handle this scope without the highest reasoning effort.'
  }
}
