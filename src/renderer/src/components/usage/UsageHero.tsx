import type { ReactElement } from 'react'
import { HeroTile, Meter } from '../charts'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import type { CostInput } from '@shared/view/costFormat'
import { connectionLabel } from '../../lib/connectionLabel'
import { APP_SETTINGS_SECTIONS, requestAppSettingsSection } from '../../lib/settingsTarget'
import { useAppStore } from '../../store/useAppStore'
import { useLimitEntries, type LimitEntry } from '../limits/useLimitEntries'
import { usageRows } from '../UsageMeter'
import { windowLabel } from '../dashboard/dashboardProjects'
import type { ChangeLine, MonthMeter } from '../../lib/usageBoard'

/** The Estimated cost hero (Usage.md section 3 "Estimated cost"), on the kit's HeroTile. */
export function CostHero({
  label,
  periodWord,
  cost,
  change,
  changeNote,
  meter,
  pace,
  arriving,
  still,
  drawSeq
}: {
  label: string
  periodWord: string
  cost: CostInput
  change: ChangeLine | null
  changeNote: string | null
  meter: MonthMeter | null
  pace: string | null
  arriving: boolean
  still: boolean
  drawSeq: number
}): ReactElement {
  return (
    <HeroTile
      variant="card"
      label={label}
      periodWord={periodWord}
      cost={cost}
      delta={change ? { dir: change.dir, text: change.text } : null}
      deltaNote={change ? null : changeNote}
      // A share of the projection is the share of the month gone, not a limit: it never turns amber.
      meter={meter ? { value: meter.value, text: meter.text, level: meter.kind === 'projection' ? '' : 'auto' } : null}
      pace={pace}
      arriving={arriving}
      still={still}
      drawSeq={drawSeq}
      testId="usage-hero"
    />
  )
}

export interface LimitRow {
  key: string
  name: string
  value: string
  /** 0..1; null = not reported. */
  share: number | null
  level: '' | 'warn' | 'over'
  sentence: string
}

/** Every plan window of every connection in use (Usage.md section 5 item 7), and a proxy's budget. */
export function limitRows(entries: readonly LimitEntry[]): LimitRow[] {
  const out: LimitRow[] = []
  for (const e of entries) {
    const conn = connectionLabel(e.id)
    if (e.kind === 'spend') {
      const share = e.pct === null ? null : e.pct / 100
      out.push({ key: `${e.id}:spend`, name: e.name, value: e.main, share, level: e.level === 'danger' ? 'over' : e.level, sentence: e.title })
      continue
    }
    if (!e.usage) continue
    for (const r of usageRows(e.usage)) {
      const u = r.window.utilization
      const name = `${conn} · ${windowLabel(r.label)}`
      const level: LimitRow['level'] = r.limited ? 'over' : u !== null && u >= 80 ? 'warn' : ''
      const value = r.limited ? 'Limited' : u === null ? 'Not reported' : `${Math.round(u)}%`
      out.push({ key: `${e.id}:${r.key}`, name, value, share: u === null ? null : u / 100, level, sentence: `${name}: ${r.limited ? 'limited' : u === null ? 'not reported' : `${Math.round(u)}% used`}` })
    }
  }
  return out
}

/** The rows of the Plan limits card: none under the mock adapter and for API keys (useLimitEntries' rule). */
export function usePlanLimitRows(): LimitRow[] {
  return limitRows(useLimitEntries())
}

/** The Plan limits card; the view leaves it out (the hero takes the row) when there are no rows. */
export function PlanLimitsCard({ rows, draw }: { rows: readonly LimitRow[]; draw: boolean }): ReactElement | null {
  if (rows.length === 0) return null
  const open = (): void => {
    requestAppSettingsSection(APP_SETTINGS_SECTIONS.connections)
    useAppStore.getState().setView('appSettings')
    window.dispatchEvent(new Event('orgai:settings-section'))
  }
  return (
    <Card
      title="Plan limits"
      testId="usage-plan-limits"
      action={
        <Button variant="link" size="sm" onClick={open} testId="usage-plan-limits-link">
          AI providers
        </Button>
      }
    >
      <ul className="usage-limits">
        {rows.map((r) => (
          <li key={r.key} className="usage-limit" data-level={r.level || undefined}>
            <span className="usage-limit-name" title={r.name}>
              {r.name}
            </span>
            <span className="usage-mono usage-limit-value">{r.value}</span>
            <Meter value={r.share} level={r.level || 'auto'} size="sm" label={r.sentence} draw={draw} />
          </li>
        ))}
      </ul>
    </Card>
  )
}
