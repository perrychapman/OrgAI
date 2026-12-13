import type { ReactElement } from 'react'
import { useEffect, useState } from 'react'
import type { Project, ProjectSpendPeriod } from '@shared/types'
import { NOT_PRICED, costFrameText } from '@shared/view/costFormat'
import { defaultUsageFilters } from '../../lib/usageOverview'
import { useAppStore } from '../../store/useAppStore'
import { Button } from '../ui/Button'
import { Meter } from '../charts'
import { ProjectCard } from '../settings/ProjectCard'
import { monthMeterView } from './monthMeter'

interface Spend {
  runs: number
  costUsd: number | null
  partial: boolean
  unknownRuns: number
}

/** Local start of the current calendar month (epoch ms). */
function monthStart(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), 1).getTime()
}

/** "$61.30", "$61.30+" (some runs have no price), "Not priced" (none has): never $0 for an unknown. */
export function monthFigure(s: Spend): string {
  if (s.costUsd === null || (s.costUsd <= 0 && s.unknownRuns > 0)) return NOT_PRICED
  return costFrameText(s.costUsd, { lowerBound: s.partial || s.unknownRuns > 0 })
}

/**
 * Spending limits > "Spent in <Month>" (ProjectSettings.md 3.4): what this project spent this calendar month, from the same
 * usage overview the Usage page reads (unknown cost is said, never shown as $0), a way to the Usage page filtered to the
 * project, and, when a monthly limit is set, a meter of the share used. The meter reads `month` (runInsights.projectSpend,
 * the figure the "One month" row says) so the two never disagree; unknown is drawn as unknown, never as 0.
 */
export function MonthSpend({ project, month }: { project: Project; month: ProjectSpendPeriod | undefined }): ReactElement {
  const [spend, setSpend] = useState<Spend | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    window.orgai.runs
      .usageOverview({ since: monthStart(new Date()), projectIds: [project.id], limit: 1, bucket: 'month' })
      .then((o) => {
        if (!live) return
        const p = o.projects.find((x) => x.projectId === project.id)
        setSpend(p ? { runs: p.runs, costUsd: p.costUsd, partial: !!p.costPartial, unknownRuns: p.costUnknownRuns } : { runs: 0, costUsd: 0, partial: false, unknownRuns: 0 })
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [project.id])

  const open = (): void => {
    const st = useAppStore.getState()
    st.setUsageFilters({ ...defaultUsageFilters(), period: { kind: 'this-month' }, projectIds: [project.id] })
    st.setView('usage')
  }

  const monthName = new Date().toLocaleDateString(undefined, { month: 'long' })
  let figure = '…'
  // A second line while loading, so the card does not grow and push the page down when the numbers arrive.
  let line = "Reading this project's runs."
  if (failed) {
    figure = 'Not available'
    line = "This month's spend is not available. The Usage page may still show it."
  } else if (spend) {
    if (spend.runs === 0) {
      figure = 'Nothing spent'
      line = `No runs in this project in ${monthName} yet.`
    } else {
      figure = monthFigure(spend)
      line = `${spend.runs} ${spend.runs === 1 ? 'run' : 'runs'}${spend.unknownRuns > 0 ? ` · ${spend.unknownRuns} not priced` : ''}`
    }
  }
  const meter = monthMeterView(month, project.maxMonthlyUsd)
  return (
    <ProjectCard
      id="settings-section-limits"
      title={`Spent in ${monthName}`}
      testId="limits-month-spend"
      action={
        <Button size="sm" testId="limits-see-usage" onClick={open}>
          See where it went
        </Button>
      }
    >
      <div className="settings-spend" aria-busy={spend === null && !failed}>
        <div className="settings-spend-figure">
          <span className="settings-spend-value" data-testid="limits-month-figure">
            {spend && figure !== NOT_PRICED && figure.endsWith('+') ? (
              <>
                <span aria-hidden="true">{figure}</span>
                <span className="sr-only">At least {figure.slice(0, -1)}</span>
              </>
            ) : (
              figure
            )}
          </span>
          <span className="settings-block-hint" data-testid="limits-month-line">
            {line}
          </span>
        </div>
        {meter && (
          <div className="settings-spend-meter" data-testid="limits-month-meter">
            <Meter value={meter.share === null ? null : Math.min(1, meter.share)} level="auto" label={meter.text} draw testId="limits-month-meter-bar" />
            <span className="settings-spend-meter-text" aria-hidden="true">
              {meter.text}
            </span>
          </div>
        )}
      </div>
    </ProjectCard>
  )
}
