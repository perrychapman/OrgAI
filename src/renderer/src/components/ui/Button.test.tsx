import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Plus } from 'lucide-react'
import { Button, buttonClass } from './Button'
import { IconButton, iconButtonClass } from './IconButton'
import { CopyButton } from './CopyButton'

describe('Button', () => {
  it('keeps the .btn class names the e2e scripts select', () => {
    expect(buttonClass()).toBe('btn')
    expect(buttonClass('primary')).toBe('btn primary')
    expect(buttonClass('ghost', 'sm')).toBe('btn ghost sm')
    expect(buttonClass('danger')).toBe('btn danger')
    expect(buttonClass('secondary', 'md', 'extra')).toBe('btn extra')
  })

  it('has a link variant: a button, not an anchor', () => {
    const html = renderToStaticMarkup(<Button variant="link">Learn more</Button>)
    expect(html).toContain('class="btn link"')
    expect(html).toContain('<button')
    expect(html).not.toContain('<a ')
    expect(html).toContain('type="button"')
  })

  it('renders primary and sm together', () => {
    expect(renderToStaticMarkup(<Button variant="primary" size="sm">Save</Button>)).toContain('class="btn primary sm"')
  })

  it('loading disables, keeps the label and sets aria-busy', () => {
    const html = renderToStaticMarkup(<Button loading>Saving</Button>)
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('disabled=""')
    expect(html).toContain('Saving')
    expect(html).toContain('class="spin"')
  })

  it('inert stays focusable: aria-disabled, no disabled attribute', () => {
    const html = renderToStaticMarkup(<Button inert ariaDescribedBy="why">Go</Button>)
    expect(html).toContain('aria-disabled="true"')
    expect(html).not.toContain('disabled=""')
    expect(html).toContain('aria-describedby="why"')
  })

  it('pressed sets aria-pressed and autoFocusDialog sets data-autofocus', () => {
    const html = renderToStaticMarkup(<Button pressed autoFocusDialog testId="b">Toggle</Button>)
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('data-autofocus=""')
    expect(html).toContain('data-testid="b"')
  })

  it('draws a leading icon through Icon (decorative)', () => {
    const html = renderToStaticMarkup(<Button icon={Plus}>Add</Button>)
    expect(html).toContain('aria-hidden="true"')
  })
})

describe('IconButton', () => {
  it('names the button and the tooltip from the label', () => {
    const html = renderToStaticMarkup(<IconButton icon={Plus} label="Add item" />)
    expect(html).toContain('aria-label="Add item"')
    expect(html).toContain('title="Add item"')
  })

  it('has sm (28) and md (32) sizes and a primary variant', () => {
    expect(iconButtonClass('sm')).toBe('icon-btn size-sm')
    expect(iconButtonClass('md')).toBe('icon-btn size-md')
    expect(iconButtonClass('sm', 'primary')).toBe('icon-btn size-sm primary')
    expect(iconButtonClass('md', 'ghost', true)).toBe('icon-btn size-md spin')
    expect(renderToStaticMarkup(<IconButton icon={Plus} label="Send" variant="primary" size="sm" />)).toContain('class="icon-btn size-sm primary"')
  })

  it('keeps expanded and controls for disclosure toggles', () => {
    const html = renderToStaticMarkup(<IconButton icon={Plus} label="More" expanded controls="panel" />)
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-controls="panel"')
  })
})

describe('CopyButton', () => {
  it('is a small icon button named Copy', () => {
    const html = renderToStaticMarkup(<CopyButton text="x" />)
    expect(html).toContain('class="icon-btn size-sm"')
    expect(html).toContain('aria-label="Copy"')
  })
})
