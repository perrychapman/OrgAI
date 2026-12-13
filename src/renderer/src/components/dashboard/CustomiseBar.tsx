import type { ReactElement } from 'react'
import { useId, useMemo } from 'react'
import { useAppStore } from '../../store/useAppStore'
import { Button } from '../ui/Button'
import { cardClass } from '../ui/Card'
import { FOCUS_FIGURES, FOCUS_TITLES, type FocusFigure } from '../../lib/dashboardLayout'
import { hasDecisionsCard, weekRecap } from '../../lib/weekRecap'
import { useAllSummaries, useNow } from './useDashboardData'

/** Why Decisions cannot lead yet; the radio is disabled while this is true. */
export const DECISIONS_UNAVAILABLE = 'Decisions is not drawn: no run this week has decision counts.'

/**
 * The Customise bar (shown only while customising, app redesign pages/Main.md "Customise bar"): one card under the
 * context row with the one-line help, the lead figure of Your week as a captioned radio group, Pause motion (moved here
 * from the old Briefing: a toggle, `aria-pressed`, saved in the layout) and Reset layout. A figure Your week does not
 * draw (Decisions until a run of the week carries the count) is disabled with its reason in view. Mounted only while
 * customising, so its subscription to the run summaries costs the page nothing otherwise.
 */
export function CustomiseBar({
  focus,
  onFocus,
  onReset,
  motionPaused,
  onMotionPaused
}: {
  focus: FocusFigure
  onFocus: (focus: FocusFigure) => void
  onReset: () => void
  motionPaused: boolean
  onMotionPaused: (paused: boolean) => void
}): ReactElement {
  const summaries = useAllSummaries()
  const projects = useAppStore((s) => s.projects)
  const now = useNow(60_000)
  const decisions = useMemo(() => hasDecisionsCard(weekRecap(summaries, projects, now)), [summaries, projects, now])
  const name = useId()
  const captionId = useId()
  const reasonId = useId()
  return (
    <div className={cardClass(undefined, 'hp-customise motion-fade')} id="dash-customise-bar" data-testid="dash-customise-bar">
      <div className="ui-card-b ui-line hp-customise-b">
        <p className="hp-customise-help">Move, hide or show sections.</p>
        <div className="ui-line hp-lead-field">
          <span className="hp-lead-caption" id={captionId} data-testid="dash-lead-caption">
            Lead figure in Your week
          </span>
          <div className="seg" role="radiogroup" aria-labelledby={captionId} aria-describedby={decisions ? undefined : reasonId} data-testid="dash-lead-group">
            {FOCUS_FIGURES.map((f) => {
              const inert = f === 'decisions' && !decisions
              return (
                <label key={f} className={`seg-item${focus === f ? ' on' : ''}${inert ? ' is-inert' : ''}`} title={inert ? DECISIONS_UNAVAILABLE : undefined}>
                  <input type="radio" name={name} value={f} checked={focus === f} disabled={inert} onChange={() => onFocus(f)} />
                  {FOCUS_TITLES[f]}
                </label>
              )
            })}
          </div>
          {!decisions && (
            <span className="hp-lead-reason" id={reasonId} data-testid="dash-lead-reason">
              {DECISIONS_UNAVAILABLE}
            </span>
          )}
        </div>
        <span className="hp-spacer" />
        {/* A toggle: the name stays "Pause motion" and aria-pressed carries the state. */}
        <Button variant="secondary" size="sm" pressed={motionPaused} testId="dash-pause-motion" onClick={() => onMotionPaused(!motionPaused)}>
          Pause motion
        </Button>
        <Button variant="ghost" size="sm" testId="dash-customise-reset" onClick={onReset}>
          Reset layout
        </Button>
      </div>
    </div>
  )
}
