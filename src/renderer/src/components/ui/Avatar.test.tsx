// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Avatar, avatarInitials } from './Avatar'

describe('Avatar', () => {
  it('is decorative and carries the hue as a variable', () => {
    const html = renderToStaticMarkup(<Avatar initials="OR" hue="var(--project-3)" />)
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('--hue:var(--project-3)')
    expect(html).toContain('class="ui-avatar"')
    expect(html).not.toContain('data-size')
  })
  it('kind, size and done change classes and data', () => {
    const html = renderToStaticMarkup(<Avatar initials="PR" kind="project" size={36} done />)
    expect(html).toContain('ui-avatar is-project is-done')
    expect(html).toContain('data-size="36"')
  })
  it('initials are text and come from names', () => {
    expect(renderToStaticMarkup(<Avatar initials="<x>" />)).toContain('&lt;x&gt;')
    expect(avatarInitials('Code Reviewer')).toBe('CR')
    expect(avatarInitials('orchestrator')).toBe('OR')
    expect(avatarInitials('  ')).toBe('')
    expect(avatarInitials('api-tester')).toBe('AT')
  })
})
