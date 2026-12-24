import type { ReactElement } from 'react'
import { useMemo, useState } from 'react'
import type { ConnectionId, ModelFamily, ModelRef, ModelTier, ProviderModel } from '@shared/types'
import { effectiveTiers } from '../../lib/tierMapping'
import { isProxyId } from '../../lib/connectionLabel'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { EmptyState } from '../ui/EmptyState'
import { Row } from '../ui/Row'
import { SearchField } from '../ui/SearchField'
import { SegmentedControl } from '../ui/SegmentedControl'
import { formatContext, groupByFamily } from '../../lib/remap'
import { FAMILY_WORD, mixedFamilies, routeHintFor } from '../../lib/modelFamily'
import { tierWord } from './providerModel'

type Filter = 'all' | ModelFamily

/**
 * Searchable, family-grouped catalog of one connection (Providers.md 4.4): exact ids in mono, the label when it differs,
 * "Recommended", the context size, the tier the model fills and its family. The family filter shows when families mix.
 * Ids and labels come from the provider and stay plain text. The list scrolls inside itself (`model-scroll`).
 */
export default function ModelList({
  id,
  models,
  error,
  onRetry,
  tierModels
}: {
  id: ConnectionId
  models: ProviderModel[] | undefined
  error: string | undefined
  onRetry: () => void
  tierModels: Partial<Record<ModelTier, ModelRef>>
}): ReactElement {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  // Effective mapping: a tier that follows the catalog (Auto) still tags the model it resolves to.
  const effective = useMemo(() => effectiveTiers(id, tierModels, models ?? []), [id, tierModels, models])
  const tierOf = (m: string): string | undefined => {
    const t = effective.find((e) => e.model === m)
    return t ? tierWord(t.tier) : undefined
  }
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: models?.length ?? 0, claude: 0, openai: 0, other: 0 }
    for (const m of models ?? []) c[m.family]++
    return c
  }, [models])
  const mixed = !!models && mixedFamilies(models)
  const q = query.trim().toLowerCase()
  const filtered = useMemo(
    () => (models ?? []).filter((m) => (filter === 'all' || m.family === filter) && (m.id + ' ' + m.label).toLowerCase().includes(q)),
    [models, filter, q]
  )
  const groups = groupByFamily(filtered)
  // Said once per list, only for a proxy whose models report the URL they go through.
  const routeHint = useMemo(() => routeHintFor(models ?? []), [models])

  if (error) {
    return (
      <Banner tone="danger" title="Could not load models" actions={<Button size="sm" onClick={onRetry}>Retry</Button>}>
        {error}
      </Banner>
    )
  }
  if (!models) {
    return (
      <div aria-busy="true" aria-label="Loading models" className="pp-skel">
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton" />
        ))}
      </div>
    )
  }
  if (models.length === 0) {
    return <Banner tone="warning" title="This connection returned no models" actions={<Button size="sm" onClick={onRetry}>Refresh</Button>} />
  }
  return (
    <div className="pp-models" data-provider={id}>
      <div className="ui-line pp-find">
        <SearchField
          label="Search models"
          value={query}
          onChange={setQuery}
          onKeyDown={(e) => {
            // Escape clears a search first; with nothing typed it closes the pop-up as usual.
            if (e.key === 'Escape' && query) {
              e.preventDefault()
              e.stopPropagation()
              setQuery('')
            }
          }}
        />
        {mixed && (
          <SegmentedControl
            size="sm"
            label="Filter models by family"
            value={filter}
            options={(['all', 'claude', 'openai', 'other'] as Filter[]).map((f) => ({ value: f, label: `${f === 'all' ? 'All' : FAMILY_WORD[f]} ${counts[f]}` }))}
            onChange={setFilter}
          />
        )}
      </div>
      {routeHint && (
        <p className="ui-hint" data-testid="model-route-hint">
          {routeHint}
        </p>
      )}
      {filtered.length === 0 ? (
        <EmptyState
          inline
          title={`No models match “${query}”`}
          actions={
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setQuery('')
                setFilter('all')
              }}
            >
              Clear search
            </Button>
          }
        />
      ) : (
        <div className="model-scroll" role="list" aria-label="Models" tabIndex={0}>
          {groups.map((g) => (
            <div key={g.family} role="listitem" className="pp-model-group">
              {mixed && (
                <div className="ui-group">
                  <span>{FAMILY_WORD[g.family]}</span>
                  <span className="ui-group-total">{g.models.length}</span>
                </div>
              )}
              <ul className="pp-model-rows">
                {g.models.map((m) => {
                  const ctx = formatContext(m.contextWindow)
                  const tier = tierOf(m.id)
                  const primary = isProxyId(id) && m.label ? m.label : m.id
                  return (
                    <li key={m.id}>
                      <Row
                        className="pp-model"
                        title={primary}
                        meta={primary !== m.id ? m.id : m.label !== m.id ? m.label : undefined}
                        end={
                          <>
                            {m.recommended && (
                              <Chip as="span" tone="accent">
                                Recommended
                              </Chip>
                            )}
                            {tier && <Chip as="span">{tier}</Chip>}
                            {ctx && <span className="ui-hint">{`context ${ctx}`}</span>}
                            <span className="ui-hint">{FAMILY_WORD[m.family]}</span>
                          </>
                        }
                      />
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
