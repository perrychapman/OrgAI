import type { ReactElement } from 'react'
import { Button } from '../ui/Button'
import { PageContext } from '../ui/PageContext'
import { SearchField } from '../ui/SearchField'
import { Select } from '../ui/Select'
import { Selector } from '../ui/Selector'
import { FILTER_LABEL, INBOX_SHOWS, SHOW_LABEL, showLabel, type InboxCounts, type InboxFilters } from '../../lib/inbox'

/**
 * The context row (Inbox.md section 3): the summary (the same numbers as the sidebar badge and the Needs-you popover),
 * the Show selector (All, To answer, To read, Answered, then the kinds as a second group), the search, the project filter,
 * "Answer in order" while anything waits, and "Mark all read" while anything is unread.
 */
export default function InboxContext({
  waitingCount,
  finishedCount,
  counts,
  projects,
  filters,
  query,
  canMarkRead,
  onFilters,
  onQuery,
  onAnswerInOrder,
  onMarkAllRead
}: {
  waitingCount: number
  finishedCount: number
  counts: InboxCounts
  projects: { id: string; name: string; count: number }[]
  filters: InboxFilters
  query: string
  canMarkRead: boolean
  onFilters: (f: InboxFilters) => void
  onQuery: (q: string) => void
  onAnswerInOrder: () => void
  onMarkAllRead: () => void
}): ReactElement {
  const count = { all: counts.all, answer: counts.answer, read: counts.read, answered: counts.answered }
  return (
    <PageContext
      summary={
        <span data-testid="inbox-summary" data-waiting={waitingCount} data-finished={finishedCount}>
          <b>{waitingCount} to answer</b> · {finishedCount} to read
        </span>
      }
      filters={
        <>
          <Selector
            label="Show"
            value={filters.filter}
            valueLabel={showLabel(filters.filter)}
            width={240}
            testId="inbox-filter"
            menuTestId="inbox-filter-menu"
            onChange={(v) => onFilters({ ...filters, filter: v as InboxFilters['filter'] })}
            groups={[
              { options: INBOX_SHOWS.map((s) => ({ value: s, label: `${SHOW_LABEL[s]} (${count[s]})`, testId: `inbox-filter-${s}` })) },
              ...(counts.kinds.length > 0
                ? [{ label: 'Kind', options: counts.kinds.map((k) => ({ value: k.filter, label: `${FILTER_LABEL[k.filter]} (${k.count})`, testId: `inbox-filter-${k.filter}` })) }]
                : [])
            ]}
          />
          <SearchField value={query} onChange={onQuery} label="Search messages" placeholder="Search messages" testId="inbox-search" />
          {projects.length > 1 && (
            <Select
              label="Project"
              value={filters.project}
              onChange={(project) => onFilters({ ...filters, project })}
              options={[{ value: 'all', label: 'All projects' }, ...projects.map((p) => ({ value: p.id, label: `${p.name} (${p.count})` }))]}
            />
          )}
        </>
      }
      actions={
        <>
          {waitingCount > 0 && (
            <Button variant="secondary" size="sm" testId="inbox-answer-order" onClick={onAnswerInOrder}>
              Answer in order
            </Button>
          )}
          {canMarkRead && (
            <Button variant="secondary" size="sm" testId="inbox-mark-read" onClick={onMarkAllRead}>
              Mark all read
            </Button>
          )}
        </>
      }
    />
  )
}
