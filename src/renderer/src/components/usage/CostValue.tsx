import type { ReactElement } from 'react'
import { costFigure, type CostInput } from '@shared/view/costFormat'

/**
 * One cost figure in a table cell or a line, through the kit's one formatter: "$14.20", "$0.840+" (a lower bound, read
 * as "At least $0.840"), "Not priced" (never $0), "Nothing spent". The explanation is the title.
 */
export function CostValue({ value, testId }: { value: CostInput; testId?: string }): ReactElement {
  const f = costFigure(value)
  return (
    <span className="usage-cost" data-cost-kind={f.kind} title={f.title} data-testid={testId}>
      {f.lowerBound ? (
        <>
          <span aria-hidden="true">{f.text}</span>
          <span className="sr-only">{f.srText}</span>
        </>
      ) : (
        f.text
      )}
    </span>
  )
}
