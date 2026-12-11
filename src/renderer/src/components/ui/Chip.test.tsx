import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Check } from 'lucide-react'
import { Chip, chipClass } from './Chip'
import { Badge, badgeClass, isCountContent } from './Badge'

describe('Chip', () => {
  it('is a button with aria-pressed when it carries a selection', () => {
    const html = renderToStaticMarkup(<Chip selected>Running</Chip>)
    expect(html).toContain('<button')
    expect(html).toContain('type="button"')
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('is-selected')
  })

  it('leaves aria-pressed off when selected is not given', () => {
    const html = renderToStaticMarkup(<Chip>Suggestion</Chip>)
    expect(html).not.toContain('aria-pressed')
  })

  it('as span renders a static tag: no button, no aria-pressed', () => {
    const html = renderToStaticMarkup(<Chip as="span" selected tone="accent">Set</Chip>)
    expect(html).toContain('<span class="ui-chip tone-accent is-selected"')
    expect(html).not.toContain('<button')
    expect(html).not.toContain('aria-pressed')
  })

  it('has the kit tones and keeps warning as an alias of needs', () => {
    for (const tone of ['neutral', 'accent', 'working', 'needs', 'warning', 'warn-small', 'dashed'] as const) {
      expect(chipClass(tone)).toContain(`tone-${tone}`)
    }
    expect(chipClass('needs', false, 'x')).toBe('ui-chip tone-needs x')
  })

  it('renders the count after the label as text, and a leading icon', () => {
    const html = renderToStaticMarkup(<Chip count={3} icon={Check}>Open</Chip>)
    expect(html).toContain('<span class="ui-chip-label">Open</span>')
    expect(html).toContain('ui-chip-count')
    expect(html).toContain('>3<')
    expect(html).toContain('aria-hidden="true"')
  })

  it('keeps data-testid and disabled on the button', () => {
    const html = renderToStaticMarkup(<Chip disabled data-testid="c">Go</Chip>)
    expect(html).toContain('data-testid="c"')
    expect(html).toContain('disabled=""')
  })

  it('renders label text as text, never markup', () => {
    const html = renderToStaticMarkup(<Chip as="span">{'<img src=x onerror=1>'}</Chip>)
    expect(html).toContain('&lt;img')
    expect(html).not.toContain('<img')
  })
})

describe('Badge as the count', () => {
  it('a number renders in the count shape', () => {
    expect(isCountContent(7)).toBe(true)
    expect(isCountContent('12+')).toBe(true)
    expect(isCountContent('Agent')).toBe(false)
    expect(isCountContent(<b>1</b>)).toBe(false)
    const html = renderToStaticMarkup(<Badge>{4}</Badge>)
    expect(html).toContain('class="badge is-count tone-neutral"')
  })

  it('words keep the soft badge shape with the old tones', () => {
    for (const tone of ['neutral', 'accent', 'success', 'attention', 'info', 'warning', 'danger', 'working', 'needs'] as const) {
      expect(badgeClass(tone, false)).toBe(`badge tone-${tone}`)
    }
    const html = renderToStaticMarkup(<Badge tone="success">Done</Badge>)
    expect(html).toContain('class="badge tone-success"')
    expect(html).not.toContain('is-count')
  })

  it('needs is the amber count', () => {
    expect(renderToStaticMarkup(<Badge tone="needs">2</Badge>)).toContain('badge is-count tone-needs')
  })

  it('a badge with an icon is a word badge even for a number', () => {
    expect(renderToStaticMarkup(<Badge icon={Check}>3</Badge>)).not.toContain('is-count')
  })

  it('ping sets data-ping, and testId and title stay', () => {
    const html = renderToStaticMarkup(<Badge ping testId="n" title="3 waiting">3</Badge>)
    expect(html).toContain('data-ping=""')
    expect(html).toContain('data-testid="n"')
    expect(html).toContain('title="3 waiting"')
    expect(renderToStaticMarkup(<Badge>3</Badge>)).not.toContain('data-ping')
  })
})
