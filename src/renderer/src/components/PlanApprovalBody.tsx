import type { ReactElement } from 'react'
import type { UserQuestion } from '@shared/types'

// Match the two bounded question formats in harnessTools for presentation only.
// A matching prompt conveys no authority. Keep every line as inert text.
export function isPlanApproval(head: string, options: UserQuestion['options']): boolean {
  return (
    (head === 'Approve this plan before any step starts? (Written by the agent.)' ||
      head === 'Approve this change to the approved plan? (Written by the agent.)') &&
    options?.length === 2 && options[0].label === 'Approve' && options[1].label === 'Ask for changes'
  )
}

export function PlanApprovalBody({ text }: { text: string }): ReactElement {
  return (
    <div className="question-full-rest">
      {text.split('\n').map((line, i) => {
        if (!line) return null
        if (line.startsWith('Goal: ')) {
          return <div key={i} className="approval-goal"><span className="approval-label">Goal: </span>{line.slice(6)}</div>
        }
        if (['Steps:', 'New steps:', 'Different staff:'].includes(line)) {
          return <div key={i} className="approval-label">{line}</div>
        }
        const step = /^(p\d+\.) (.*)$/.exec(line)
        if (!step) return <div key={i}>{line}</div>
        // Only style a trailing annotation. Leave ambiguous prose such as "(after reboot)" intact.
        const detail = step[2].search(/ \((?:after p\d+\b|staff |paths )[^()]*\)$/)
        return (
          <div className="approval-step" key={i}>
            <span className="approval-id">{step[1]}</span>{' '}
            <div>
              {detail < 0 ? step[2] : step[2].slice(0, detail)}
              {detail >= 0 && <div className="approval-detail">{step[2].slice(detail)}</div>}
            </div>
          </div>
        )
      })}
    </div>
  )
}
