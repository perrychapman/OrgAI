import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { costFigure, costFrameText, type CostInput } from '@shared/view/costFormat'
import type { SparkPoint } from '../../lib/usageDashboard'
import { HeroTile } from './HeroTile'
import { Meter } from './Meter'
import { OutcomeStrip } from './OutcomeStrip'
import { RankedBars } from './RankedBars'
import { Sparkline } from './Sparkline'
import { StatTile } from './StatTile'

const html = (el: React.ReactElement): string => renderToStaticMarkup(el)
const motion = { arriving: false, still: false, drawSeq: 0 }
const pts = (vs: number[]): SparkPoint[] => vs.map((v) => ({ value: v, kind: 'known' }))

const known: CostInput = { costUsd: 71.6, costSource: 'provider' }
const unknown: CostInput = { costUsd: null, costSource: 'unknown' }
const partial: CostInput = { costUsd: 0.84, costSource: 'computed', costPartial: true }
const none: CostInput = { costUsd: 0, costSource: 'none' }

describe('StatTile', () => {
  it('shows a known value with hidden frames and one sr-only copy', () => {
    const h = html(<StatTile label="Spend" value="$71.60" valueNumber={71.6} format={(n) => costFrameText(n)} delta={{ dir: 'up', text: '$6.10 more than the week before' }} {...motion} />)
    expect(h).toContain('aria-hidden="true">$71.60')
    expect(h).toContain('class="sr-only">$71.60')
    expect(h).toContain('chart-delta is-up')
  })
  it('never counts an unknown: Not priced, no change line, no $0', () => {
    const f = costFigure(unknown)
    const h = html(<StatTile label="Spend" value={f.text} valueNumber={f.value} format={(n) => costFrameText(n)} state="unknown" delta={{ dir: 'up', text: 'more' }} {...motion} arriving />)
    expect(h).toContain('Not priced')
    expect(h).not.toContain('$0')
    expect(h).not.toContain('chart-delta')
  })
  it('does not count a number when the state is unknown even if one is passed', () => {
    const h = html(<StatTile label="Spend" value="Not priced" valueNumber={5} format={(n) => `$${n}`} state="unknown" {...motion} arriving />)
    expect(h).not.toContain('$0')
    expect(h).not.toContain('$5')
  })
  it('lower bound has no change line', () => {
    const f = costFigure(partial)
    const h = html(<StatTile label="Spend" value={f.text} valueNumber={f.value} format={(n) => costFrameText(n, { lowerBound: true })} state="lower-bound" delta={{ dir: 'down', text: 'less' }} {...motion} />)
    expect(h).toContain('$0.840+')
    expect(h).not.toContain('chart-delta')
  })
  it('first load and no runs read a dash and no sparkline', () => {
    const spark = { points: pts([1, 2, 3]), draw: false }
    const l = html(<StatTile label="Runs" value="5" state="loading" sparkline={spark} {...motion} />)
    expect(l).toContain('aria-busy="true"')
    expect(l).toContain('—')
    expect(l).not.toContain('chart-spark')
    const e = html(<StatTile label="Runs" value="0" state="empty" sparkline={spark} {...motion} />)
    expect(e).toContain('No runs')
    expect(e).not.toContain('chart-spark')
  })
  it('with onPress is one native button with a static name and a description', () => {
    const h = html(<StatTile label="Tokens" value="1.2M" onPress={() => {}} description="1.2M tokens this week. Opens Usage." {...motion} />)
    expect(h.match(/<button/g)?.length).toBe(1)
    expect(h).toContain('aria-label="Tokens"')
    expect(h).toContain('aria-describedby=')
    expect(h).toContain('Opens Usage.')
  })
})

describe('Sparkline', () => {
  it('draws nothing under two points', () => {
    expect(html(<Sparkline points={pts([1])} draw />)).toBe('')
  })
  it('is decorative with a viewBox, area and line', () => {
    const h = html(<Sparkline points={pts([1, 3, 2])} draw drawKey={1} testId="s" />)
    expect(h).toContain('aria-hidden="true"')
    expect(h).toContain('viewBox="0 0 100 28"')
    expect(h).toContain('w1')
    expect(h).toContain('class="a"')
    expect(h).toContain('class="l"')
    expect(h).toContain('data-testid="s"')
  })
  it('puts a hollow dot on an unknown bucket and a scrub dot on the active slot', () => {
    const p: SparkPoint[] = [{ value: 1, kind: 'known' }, { value: null, kind: 'unknown' }, { value: 2, kind: 'known' }, { value: 3, kind: 'known' }]
    const h = html(<Sparkline points={p} active={3} draw={false} />)
    expect(h).toContain('is-hollow')
    expect(h).toContain('is-scrub')
    expect(h).not.toContain(' w0')
  })
})

describe('Meter', () => {
  it('is a meter with aria values and text', () => {
    const h = html(<Meter value={0.424} label="42% of the 5-hour window" draw={false} />)
    expect(h).toContain('role="meter"')
    expect(h).toContain('aria-valuenow="42"')
    expect(h).toContain('aria-valuemin="0"')
    expect(h).toContain('aria-valuemax="100"')
    // The sentence is the name, read once (not repeated as valuetext).
    expect(h).toContain('aria-label="42% of the 5-hour window"')
    expect(h).not.toContain('aria-valuetext')
    expect(h).not.toContain('is-warn')
  })
  it('switches colour class at 0.8 and 1, fills 100 over the limit', () => {
    expect(html(<Meter value={0.8} label="x" draw={false} />)).toContain('is-warn')
    expect(html(<Meter value={1} label="x" draw={false} />)).toContain('is-over')
    expect(html(<Meter value={1.5} label="x" draw={false} />)).toContain('--v:100%')
  })
  it('unknown has no valuenow and no fill, hatched', () => {
    const h = html(<Meter value={null} label="Not priced" draw />)
    expect(h).not.toContain('aria-valuenow')
    expect(h).not.toContain('<span')
    expect(h).toContain('is-unknown')
    // role="meter" requires a value, so an unknown is an image named by its sentence.
    expect(h).toContain('role="img"')
    expect(h).toContain('aria-label="Not priced"')
  })
  it('steps is an image with Step N of M and a pulsing current mark', () => {
    const h = html(<Meter value={null} steps={{ done: 1, total: 4 }} label="" draw={false} />)
    expect(h).toContain('role="img"')
    expect(h).toContain('aria-label="Step 2 of 4"')
    expect(h).toContain('is-done')
    expect(h).toContain('is-now motion-pulse')
  })
})

describe('RankedBars', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ key: `k${i}`, name: `Name ${i}`, value: `$${10 - i}.00`, share: (10 - i) / 10 }))
  it('is a list, shows eight and offers Show 2 more', () => {
    const h = html(<RankedBars rows={rows} draw={false} />)
    expect(h).toContain('<ul')
    expect(h.match(/<li/g)?.length).toBe(8)
    expect(h).toContain('Show 2 more')
    expect(h).toContain('the largest')
    expect(h).toContain('90% of the largest')
  })
  it('unknown is worded, hatched and has no fill, never $0', () => {
    const h = html(<RankedBars rows={[{ key: 'a', name: 'Alpha', value: '', share: 0.7, state: 'unknown' }]} draw />)
    expect(h).toContain('Not priced')
    expect(h).toContain('is-unknown')
    expect(h).not.toContain('chart-rank-fill')
    expect(h).not.toContain('$0')
  })
  it('partial is striped and said as a lower bound', () => {
    const h = html(<RankedBars rows={[{ key: 'a', name: 'Alpha', value: '$0.84+', share: 1, state: 'partial' }]} draw={false} />)
    expect(h).toContain('chart-stripe')
    expect(h).toContain('lower bound')
  })
  it('a pressable row is one native button; a series row has a swatch', () => {
    const h = html(<RankedBars rows={[{ key: 'a', name: 'Alpha', value: '$1', share: 1, series: 1, onPress: () => {} }]} draw={false} />)
    expect(h).toContain('<button')
    expect(h).toContain('var(--chart-s2)')
  })
  it('shows the empty line, or nothing', () => {
    expect(html(<RankedBars rows={[]} draw={false} empty="No spend yet" />)).toContain('No spend yet')
    expect(html(<RankedBars rows={[]} draw={false} />)).toBe('')
  })
})

describe('OutcomeStrip', () => {
  it('is an image with the given label and shaped marks', () => {
    const h = html(<OutcomeStrip marks={['done', 'failed', 'stopped', 'running']} more={3} label="Last 4 runs: 1 finished" />)
    expect(h).toContain('role="img"')
    expect(h).toContain('aria-label="Last 4 runs: 1 finished"')
    expect(h).toContain('is-failed')
    expect(h).toContain('is-stopped')
    expect(h).toContain('is-working motion-pulse')
    expect(h).toContain('+3')
  })
  it('draws nothing when empty', () => {
    expect(html(<OutcomeStrip marks={[]} label="x" />)).toBe('')
  })
})

describe('HeroTile', () => {
  const base = { label: 'Estimated cost', periodWord: 'this month', variant: 'card' as const, ...motion }
  it('known: figure, change line, meter', () => {
    const h = html(<HeroTile {...base} cost={known} delta={{ dir: 'down', text: '$9.40 less than the same days last month' }} meter={{ value: 0.24, text: '24% of your $300 monthly limit' }} pace="On pace for $222" />)
    expect(h).toContain('<h2')
    expect(h).toContain('$71.60')
    expect(h).toContain('is-down')
    expect(h).toContain('role="meter"')
    expect(h).toContain('On pace for $222')
  })
  it('lower bound says At least for a screen reader and has no change line', () => {
    const h = html(<HeroTile {...base} cost={partial} delta={{ dir: 'up', text: 'more' }} />)
    expect(h).toContain('At least $0.840')
    expect(h).toContain('$0.840+')
    expect(h).not.toContain('chart-delta')
  })
  it('not priced hides the meter, never shows $0 and keeps the caller words', () => {
    const h = html(<HeroTile {...base} variant="tile" cost={unknown} delta={{ dir: 'up', text: 'Not compared with last month' }} meter={{ value: 0.5, text: 'half' }} />)
    expect(h).toContain('Not priced')
    expect(h).not.toContain('$0')
    expect(h).not.toContain('role="meter"')
    expect(h).toContain('Not compared with last month')
    expect(h).not.toContain('is-up')
  })
  it('nothing spent reads in words', () => {
    expect(html(<HeroTile {...base} cost={none} />)).toContain('Nothing spent')
  })
})
