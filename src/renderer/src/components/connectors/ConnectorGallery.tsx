import type { ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Plus, Sparkles } from 'lucide-react'
import { HARNESS_PROJECT_ID } from '@shared/types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { EmptyState } from '../ui/EmptyState'
import { SearchField } from '../ui/SearchField'
import { CATEGORY_GROUP_THRESHOLD, CATEGORY_LABELS, categoriesPresent, gallerySections, matchesFilter, serviceCount } from '../../lib/connectors'
import type { GalleryFilter } from '../../lib/connectors'
import { clearTeamOrigin, peekTeamOrigin, takeConnectorTarget, type TeamOrigin } from '../../lib/settingsTarget'
import { scrollWithin } from '../../lib/scrollWithin'
import { useAssistantRunsOn } from '../../lib/assistantModels'
import { connectorPresetsApi, isCustomConnector, type UserConnectorDef } from '../../lib/mcpScope'
import { useAppStore } from '../../store/useAppStore'
import { usePaneAction } from '../settings/paneActions'
import { ConnectorTile } from './ConnectorTile'
import ConnectorDialog from './ConnectorDialog'
import PresetForm from './PresetForm'
import { useConnectors } from './useConnectors'
import { useRovingFocus } from './useRovingFocus'
import { focusAfterUnlessMoved } from '../../lib/laterFocus'

/** DOM id of the Services card (the "Add a service" action scrolls here). */
export const SERVICES_SECTION_ID = 'appsettings-section-connectors'

/** Scroll to the "Your own tools" card below and put focus on its first button. */
function goToCustomServers(): void {
  const section = document.getElementById('appsettings-section-mcp-library')
  scrollWithin(section, 'start')
  section?.querySelector<HTMLElement>('[data-testid=mcp-library-add-manual]')?.focus()
}

/**
 * App settings > Tools and services > Services (Settings.md P3.2): the curated services as tiles, connected ones first,
 * easy sign-in next, then by category; search and filter chips in the card's top row; "Ask the Tools helper" in the head
 * with its cost line. A tile's button opens the connect dialog, which also says what the team can do with the service.
 */
export function ConnectorGallery(): ReactElement {
  const { connectors, error, refresh } = useConnectors()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<GalleryFilter>('all')
  const [easy, setEasy] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  // "Edit preset" in a custom tile's dialog closes it and opens the form; the id of the tile it came from.
  const [editing, setEditing] = useState<{ id: string; preset: UserConnectorDef } | null>(null)
  const sectionsRef = useRef<HTMLDivElement>(null)
  const chipsRef = useRef<HTMLDivElement>(null)
  const roving = useRovingFocus(sectionsRef, '[data-testid=connector-action]')
  const chipRoving = useRovingFocus(chipsRef, '[data-testid=connector-filter]')
  const sections = useMemo(() => (connectors ? gallerySections(connectors, { query, filter, easy }) : []), [connectors, query, filter, easy])
  const total = sections.reduce((n, s) => n + s.items.length, 0)
  const open = connectors?.find((c) => c.connector.id === openId)
  const categories = useMemo(() => (connectors && connectors.length > CATEGORY_GROUP_THRESHOLD ? categoriesPresent(connectors) : []), [connectors])
  const connectedCount = connectors?.filter((c) => c.state === 'connected').length ?? 0
  const customCount = connectors?.filter(isCustomConnector).length ?? 0
  const chips: { id: GalleryFilter; label: string; count?: number }[] = [
    { id: 'all', label: 'All', count: connectors?.length },
    ...(connectedCount > 0 ? [{ id: 'connected' as const, label: 'Connected', count: connectedCount }] : []),
    ...(customCount > 0 ? [{ id: 'custom' as const, label: 'Yours', count: customCount }] : []),
    { id: 'easy', label: 'Easy sign-in', count: connectors?.filter((c) => matchesFilter(c, 'easy')).length },
    ...categories.map((c) => ({ id: c.category as GalleryFilter, label: CATEGORY_LABELS[c.category], count: c.count }))
  ]
  const assistModel = useAssistantRunsOn('mcpAssistModel').label
  const assistRun = useAppStore((s) =>
    Object.values(s.runs).find(
      (r) => r.summary.projectId === HARNESS_PROJECT_ID && r.summary.kind === 'mcp-assist' && ['starting', 'running', 'idle'].includes(r.summary.status)
    )
  )

  // "Add a service" in the context row: bring the search into view and put focus there.
  usePaneAction('service-add', () => {
    scrollWithin(document.getElementById(SERVICES_SECTION_ID), 'start')
    document.querySelector<HTMLElement>('[data-testid=connector-search]')?.focus({ preventScroll: true })
  })

  const [pending, setPending] = useState<string | null>(() => takeConnectorTarget())
  const [announce, setAnnounce] = useState('')
  // "Back to Team" shows when the deep link started on the Team tab (openConnectorSetup remembers the project and role).
  const [origin, setOrigin] = useState<TeamOrigin | null>(() => peekTeamOrigin())
  const originOk = useAppStore((st) => !!origin && st.projects.some((p) => p.id === origin.projectId && (!origin.roleId || p.roles.some((r) => r.id === origin.roleId))))
  const backToTeam = (): void => {
    const o = peekTeamOrigin() ?? origin
    clearTeamOrigin()
    setOrigin(null)
    if (!o) return
    const st = useAppStore.getState()
    const project = st.projects.find((p) => p.id === o.projectId)
    if (!project) return
    const role = o.roleId ? project.roles.find((r) => r.id === o.roleId) : undefined
    if (st.selectedProjectId !== o.projectId) st.selectProject(o.projectId)
    st.setView('team')
    if (role) useAppStore.getState().selectRole(role.id)
    // Land on the row that sent the user away, else on the panel's selected tab.
    window.setTimeout(() => {
      const target =
        document.querySelector<HTMLElement>('[data-testid=role-signin]') ??
        document.querySelector<HTMLElement>('.team-panel-tabs [role=tab][aria-selected=true]')
      target?.focus()
    }, 120)
  }
  const highlightTimer = useRef<number | undefined>(undefined)

  // A deep link (requestConnector) may arrive before mount (key read above) or while mounted (event).
  useEffect(() => {
    const onEvent = (): void => {
      setOrigin(peekTeamOrigin())
      const id = takeConnectorTarget()
      if (id) setPending(id)
    }
    window.addEventListener('orgai:settings-section', onEvent)
    return () => {
      window.removeEventListener('orgai:settings-section', onEvent)
      window.clearTimeout(highlightTimer.current)
    }
  }, [])

  const reveal = useCallback((id: string): boolean => {
    const el = sectionsRef.current?.querySelector<HTMLElement>(`[data-testid=connector-tile][data-connector="${id}"]`)
    if (!el) return false
    const reduce = document.documentElement.getAttribute('data-reduce-motion') === 'on' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
    el.querySelector<HTMLElement>('[data-testid=connector-action]')?.focus({ preventScroll: true })
    el.setAttribute('data-highlight', '')
    window.clearTimeout(highlightTimer.current)
    highlightTimer.current = window.setTimeout(() => el.removeAttribute('data-highlight'), 2000)
    return true
  }, [])

  useEffect(() => {
    if (!pending || !connectors) return
    const known = connectors.find((c) => c.connector.id === pending)
    if (!known) {
      setPending(null)
      return
    }
    // Clear anything that would hide the tile; the effect runs again once the grid has re-rendered.
    if (query || filter !== 'all' || easy) {
      setQuery('')
      setFilter('all')
      setEasy(false)
      return
    }
    if (reveal(pending)) {
      setAnnounce(`Showing ${known.connector.name}`)
      setPending(null)
    }
  }, [pending, connectors, query, filter, easy, reveal])

  return (
    <div id={SERVICES_SECTION_ID} className="settings-block" data-testid="connectors-section">
      <Card
        title="Services"
        action={
          <Button
            variant="link"
            icon={Sparkles}
            testId="mcp-library-assist"
            title={`Uses the Tools helper model (${assistModel}); counts toward your usage`}
            onClick={() => void useAppStore.getState().openAssistant('harness', { fresh: true })}
          >
            Ask the Tools helper
          </Button>
        }
      >
        <p className="settings-block-hint">
          Sign-in stays on this computer. <span data-testid="mcp-library-assist-cost">The Tools helper sets a tool up with you. It runs on {assistModel} and counts toward your usage.</span>
        </p>
        {assistRun && (
          <p className="settings-block-hint" data-testid="mcp-library-assist-banner">
            The Tools helper is setting up your tools.{' '}
            <Button variant="link" onClick={() => void useAppStore.getState().openAssistant('harness')}>
              Open the Tools helper
            </Button>
          </p>
        )}
        {origin && originOk && (
          <div>
            <Button variant="ghost" size="sm" icon={ArrowLeft} testId="back-to-team" onClick={backToTeam}>
              Back to Team
            </Button>
          </div>
        )}
        <p className="sr-only" role="status" aria-live="polite" data-testid="connector-announce">
          {announce}
        </p>
        {error && !connectors ? (
          <Banner
            tone="danger"
            title="Could not load the services"
            actions={
              <Button size="sm" onClick={refresh}>
                Retry
              </Button>
            }
          >
            {error}
          </Banner>
        ) : connectors === null ? (
          <ul className="ui-auto connector-grid" aria-busy="true" aria-label="Loading services">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <li key={i} className="skeleton connector-sk" />
            ))}
          </ul>
        ) : (
          <>
            <div className="settings-list-tools">
              <SearchField
                value={query}
                onChange={setQuery}
                label="Search services"
                placeholder="Search by name or what it does"
                testId="connector-search"
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown' && total > 0) {
                    e.preventDefault()
                    roving.focusCurrent()
                  }
                }}
              />
              <div ref={chipsRef} className="settings-chips" role="group" aria-label="Filter services" onKeyDown={chipRoving.onKeyDown} onFocus={chipRoving.onFocus}>
                {chips.map((c) => (
                  <Chip
                    key={c.id}
                    data-testid="connector-filter"
                    selected={c.id === 'easy' ? easy : c.id === 'all' ? filter === 'all' && !easy : filter === c.id}
                    count={c.count}
                    onClick={() => {
                      // Easy sign-in is a toggle that combines with a category; All resets both.
                      if (c.id === 'easy') setEasy((v) => !v)
                      else {
                        setFilter(c.id)
                        if (c.id === 'all') setEasy(false)
                      }
                    }}
                    className={`connector-filter-${c.id}`}
                  >
                    {c.label}
                  </Chip>
                ))}
              </div>
              <p className="settings-block-hint connector-count" role="status" aria-live="polite" data-testid="connector-results-count">
                {serviceCount(total)}
              </p>
            </div>
            {total === 0 ? (
              <EmptyState
                inline
                testId="connector-empty"
                title={query.trim() ? `No service matches "${query.trim()}".` : 'No services here.'}
                description="Try another name, or add a server yourself."
                actions={
                  <>
                    <Button
                      size="sm"
                      onClick={() => {
                        setQuery('')
                        setFilter('all')
                        setEasy(false)
                      }}
                    >
                      Clear search
                    </Button>
                    <Button size="sm" icon={Plus} testId="connector-empty-custom" onClick={goToCustomServers}>
                      Add a custom server
                    </Button>
                  </>
                }
              />
            ) : (
              <div ref={sectionsRef} className="connector-sections" onKeyDown={roving.onKeyDown} onFocus={roving.onFocus}>
                {sections.map((s) => (
                  <section key={s.key} className="connector-group" aria-label={s.title ?? 'Services'} data-testid="connector-group" data-group={s.key}>
                    {s.title && !(easy && s.key === 'easy') && (
                      <h3 className="ui-group connector-group-title">
                        {s.title} <span className="ui-count">{s.items.length}</span>
                      </h3>
                    )}
                    <ul className="ui-auto connector-grid">
                      {s.items.map((info) => (
                        <ConnectorTile key={info.connector.id} info={info} easeInTitle={(s.key === 'token' || s.key === 'ownApp') && !!s.title} onOpen={() => setOpenId(info.connector.id)} />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </Card>
      {open && (
        <ConnectorDialog
          info={open}
          onClose={() => setOpenId(null)}
          onEditPreset={
            connectorPresetsApi()
              ? (preset) => {
                  setOpenId(null)
                  setEditing({ id: preset.id, preset })
                }
              : undefined
          }
        />
      )}
      {editing && (
        <PresetForm
          key={editing.id}
          preset={editing.preset}
          added={!!connectors?.find((c) => c.connector.id === editing.id)?.library}
          takenIds={(connectors ?? []).map((c) => c.connector.id)}
          takenNames={(connectors ?? []).filter(isCustomConnector).map((c) => c.connector.name)}
          onClose={() => {
            const id = editing.id
            setEditing(null)
            // The dialog gave up focus when it closed; put it back on the tile's button.
            focusAfterUnlessMoved(() => sectionsRef.current?.querySelector<HTMLElement>(`[data-testid=connector-tile][data-connector="${id}"] [data-testid=connector-action]`), 60)
          }}
          onSaved={(def) => {
            setAnnounce(`Saved ${def.name}`)
            refresh()
          }}
        />
      )}
    </div>
  )
}
