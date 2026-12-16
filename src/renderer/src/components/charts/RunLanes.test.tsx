import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LaneKey } from './LaneKey'
import { RunLanes } from './RunLanes'

const lanes = [
  { key: 'l', name: 'Lead', mark: { initials: 'OR', hue: 8 as const }, bars: [{ from: 0, to: 0.06, kind: 'lead' as const }, { from: 0.06, to: 0.88, kind: 'wait' as const }] },
  { key: 'r1', name: 'Report 1', mark: { initials: 'IM', hue: 1 as const }, bars: [{ from: 0.07, to: 0.46, kind: 'report' as const }], pins: [{ n: 1, at: 0.07 }] },
  { key: 'r3', name: 'Report 3', mark: { initials: 'TE', hue: 6 as const }, bars: [{ from: 0.75, to: 0.87, kind: 'none' as const }], pins: [{ n: 3, at: 0.81 }] }
]

describe('RunLanes markup', () => {
  const html = renderToStaticMarkup(
    <RunLanes
      lanes={lanes}
      axis={[
        { at: 0, label: '0' },
        { at: 0.33, label: '3m' },
        { at: 1, label: '9m' }
      ]}
      legend={['lead', 'report', 'wait', 'none']}
      ariaLabel="Timeline of a typical 9 minute run."
      draw
      testId="lanes"
    />
  )

  it('is one image with the sentence', () => {
    expect(html).toContain('role="img"')
    expect(html).toContain('aria-label="Timeline of a typical 9 minute run."')
    expect(html).toContain('data-testid="lanes"')
    expect(html).toContain('chart-lanes is-draw')
  })

  it('draws a mark with the agent\'s project hue and a name per lane', () => {
    expect(html.match(/class="chart-mark"/g)).toHaveLength(3)
    expect(html).toContain('--hue:var(--project-8)')
    expect(html).toContain('>Report 3<')
  })

  it('draws bars by kind with their place, glass or hatch or line', () => {
    expect(html).toContain('chart-lane-bar is-lead chart-glass')
    expect(html).toContain('chart-lane-bar is-report chart-glass')
    expect(html).toContain('chart-lane-bar is-wait"')
    expect(html).toContain('chart-lane-bar is-none chart-hatch')
    expect(html).toContain('--l:7%;--w:39%')
  })

  it('pins the numbers on the lanes and puts the ticks under them', () => {
    expect(html.match(/class="chart-num"/g)).toHaveLength(2)
    expect(html).toContain('--l:81%')
    expect(html).toContain('--at:0.33')
    expect(html).toContain('>9m<')
  })

  it('has a legend under the picture with the line and the hatch', () => {
    expect(html).toContain('Lane legend')
    expect(html).toContain('chart-sw is-line')
    expect(html).toContain('chart-sw is-hatch')
    expect(html).toContain('Returned nothing')
    // The legend sits outside the image role.
    expect(html.indexOf('chart-legend')).toBeGreaterThan(html.indexOf('chart-lane-axis'))
  })
})

describe('LaneKey markup', () => {
  const html = renderToStaticMarkup(
    <LaneKey
      testId="key"
      lines={[
        { key: 'a', pin: 1, value: '2s', name: 'Time to first report.', text: 'The lead hands work on almost at once.' },
        { key: 'd', pin: 4, value: '$0.63', name: 'Median run.', text: 'Half of runs cost less.', children: <i data-extra /> }
      ]}
    />
  )
  it('writes pin, value, bold name and sentence per line, and keeps a child under a line', () => {
    expect(html).toContain('data-testid="key"')
    expect(html.match(/<li/g)).toHaveLength(2)
    expect(html).toContain('<span class="chart-num">1</span>')
    expect(html).toContain('chart-key-value">$0.63<')
    expect(html).toContain('<strong>Median run.</strong> Half of runs cost less.')
    expect(html).toContain('chart-key-extra"><i data-extra')
  })
})
