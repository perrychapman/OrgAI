import type { ReactElement } from 'react'
import { ChartColumn } from 'lucide-react'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import type { EmptyModel } from '../../lib/usagePage'

/** No run has ever spent tokens: the whole page is this, a designed state (no context row, no empty charts). */
export function EmptyAll({ onDashboard }: { onDashboard: () => void }): ReactElement {
  return (
    <EmptyState
      icon={ChartColumn}
      title="No usage yet"
      description="Appears once a run spends tokens."
      actions={
        <Button variant="primary" onClick={onDashboard} testId="usage-empty-all-dashboard">
          Go to Home
        </Button>
      }
      testId="usage-empty-all"
    />
  )
}

/** Runs exist, none under the filters: the cause, then the way out. The context row and chips stay. */
export function EmptyFiltered({ model, onClear, onUseMonth }: { model: EmptyModel; onClear: () => void; onUseMonth: () => void }): ReactElement {
  return (
    <EmptyState
      icon={ChartColumn}
      compact
      title={model.title}
      description={model.description}
      testId="usage-empty"
      actions={
        <>
          {model.canClear && (
            <Button onClick={onClear} testId="usage-empty-clear">
              Clear all filters
            </Button>
          )}
          {model.canUseMonth && (
            <Button onClick={onUseMonth} testId="usage-empty-month">
              Use Month
            </Button>
          )}
        </>
      }
    />
  )
}

/** A load that failed with nothing to show: a danger banner in place of the cards. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }): ReactElement {
  return (
    <Banner
      tone="danger"
      title="Could not load usage"
      testId="usage-error"
      actions={
        <Button size="sm" onClick={onRetry} testId="usage-retry">
          Retry
        </Button>
      }
    >
      {message}
    </Banner>
  )
}

/** A refetch failed while data is on screen: the data stays and a warning says how old it is. */
export function RefreshFailed({ text, onRetry }: { text: string; onRetry: () => void }): ReactElement {
  return (
    <Banner
      tone="warning"
      testId="usage-refresh-failed"
      actions={
        <Button size="sm" onClick={onRetry} testId="usage-refresh-retry">
          Retry
        </Button>
      }
    >
      {text}
    </Banner>
  )
}

/** First-load placeholders sized to the grid (hero and limits, four stat cards, the chart pair), so nothing jumps. */
export function LoadingSkeleton(): ReactElement {
  return (
    <div className="ui-grid usage-skeleton" aria-hidden="true" data-testid="usage-skeleton">
      <div className="c8 skeleton usage-sk-hero" />
      <div className="c4 skeleton usage-sk-hero" />
      <div className="c3 skeleton usage-sk-stat" />
      <div className="c3 skeleton usage-sk-stat" />
      <div className="c3 skeleton usage-sk-stat" />
      <div className="c3 skeleton usage-sk-stat" />
      <div className="c8 skeleton usage-sk-chart" />
      <div className="c4 skeleton usage-sk-chart" />
    </div>
  )
}
