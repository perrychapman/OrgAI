import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Field, fieldIds } from './Field'
import { Input, inputClass } from './Input'
import { Textarea } from './Textarea'
import { Select } from './Select'
import { SearchField } from './SearchField'

describe('fieldIds', () => {
  it('lists only the hint and error that exist', () => {
    expect(fieldIds('f').describedBy).toBeUndefined()
    expect(fieldIds('f', 'h').describedBy).toBe('f-hint')
    expect(fieldIds('f', undefined, 'e').describedBy).toBe('f-error')
    expect(fieldIds('f', 'h', 'e').describedBy).toBe('f-hint f-error')
  })
})

describe('Field', () => {
  it('wires the label to the control and the hint to aria-describedby', () => {
    const html = renderToStaticMarkup(
      <Field label="Name" hint="Shown in the sidebar">
        <Input value="" onChange={() => undefined} />
      </Field>
    )
    const id = /<label class="ui-label" for="([^"]+)"/.exec(html)?.[1]
    expect(id).toBeTruthy()
    expect(html).toContain(`id="${id}"`)
    const hintId = /<span id="([^"]+)" class="ui-hint"/.exec(html)?.[1]
    expect(hintId).toBeTruthy()
    expect(html).toContain(`aria-describedby="${hintId}"`)
    expect(html).not.toContain('aria-invalid')
  })

  it('an error marks the control invalid and is described', () => {
    const html = renderToStaticMarkup(
      <Field label="Port" error="Use 1 to 65535">
        <Input value="0" onChange={() => undefined} />
      </Field>
    )
    expect(html).toContain('aria-invalid="true"')
    expect(html).toContain('class="ui-error"')
    const errId = /<span id="([^"]+)" class="ui-error"/.exec(html)?.[1]
    expect(html).toContain(`aria-describedby="${errId}"`)
  })

  it('keeps a child id and uses it for the label', () => {
    const html = renderToStaticMarkup(
      <Field label="Cwd">
        <Input id="mine" value="" onChange={() => undefined} />
      </Field>
    )
    expect(html).toContain('for="mine"')
    expect(html).toContain('id="mine"')
  })

  it('a function child receives the ids to spread', () => {
    const html = renderToStaticMarkup(
      <Field label="Mode" hint="Pick one">
        {(p) => <Select {...p} value="a" onChange={() => undefined} options={[{ value: 'a', label: 'A' }]} />}
      </Field>
    )
    const id = /for="([^"]+)"/.exec(html)?.[1]
    expect(html).toContain(`<select id="${id}"`)
    expect(html).toContain('aria-describedby=')
  })

  it('the label and hint are plain text', () => {
    const html = renderToStaticMarkup(
      <Field label={'<b>x</b>'} hint={'<i>y</i>'}>
        <Input value="" onChange={() => undefined} />
      </Field>
    )
    expect(html).toContain('&lt;b&gt;x')
    expect(html).not.toContain('<b>x')
  })
})

describe('Input, Textarea, Select', () => {
  it('keeps mono and invalid classes and aria-invalid', () => {
    expect(inputClass({})).toBe('input')
    expect(inputClass({ mono: true, invalid: true })).toBe('input mono is-invalid')
    const html = renderToStaticMarkup(<Input value="" onChange={() => undefined} invalid mono />)
    expect(html).toContain('class="input mono is-invalid"')
    expect(html).toContain('aria-invalid="true"')
  })

  it('the title variant has no field chrome class set and sizes sm', () => {
    expect(inputClass({ variant: 'title' })).toBe('input is-title')
    expect(inputClass({ variant: 'title', size: 'sm' })).toBe('input is-title size-sm')
    expect(inputClass({ variant: 'field', size: 'sm' })).toBe('input')
    expect(renderToStaticMarkup(<Input variant="title" aria-label="Project name" value="x" onChange={() => undefined} />)).toContain('class="input is-title"')
  })

  it('an aria-invalid passed by Field survives', () => {
    expect(renderToStaticMarkup(<Input value="" aria-invalid="true" onChange={() => undefined} />)).toContain('aria-invalid="true"')
    expect(renderToStaticMarkup(<Textarea value="" aria-invalid onChange={() => undefined} />)).toContain('aria-invalid="true"')
    expect(renderToStaticMarkup(<Select value="a" aria-invalid options={[{ value: 'a', label: 'A' }]} onChange={() => undefined} />)).toContain('aria-invalid="true"')
  })

  it('Textarea keeps its class and rows; Select keeps label and describedBy', () => {
    const t = renderToStaticMarkup(<Textarea value="" mono invalid onChange={() => undefined} />)
    expect(t).toContain('class="textarea mono is-invalid"')
    expect(t).toContain('rows="3"')
    const s = renderToStaticMarkup(<Select value="a" label="Mode" describedBy="d" options={[{ value: 'a', label: 'A' }]} onChange={() => undefined} />)
    expect(s).toContain('class="select"')
    expect(s).toContain('aria-label="Mode"')
    expect(s).toContain('aria-describedby="d"')
  })
})

describe('SearchField', () => {
  it('is a search input with an accessible name and a decorative icon', () => {
    const html = renderToStaticMarkup(<SearchField value="" onChange={() => undefined} label="Search files" />)
    expect(html).toContain('class="ui-search"')
    expect(html).toContain('type="search"')
    expect(html).toContain('aria-label="Search files"')
    expect(html).toContain('aria-hidden="true"')
  })

  it('shows the placeholder as a hint, defaulting to the label', () => {
    expect(renderToStaticMarkup(<SearchField value="" onChange={() => undefined} label="Search" placeholder="Find a file" />)).toContain('placeholder="Find a file"')
    expect(renderToStaticMarkup(<SearchField value="" onChange={() => undefined} label="Search" testId="s" />)).toContain('placeholder="Search"')
  })
})
