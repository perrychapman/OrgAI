import type { ReactElement, ReactNode } from 'react'

/**
 * The context row under the top bar: what is true (`summary`, put the key figures in `<b>`), what you can narrow
 * (`filters`) and what you can do (`actions`, pushed to the end). `steady` fixes the summary at 350 px on one line
 * with tabular figures so it never jumps while numbers change.
 */
export function PageContext({
  summary,
  steady,
  filters,
  actions,
  testId
}: {
  summary?: ReactNode
  steady?: boolean
  filters?: ReactNode
  actions?: ReactNode
  testId?: string
}): ReactElement {
  return (
    <div className="ui-ctx" data-testid={testId}>
      {summary !== undefined && summary !== null && <p className={steady ? 'ui-sum is-steady' : 'ui-sum'}>{summary}</p>}
      {filters && <div className="ui-ctx-filters">{filters}</div>}
      {actions && <div className="ui-ctx-actions">{actions}</div>}
    </div>
  )
}
