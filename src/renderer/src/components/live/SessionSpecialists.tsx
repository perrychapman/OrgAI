import { useState } from 'react'
import type { ReactElement } from 'react'
import { friendlyModelName } from '@shared/modelNames'
import type { SessionSpecialist } from '@shared/types'
import { MODEL_TIER_OPTIONS } from '@shared/types'
import { EFFORT_LABEL } from '../../lib/runSettings'
import { specialistStatus } from '../../lib/sessionSpecialists'
import { useAppStore } from '../../store/useAppStore'
import { Button } from '../ui/Button'
import { Disclosure } from '../ui/Disclosure'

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
          onViewAgent={onViewAgent}
        />
      ))}
    </ul>
  )
}

function PlanSpecialist({ runId, item, role, prerequisites, methodSource, onViewAgent }: {
  runId: string
  item: SessionSpecialist
  role: string
  prerequisites: readonly string[]
  methodSource?: string
  onViewAgent: (agentId: string) => void
}): ReactElement {
  const [open, setOpen] = useState(false)
  const agent = useAppStore((s) => item.agentId ? s.runs[runId]?.agents[item.agentId] : undefined)
  const model = agent?.model ?? item.model
  const tier = MODEL_TIER_OPTIONS.find(({ value }) => value === item.tier)?.label
  const staffing = [model ? friendlyModelName(model) : tier, item.effort ? `${EFFORT_LABEL[item.effort]} effort` : undefined]
    .filter(Boolean).join(' · ')
  const reuse = item.reusedFrom ? (item.agentId ? 'Reused a method' : 'Plans to reuse a method') : ''
  const attempts = item.workers ?? []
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
            <span className="live-plan-specialist-meta">{role}{reuse && ` · ${reuse}`}</span>
          </span>
        }
      >
        <div className="live-plan-specialist-detail" data-testid="session-specialist-details">
          <p>{item.objective}</p>
          {item.change && <p className="live-plan-specialist-note">{item.change}</p>}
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
            <dt>Acceptance check</dt><dd>{item.check}</dd>
            {item.attempts > 0 && <><dt>Attempts</dt><dd className="tabular">{item.attempts}</dd></>}
            {staffing && <><dt>{item.agentId ? 'Staffing used' : 'Planned staffing'}</dt><dd title={model}>{staffing}</dd></>}
            {methodSource && <><dt>Method from</dt><dd>{methodSource}</dd></>}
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
