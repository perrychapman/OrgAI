import type { ReactElement } from 'react'
import { useMemo } from 'react'
import { useAppStore } from '../../store/useAppStore'
import { activityMap, BLOCK_LABELS, firstDayLabel, freshNow, mapText, todayText } from '../../lib/activityMap'
import { isWorkRun, OPENS_USAGE_HINT, statCards, weekRecap, type StatCard } from '../../lib/weekRecap'
import { costFrameText, formatDuration } from '@shared/view/costFormat'
import { ActivityGrid, StatTile, type StatTileProps } from '../charts'
import { cardClass } from '../ui/Card'
import { arriveProps, DashSection, spanClass, useDashboard } from './DashboardContext'
import { useAllSummaries, useNow } from './useDashboardData'

/** The tile labels (Main.md copy: "Spend this week"; the others as the cards name them). */
export const WEEK_LABEL: Record<StatCard['id'], string> = { spend: 'Spend this week', runs: 'Runs', time: 'Agent time', decisions: 'Decisions' }

/** The tile state of a week card: a lower bound, an unknown figure (a word), or a known number. */
export function statState(card: Pick<StatCard, 'value' | 'partial'>, pending: boolean): NonNullable<StatTileProps['state']> {
  if (pending) return 'loading'
  if (card.value === null) return 'unknown'
  return card.partial ? 'lower-bound' : 'known'
}

/** The counted frames of a card, formatted exactly like its final text so the shape never changes. */
export function statFormat(card: Pick<StatCard, 'id' | 'partial'>): (n: number) => string {
  if (card.id === 'spend') return (n) => costFrameText(n, { lowerBound: card.partial })
  if (card.id === 'time') return (n) => `${formatDuration(Math.round(n))}${card.partial ? '+' : ''}`
  return (n) => `${Math.round(n)}${card.partial ? '+' : ''}`
}

/** The change line: the arrow is the direction, the words stay neutral; no prior data is a plain line. */
export function statDelta(card: Pick<StatCard, 'movement'>): StatTileProps['delta'] {
  const m = card.movement
  return { dir: m.dir === 'up' || m.dir === 'down' ? m.dir : 'same', text: m.text }
}

/**
 * Your week (app redesign pages/Main.md "Stat tiles" and "Charts"): four stat tiles for the last 7 local days including
 * today, then "When your team worked", the activity grid of the last 14 days. Every figure derives from stored run
 * summaries; figures hold a dash until every project's history is loaded, so a quiet-looking week is never a loading one.
 * Unknown cost is never zero: an unpriced week reads "Not priced", a partly priced one "$48.20+". Each tile is one
 * button that opens Usage on the same 7 days (Spend with the cost metric, Runs with the runs metric, the others on the
 * period alone); that is the one route to Usage from here. The focus figure (Customise) leads. With no run in the last
 * 14 days the section is not drawn.
 */
export function WeekSection(): ReactElement | null {
  const { layout, arriving, still, spanOf, customising } = useDashboard()
  const projects = useAppStore((s) => s.projects)
  const historyByProject = useAppStore((s) => s.historyByProject)
  const openUsage = useAppStore((s) => s.openUsage)
  const summaries = useAllSummaries()
  const tick = useNow(60_000)

  const ready = projects.every((p) => p.id in historyByProject)
  // The tick can be up to a minute old: a run that started since is not "after now" (it is in progress and counts).
  const now = useMemo(() => freshNow(tick, Date.now()), [tick, summaries])
  const recap = useMemo(() => weekRecap(summaries, projects, now), [summaries, projects, now])
  const cards = useMemo(() => statCards(recap, layout.focus), [recap, layout.focus])
  const map = useMemo(() => activityMap(summaries.filter(isWorkRun), now), [summaries, now])
  const empty = ready && map.total === 0 && recap.runs === 0 && recap.previous.runs === 0
  const draw = arriving && !still

  const open = (card: StatCard): void => openUsage({ period: { kind: 'days', days: 7 }, ...(card.metric ? { metric: card.metric } : {}) })
  const activitySpan = customising ? 12 : spanOf('week')
  const tilesArrive = layout.order.indexOf('week') + 2

  return (
    <DashSection id="week" testId="dash-week" empty={empty} bare>
      {cards.map((c, i) => {
        const a = arriveProps(arriving, tilesArrive)
        return (
          <div key={c.id} className={['c3', a.className].filter(Boolean).join(' ')} style={a.style} data-testid="dash-stat" data-stat={c.id} data-focus={i === 0 ? '' : undefined}>
            <div className={cardClass(undefined, 'hp-stat')}>
              <div className="ui-card-b">
                <StatTile
                  label={WEEK_LABEL[c.id]}
                  value={c.text}
                  valueNumber={c.value}
                  format={statFormat(c)}
                  delta={statDelta(c)}
                  sparkline={{ points: c.series, draw }}
                  onPress={() => open(c)}
                  name={ready ? c.name : `${c.label}, loading`}
                  description={c.help ? `${OPENS_USAGE_HINT} ${c.help}` : OPENS_USAGE_HINT}
                  title={c.help || undefined}
                  state={statState(c, !ready)}
                  arriving={arriving && ready}
                  still={still}
                  drawSeq={0}
                  testId={`dash-stat-${c.id}`}
                />
              </div>
            </div>
          </div>
        )
      })}
      <ActivityCard span={activitySpan} arrive={arriving ? tilesArrive + 1 : undefined} pending={!ready} map={map} draw={draw} />
    </DashSection>
  )
}

/** "When your team worked": the 14-day activity grid with its run count in the title row. */
function ActivityCard({ span, arrive, pending, map, draw }: { span: 4 | 6 | 12; arrive?: number; pending: boolean; map: ReturnType<typeof activityMap>; draw: boolean }): ReactElement {
  const a = arriveProps(arrive !== undefined, arrive ?? 0)
  const total = pending ? '' : map.total === 0 ? 'No runs in 14 days' : `${map.total} ${map.total === 1 ? 'run' : 'runs'} · 14 days`
  return (
    <div className={[spanClass(span), a.className].filter(Boolean).join(' ') || undefined} style={a.style}>
      <section className={cardClass(undefined, 'hp-card')} data-testid="dash-activity" aria-labelledby="dash-h-activity" data-pending={pending ? '' : undefined}>
        <div className="ui-card-h">
          <h2 id="dash-h-activity">When your team worked</h2>
          {total && (
            <span className="ui-card-act hp-mono" data-testid="dash-activity-total">
              {total}
            </span>
          )}
        </div>
        <div className="ui-card-b">
          {pending ? (
            // History is loading: hold the space, draw nothing that could read as zero.
            <div className="hp-heat-hold" aria-hidden="true" />
          ) : (
            <>
              <ActivityGrid days={map.days} rowLabels={BLOCK_LABELS} ariaLabel={mapText(map)} draw={draw} firstDayLabel={firstDayLabel(map)} testId="dash-heat" />
              <p className="sr-only" data-testid="dash-activity-today">
                Today · {todayText(map)}
              </p>
            </>
          )}
        </div>
      </section>
    </div>
  )
}
