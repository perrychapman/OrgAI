// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Status, StatusDot, STATUS_WORDS, dotMotion, type StatusState } from './Status'
import { ConnectionStatusBadge } from './ConnectionStatusBadge'

const STATES: StatusState[] = ['working', 'needs', 'done', 'failed', 'idle', 'paused', 'stopped']

describe('Status', () => {
  it('shows the default word of every state next to a decorative dot', () => {
    for (const s of STATES) {
      const html = renderToStaticMarkup(<Status state={s} />)
      expect(html).toContain(STATUS_WORDS[s])
      expect(html).toContain(`ui-status is-${s}`)
      expect(html).toContain('aria-hidden="true"')
    }
    expect(STATUS_WORDS).toMatchObject({ working: 'Running', needs: 'Needs you', done: 'Finished', failed: 'Failed', idle: 'Idle', paused: 'Paused', stopped: 'Stopped' })
  })
  it('children replace the word', () => {
    expect(renderToStaticMarkup(<Status state="working">Reviewing</Status>)).toContain('Reviewing')
  })
  it('only working pulses and only needs breathes, through the shared motion classes', () => {
    expect(dotMotion('working')).toBe('motion-pulse')
    expect(dotMotion('needs')).toBe('motion-breathe')
    for (const s of STATES.filter((x) => x !== 'working' && x !== 'needs')) expect(dotMotion(s)).toBe('')
    expect(renderToStaticMarkup(<Status state="working" />)).toContain('ui-dot is-working motion-pulse')
    expect(renderToStaticMarkup(<Status state="needs" />)).toContain('ui-dot is-needs motion-breathe')
    expect(renderToStaticMarkup(<Status state="done" />)).not.toContain('motion-')
  })
  it('the motion classes are stopped by Pause motion and both reduced-motion switches', () => {
    const motion = readFileSync(resolve(__dirname, '../../styles/motion.css'), 'utf8').replace(/\r\n/g, '\n')
    expect(motion).toContain('[data-motion-paused] :is(.motion-pulse, .motion-breathe')
    expect(motion).toContain('@media (prefers-reduced-motion: reduce) {\n  :is(.motion-pulse, .motion-breathe')
    expect(motion).toContain(":root[data-reduce-motion='on'] :is(.motion-pulse, .motion-breathe")
    const status = readFileSync(resolve(__dirname, '../../styles/kit/status.css'), 'utf8')
    expect(status).not.toContain('animation:')
  })
  it('StatusDot is decorative unless labelled; size 6 is small', () => {
    expect(renderToStaticMarkup(<StatusDot state="idle" />)).toContain('aria-hidden="true"')
    const l = renderToStaticMarkup(<StatusDot state="needs" label="Needs you" size={6} />)
    expect(l).toContain('role="img"')
    expect(l).toContain('aria-label="Needs you"')
    expect(l).toContain('is-sm')
    expect(l).not.toContain('aria-hidden')
  })
  it('ConnectionStatusBadge keeps its words and test id on Status', () => {
    const html = renderToStaticMarkup(<ConnectionStatusBadge state="connected" testId="c" />)
    expect(html).toContain('data-testid="c"')
    expect(html).toContain('Connected')
    expect(html).toContain('is-done')
    expect(renderToStaticMarkup(<ConnectionStatusBadge state="error" />)).toContain('Error')
    expect(renderToStaticMarkup(<ConnectionStatusBadge state="disconnected" />)).toContain('Not connected')
    expect(renderToStaticMarkup(<ConnectionStatusBadge state="connecting" />)).toContain('motion-pulse')
  })
})
