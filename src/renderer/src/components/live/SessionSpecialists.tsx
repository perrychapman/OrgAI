import { useState } from 'react'
import type { ReactElement } from 'react'
import { friendlyModelName } from '@shared/modelNames'
import type { SessionSpecialist, SpecialistComplexity } from '@shared/types'
import { MODEL_TIER_OPTIONS } from '@shared/types'
import { EFFORT_LABEL } from '../../lib/runSettings'
import { specialistChangeReason, specialistStatus } from '../../lib/sessionSpecialists'
import { practiceEvidence } from '../../lib/projectMemoryView'
import { useAppStore } from '../../store/useAppStore'
import { Button } from '../ui/Button'
import { Disclosure } from '../ui/Disclosure'

const complexityLabel: Record<SpecialistComplexity, string> = {
  simple: 'Single lookup',
  standard: 'Bounded task',
  complex: 'Multi-step reasoning',
  critical: 'High-impact judgment'
}

function staffingText(pick: NonNullable<SessionSpecialist['requested']>): string {
  const tier = MODEL_TIER_OPTIONS.find(({ value }) => value === pick.tier)?.label
  const model = pick.model && pick.model !== 'inherit' ? friendlyModelName(pick.model) : tier
  return [model, pick.effort && `${EFFORT_LABEL[pick.effort]} effort`].filter(Boolean).join(' · ')
}

export function PlanSpecialists({ runId, specialists, roles, steps, related, onViewAgent }: {
  runId: string
  specialists: readonly SessionSpecialist[]
  roles: ReadonlyMap<string, string | undefined>
  steps: ReadonlyMap<string, string>
  related: ReadonlyMap<string, string>
  onViewAgent: (agentId: string) => void
}): ReactElement | null {
  if (specialists.length === 0) return null
  return (
    <ul className="live-plan-specialists" aria-label="Temporary specialists" role="list">
      {specialists.map((item) => (
        <PlanSpecialist
          key={item.id}
          runId={runId}
          item={item}
          role={roles.get(item.role) ?? item.role}
          prerequisites={item.waitingOn.map((id) => steps.get(id) ?? 'A step no longer in the plan')}
          methodSource={item.reusedFrom ? related.get(item.reusedFrom) : undefined}
          staffingSource={item.staffedFrom ? related.get(item.staffedFrom) : undefined}
          onViewAgent={onViewAgent}
        />
      ))}
    </ul>
  )
}

function PlanSpecialist({ runId, item, role, prerequisites, methodSource, staffingSource, onViewAgent }: {
  runId: string
  item: SessionSpecialist
  role: string
  prerequisites: readonly string[]
  methodSource?: string
  staffingSource?: string
  onViewAgent: (agentId: string) => void
}): ReactElement {
  const [open, setOpen] = useState(false)
  const agent = useAppStore((s) => item.agentId ? s.runs[runId]?.agents[item.agentId] : undefined)
  const model = agent?.model ?? item.model
  const staffing = staffingText({ model, tier: item.tier, effort: item.effort })
  const requested = item.requested
  const asked = requested && ((requested.tier && requested.tier !== item.tier) ||
    (requested.effort && requested.effort !== item.effort) || (requested.model && requested.model !== model))
    ? staffingText(requested) : ''
  const adaptation = practiceEvidence(item.practice, item.phase === 'accepted')
  const changeReason = specialistChangeReason(item)
  const reuse = item.reusedFrom ? (item.agentId ? 'Method reused' : 'Reuse planned') : ''
  const attempts = item.workers ?? []
  const meta = [role, attempts.length > 1 && `${attempts.length} attempts`, reuse].filter(Boolean).join(' · ')
  return (
    <li className="live-plan-specialist" data-testid="session-specialist" data-phase={item.phase}>
      <Disclosure
        open={open}
        onToggle={setOpen}
        headTestId="session-specialist-toggle"
        label={
          <span className="live-plan-specialist-line">
            <span className="live-plan-specialist-name">{item.name}</span>
            <span className="live-plan-specialist-phase">{specialistStatus(item)}</span>
            <span className="live-plan-specialist-meta">{meta}</span>
          </span>
        }
      >
        <div className="live-plan-specialist-detail" data-testid="session-specialist-details">
          <p>{item.objective}</p>
          {item.note && item.phase !== 'accepted' && <p className="live-plan-specialist-note">{item.note}</p>}
          <dl>
            {prerequisites.length > 0 && (
              <>
                <dt>Waiting on</dt>
                <dd>
                  <ul>{prerequisites.map((name, index) => <li key={item.waitingOn[index]}>{name}</li>)}</ul>
                </dd>
              </>
            )}
            {item.complexity && <><dt>Task type</dt><dd>{complexityLabel[item.complexity]}</dd></>}
            <dt>Check</dt><dd>{item.check}</dd>
            {item.change && <><dt>What changed</dt><dd>{item.change}</dd></>}
            {changeReason && <><dt>Why</dt><dd data-testid="session-specialist-change-reason">{changeReason}</dd></>}
            {asked && asked !== staffing && <><dt>Requested</dt><dd title={item.requested?.model}>{asked}</dd></>}
            {staffing && <><dt>{item.agentId ? 'Used' : 'Planned'}</dt><dd title={model}>{staffing}</dd></>}
            {staffingSource && <><dt>Why this model</dt><dd>Lower cost on {staffingSource}</dd></>}
            {item.projectSamples && <><dt>Why this choice</dt><dd>Lower cost across {item.projectSamples} runs</dd></>}
            {methodSource && <><dt>Method from</dt><dd>{methodSource}</dd></>}
            {adaptation && !item.projectSamples && <><dt>Adapted</dt>
              <dd data-testid="session-specialist-practice-evidence">{adaptation}</dd></>}
          </dl>
          {attempts.length > 1 ? (
            <div className="live-specialist-attempts">
              {attempts.map((id, index) => (
                <Button key={id} variant="link" size="sm" testId="session-loop-open-agent"
                  ariaLabel={`View ${item.name} attempt ${index + 1}`} onClick={() => onViewAgent(id)}>
                  View attempt {index + 1}
                </Button>
              ))}
            </div>
          ) : agent && (
            <Button variant="link" size="sm" testId="session-loop-open-agent" ariaLabel={`View agent for ${item.name}`} onClick={() => onViewAgent(agent.id)}>
              View agent
            </Button>
          )}
        </div>
      </Disclosure>
    </li>
  )
}
