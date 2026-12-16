// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ACTIVITY_ICONS, ActivityIcon, activityIcon } from './ActivityIcon'

describe('ActivityIcon', () => {
  it('maps the twelve kinds of SPEC 6a and sends unknown kinds to Run', () => {
    expect(Object.keys(ACTIVITY_ICONS).sort()).toEqual(['decision', 'edit', 'handoff', 'merge', 'read', 'run', 'search', 'service', 'skill', 'step', 'watching', 'web'])
    expect(activityIcon('mystery')).toBe(ACTIVITY_ICONS.run)
    expect(new Set(Object.values(ACTIVITY_ICONS)).size).toBe(12)
  })
  it('is a decorative tile with the hue; failed and bare are classes', () => {
    const html = renderToStaticMarkup(<ActivityIcon kind="edit" hue="#7c5cff" failed />)
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('ui-ico is-failed')
    expect(html).toContain('--hue:#7c5cff')
    expect(html).toContain('data-kind="edit"')
    expect(renderToStaticMarkup(<ActivityIcon kind="read" bare />)).toContain('ui-ico is-bare')
  })
})
