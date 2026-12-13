import type { ReactElement } from 'react'
import { StatTile } from '../charts'
import { costFigure, costFrameText, formatDuration, formatTokens } from '@shared/view/costFormat'
import type { SparkPoint } from '../../lib/usageDashboard'
import type { StatChanges } from '../../lib/usageBoard'
import { median, runCosts } from '../../lib/usagePage'
import type { UsageData } from '../../lib/usageOverview'

const tokenTotal = (t: { input: number; output: number; cacheRead: number; cacheWrite: number }): number => t.input + t.output + t.cacheRead + t.cacheWrite

/** Definitions in the tiles' titles (today's wording, Usage.md section 3 "Stat cards"). */
const WALL_TITLE = 'Wall time: clock time the runs were open, from start to end. Not the same as agent time on Home.'

/**
 * The four stat cards (Usage.md section 3 "Stat cards"): Tokens, Runs, Wall time and Cost per run, each with its change
 * against the earlier period at the same point and a sparkline over the chart's buckets. They switch nothing.
 */
export function UsageStats({
  data,
  model,
  changes,
  spark,
  arriving,
  still,
  drawSeq,
  truncated,
  cell
}: {
  /** Wraps each tile in its grid cell. */
  cell?: (tile: ReactElement, i: number) => ReactElement
  data: UsageData
  model: string | null
  changes: StatChanges
  spark: { tokens: SparkPoint[]; runs: SparkPoint[]; wall: SparkPoint[]; cost: SparkPoint[] }
  arriving: boolean
  still: boolean
  drawSeq: number
  /** The runs list holds only the newest 2,000 (the median is theirs). */
  truncated: boolean
}): ReactElement {
  const t = data.totals
  const lb = data.lowerBound
  const tokens = tokenTotal(t.tokens)
  const { known, unknown } = runCosts(data.rows, model)
  const med = median(known)
  const mean = known.length > 0 ? known.reduce((a, b) => a + b, 0) / known.length : null
  const perRunTitle = [
    mean !== null ? `Median of the priced runs. Mean ${costFrameText(mean)}.` : '',
    unknown > 0 ? `${unknown} ${unknown === 1 ? 'run' : 'runs'} with no price ${unknown === 1 ? 'is' : 'are'} left out.` : '',
    truncated && !data.folded ? 'Median of the newest 2,000 runs.' : ''
  ]
    .filter(Boolean)
    .join(' ')
  const sparkOf = (points: SparkPoint[], key: string) => ({ points, draw: arriving || drawSeq > 0, drawKey: drawSeq, testId: `usage-spark-${key}` })
  const common = { arriving, still, drawSeq, size: 'card' as const }
  const lbTitle = 'A lower bound: older runs in this period are not loaded, so the figure counts only the listed runs.'
  return (
    <>{[
      <StatTile
        {...common}
        label={data.modelCost ? 'Model tokens' : 'Tokens'}
        value={`${formatTokens(tokens)}${lb ? '+' : ''}`}
        valueNumber={tokens}
        format={(n) => `${formatTokens(Math.round(n))}${lb ? '+' : ''}`}
        state={lb ? 'lower-bound' : 'known'}
        title={lb ? lbTitle : `${t.tokens.input.toLocaleString('en-GB')} in, ${t.tokens.output.toLocaleString('en-GB')} out, ${t.tokens.cacheRead.toLocaleString('en-GB')} cache read, ${t.tokens.cacheWrite.toLocaleString('en-GB')} cache write`}
        delta={changes.tokens}
        sparkline={sparkOf(spark.tokens, 'tokens')}
        testId="usage-tile-tokens"
        key="tokens"
      />,
      <StatTile
        {...common}
        label="Runs"
        value={`${t.runs}${lb ? '+' : ''}`}
        valueNumber={t.runs}
        format={(n) => `${Math.round(n)}${lb ? '+' : ''}`}
        state={lb ? 'lower-bound' : 'known'}
        {...(lb ? { title: lbTitle } : {})}
        delta={changes.runs}
        sparkline={sparkOf(spark.runs, 'runs')}
        testId="usage-tile-runs"
        key="runs"
      />,
      <StatTile
        {...common}
        label="Wall time"
        value={`${formatDuration(t.wallMs)}${lb ? '+' : ''}`}
        valueNumber={t.wallMs}
        format={(n) => `${formatDuration(Math.round(n))}${lb ? '+' : ''}`}
        state={lb ? 'lower-bound' : 'known'}
        title={lb ? lbTitle : WALL_TITLE}
        delta={changes.wall}
        sparkline={sparkOf(spark.wall, 'wall')}
        testId="usage-tile-wall"
        key="wall"
      />,
      <StatTile
        {...common}
        label={data.modelCost ? 'Model cost per run' : 'Cost per run'}
        value={med !== null ? costFigure({ costUsd: med, costSource: 'computed' }).text : t.runs > 0 ? '' : '—'}
        valueNumber={med}
        format={(n) => costFrameText(n)}
        state={t.runs === 0 ? 'empty' : med === null ? 'unknown' : 'known'}
        {...(perRunTitle ? { title: perRunTitle } : {})}
        delta={changes.perRun}
        sparkline={sparkOf(spark.cost, 'cost')}
        testId="usage-tile-cost-per-run"
        key="cost-per-run"
      />,
    ].map((tile, i) => (cell ? cell(tile, i) : tile))}</>
  )
}
