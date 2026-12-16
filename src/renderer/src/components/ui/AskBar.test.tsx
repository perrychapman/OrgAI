// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AskBar, shouldSubmitAsk } from './AskBar'

const press = { key: 'Enter', repeat: false }

describe('AskBar', () => {
  it('names the field and puts the focus border on the box, not the field', () => {
    const html = renderToStaticMarkup(<AskBar value="hi" onChange={() => {}} onSubmit={() => {}} label="Ask the Team assistant" placeholder="Ask" action={<button>Send</button>} />)
    expect(html).toContain('class="ui-askbox"')
    expect(html).toContain('aria-label="Ask the Team assistant"')
    expect(html).toContain('<textarea')
    expect(html).toContain('>hi</textarea>')
    expect(html).toContain('<button>Send</button>')
    expect(html).not.toContain('aria-busy')
  })
  it('busy and disabled reach the field', () => {
    const html = renderToStaticMarkup(<AskBar value="" onChange={() => {}} onSubmit={() => {}} label="x" busy disabled />)
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('disabled=""')
  })
  it('Enter submits once: a held key, a composing IME, shift, empty text, disabled and busy do not', () => {
    expect(shouldSubmitAsk(press, { value: 'go' })).toBe(true)
    expect(shouldSubmitAsk({ ...press, repeat: true }, { value: 'go' })).toBe(false)
    expect(shouldSubmitAsk({ ...press, isComposing: true }, { value: 'go' })).toBe(false)
    expect(shouldSubmitAsk({ ...press, shiftKey: true }, { value: 'go' })).toBe(false)
    expect(shouldSubmitAsk(press, { value: '   ' })).toBe(false)
    expect(shouldSubmitAsk(press, { value: 'go', disabled: true })).toBe(false)
    expect(shouldSubmitAsk(press, { value: 'go', busy: true })).toBe(false)
    expect(shouldSubmitAsk({ key: 'a', repeat: false }, { value: 'go' })).toBe(false)
  })
})
