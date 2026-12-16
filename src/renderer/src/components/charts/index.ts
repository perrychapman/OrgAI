/**
 * The chart kit (app redesign stream F3, docs/design/app-design-system/impl/F3.md). Every dashboard takes its figures
 * and charts from here (BUILD-PLAN.md rule 8); cost text comes from `@shared/view/costFormat`.
 */
export { StatTile, type StatTileProps } from './StatTile'
export { Sparkline, type SparklineProps } from './Sparkline'
export { HeroTile, type HeroTileProps } from './HeroTile'
export { Meter, meterLevel, type MeterProps } from './Meter'
export { RankedBars, rankedTable, type RankedBarsProps, type RankedRow } from './RankedBars'
export { OutcomeStrip, outcomeLabel, type OutcomeStripProps } from './OutcomeStrip'
export { Columns, type ColumnsProps, type ColumnSeries, type ColumnSlot, type ColumnSegment } from './Columns'
export { columnsHint, columnsTable } from './columnsModel'
export { ChartTooltip, placeTooltip, type ChartTooltipProps, type ChartTooltipLine } from './ChartTooltip'
export { ChartLegend, type ChartLegendProps, type LegendItem } from './ChartLegend'
export { ActivityGrid, type ActivityGridProps, type GridCell, type GridDay } from './ActivityGrid'
export { activityTable } from './activityGridModel'
export { RunLanes, type RunLanesProps, type Lane, type LaneAxisTick, type LaneBar, type LaneKind } from './RunLanes'
export { LaneKey, type LaneKeyProps, type LaneKeyLine } from './LaneKey'
export { lanesTable } from './lanesModel'
export { CostStrip, type CostStripProps, type StripRun } from './CostStrip'
export { stripModel, stripNote, stripSentence, stripDrawable, stripTable } from './costStripModel'
