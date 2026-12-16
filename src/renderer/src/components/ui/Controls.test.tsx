import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Switch } from './Switch'
import { Checkbox } from './Checkbox'
import { SegmentedControl } from './SegmentedControl'
import { Stepper, stepValue, stepperBounds } from './Stepper'
import { ChoiceCards, costMarksLabel, swatchColor } from './ChoiceCards'
import { isRadioKey, nextRadioIndex, tabStopIndex } from './radioNav'
import { SecretField } from './SecretField'

describe('Switch', () => {
  it('is a role=switch button with aria-checked and a thumb child span', () => {
    const html = renderToStaticMarkup(<Switch checked label="Notifications" onChange={() => undefined} testId="sw" />)
    expect(html).toContain('role="switch"')
    expect(html).toContain('aria-checked="true"')
    expect(html).toContain('aria-label="Notifications"')
    expect(html).toContain('<span class="switch-thumb"></span>')
    expect(html).toContain('data-testid="sw"')
  })
})

describe('Checkbox', () => {
  it('keeps the native input, the .checkbox class and renders the description as the hint line', () => {
    const html = renderToStaticMarkup(<Checkbox checked={false} label="Run tests" description="Before every merge" onChange={() => undefined} testId="ck" />)
    expect(html).toContain('class="checkbox"')
    expect(html).toContain('type="checkbox"')
    expect(html).toContain('data-testid="ck"')
    expect(html).toContain('<span class="checkbox-desc">Before every merge</span>')
    expect(html).toContain('class="checkbox-box" aria-hidden="true"')
  })

  it('disabled marks the label and the input', () => {
    const html = renderToStaticMarkup(<Checkbox checked label="x" disabled onChange={() => undefined} />)
    expect(html).toContain('checkbox is-disabled')
    expect(html).toContain('disabled=""')
  })
})

describe('SegmentedControl', () => {
  const options = [
    { value: 'a', label: 'One' },
    { value: 'b', label: 'Two' }
  ]
  it('is a radio group with the .seg classes and the selected option marked', () => {
    const html = renderToStaticMarkup(<SegmentedControl label="View" value="b" options={options} onChange={() => undefined} />)
    expect(html).toContain('class="seg"')
    expect(html).toContain('role="radiogroup"')
    expect(html).toContain('aria-label="View"')
    expect(html).toContain('class="seg-item on"')
    expect(html).toContain('type="radio"')
  })

  it('size sm adds the compact class', () => {
    expect(renderToStaticMarkup(<SegmentedControl label="View" size="sm" value="a" options={options} onChange={() => undefined} />)).toContain('class="seg size-sm"')
  })
})

describe('Stepper', () => {
  it('is a labelled group with Decrease and Increase buttons and the value', () => {
    const html = renderToStaticMarkup(<Stepper label="Agents" value={3} min={1} max={8} onChange={() => undefined} />)
    expect(html).toContain('role="group"')
    expect(html).toContain('aria-label="Agents"')
    expect(html).toContain('aria-label="Decrease Agents"')
    expect(html).toContain('aria-label="Increase Agents"')
    expect(html).toContain('>3<')
    expect(html).not.toContain('disabled')
  })

  it('marks the bound that is reached aria-disabled (still focusable), and the value is a polite live region', () => {
    const btn = (html: string, name: string): string => html.match(new RegExp(`<button[^>]*aria-label="${name}"[^>]*>`))?.[0] ?? ''
    const atMin = renderToStaticMarkup(<Stepper label="N" value={1} min={1} max={8} onChange={() => undefined} />)
    expect(btn(atMin, 'Decrease N')).toContain('aria-disabled="true"')
    expect(btn(atMin, 'Decrease N')).not.toContain(' disabled')
    expect(btn(atMin, 'Increase N')).not.toContain('aria-disabled')
    expect(atMin).toContain('aria-live="polite"')
    const atMax = renderToStaticMarkup(<Stepper label="N" value={8} min={1} max={8} onChange={() => undefined} />)
    expect(btn(atMax, 'Increase N')).toContain('aria-disabled="true"')
  })

  it('a disabled stepper uses the real attribute on both buttons', () => {
    const html = renderToStaticMarkup(<Stepper label="N" value={4} min={1} max={8} disabled onChange={() => undefined} />)
    expect((html.match(/disabled=""/g) ?? []).length).toBe(2)
    expect(html).not.toContain('aria-disabled')
  })

  it('steps by `step` and clamps to min and max', () => {
    expect(stepValue(3, 1, { min: 1, max: 8 })).toBe(4)
    expect(stepValue(3, -1, { min: 1, max: 8, step: 2 })).toBe(1)
    expect(stepValue(2, -1, { min: 1, max: 8, step: 5 })).toBe(1)
    expect(stepValue(7, 1, { min: 1, max: 8, step: 5 })).toBe(8)
    expect(stepValue(3, 1, {})).toBe(4)
    expect(stepperBounds(1, { min: 1, max: 8 })).toEqual({ atMin: true, atMax: false })
    expect(stepperBounds(8, { min: 1, max: 8 })).toEqual({ atMin: false, atMax: true })
    expect(stepperBounds(4, {})).toEqual({ atMin: false, atMax: false })
  })
})

describe('radioNav', () => {
  it('knows its keys', () => {
    expect(isRadioKey('ArrowLeft')).toBe(true)
    expect(isRadioKey('Enter')).toBe(false)
  })
  it('arrows wrap and skip disabled options', () => {
    const d = [false, true, false, false]
    expect(nextRadioIndex(0, 'ArrowDown', d)).toBe(2)
    expect(nextRadioIndex(3, 'ArrowRight', d)).toBe(0)
    expect(nextRadioIndex(0, 'ArrowUp', d)).toBe(3)
    expect(nextRadioIndex(2, 'ArrowLeft', d)).toBe(0)
    expect(nextRadioIndex(-1, 'ArrowDown', d)).toBe(0)
    expect(nextRadioIndex(-1, 'ArrowUp', d)).toBe(3)
  })
  it('Home and End go to the first and last enabled option', () => {
    const d = [true, false, false, true]
    expect(nextRadioIndex(2, 'Home', d)).toBe(1)
    expect(nextRadioIndex(1, 'End', d)).toBe(2)
  })
  it('returns -1 when nothing is enabled or empty', () => {
    expect(nextRadioIndex(0, 'ArrowDown', [true, true])).toBe(-1)
    expect(nextRadioIndex(0, 'Home', [true])).toBe(-1)
    expect(nextRadioIndex(0, 'End', [true])).toBe(-1)
    expect(nextRadioIndex(0, 'ArrowDown', [])).toBe(-1)
  })
  it('the tab stop is the checked option, else the first enabled', () => {
    expect(tabStopIndex(2, [false, false, false])).toBe(2)
    expect(tabStopIndex(-1, [true, false, false])).toBe(1)
    expect(tabStopIndex(0, [true, false])).toBe(1)
  })
})

describe('ChoiceCards', () => {
  const options = [
    { value: 'top', label: 'Top', detail: 'claude-opus', costMarks: 4 as const, note: 'Hard problems' },
    { value: 'fast', label: 'Fast', costMarks: 1 as const },
    { value: 'off', label: 'Off', disabled: true }
  ]
  it('is a radiogroup of radios with aria-checked and one tab stop', () => {
    const html = renderToStaticMarkup(<ChoiceCards label="Model tier" value="fast" options={options} onChange={() => undefined} />)
    expect(html).toContain('role="radiogroup"')
    expect(html).toContain('aria-label="Model tier"')
    expect((html.match(/role="radio"/g) ?? []).length).toBe(3)
    expect((html.match(/aria-checked="true"/g) ?? []).length).toBe(1)
    expect((html.match(/tabindex="0"/g) ?? []).length).toBe(1)
    expect((html.match(/tabindex="-1"/g) ?? []).length).toBe(2)
    expect(html).toContain('ui-choice-detail')
    expect(html).toContain('claude-opus')
    expect(html).toContain('Hard problems')
  })

  it('draws four cost marks with a text alternative and fills the first n', () => {
    const html = renderToStaticMarkup(<ChoiceCards label="Tier" value="top" options={options} onChange={() => undefined} />)
    expect(html).toContain(`aria-label="${costMarksLabel(4)}"`)
    expect(html).toContain('aria-label="Cost 1 of 4"')
    expect((html.match(/<i class="is-on">/g) ?? []).length).toBe(5)
    expect(costMarksLabel(0)).toBe('Cost 0 of 4')
  })

  it('with nothing chosen the first enabled option is the tab stop', () => {
    const html = renderToStaticMarkup(<ChoiceCards label="Tier" value={null} options={options} onChange={() => undefined} />)
    expect(html).not.toContain('aria-checked="true"')
    expect((html.match(/tabindex="0"/g) ?? []).length).toBe(1)
  })

  it('disabled options are disabled buttons', () => {
    expect(renderToStaticMarkup(<ChoiceCards label="Tier" value="top" options={options} onChange={() => undefined} />)).toContain('disabled=""')
  })

  it('the swatch variant names each circle and sets its colour', () => {
    const html = renderToStaticMarkup(
      <ChoiceCards
        label="Colour"
        variant="swatch"
        value="blue"
        options={[
          { value: 'red', label: 'Red', color: '#e5484d' },
          { value: 'blue', label: 'Blue', color: '#3b82f6' }
        ]}
        onChange={() => undefined}
      />
    )
    expect(html).toContain('class="ui-swatches"')
    expect(html).toContain('aria-label="Red"')
    expect(html).toContain('aria-label="Blue"')
    expect(html).toContain('--swatch:#e5484d')
    expect(html).toContain('class="ui-swatch"')
    expect((html.match(/aria-checked="true"/g) ?? []).length).toBe(1)
  })

  it('swatchColor accepts only hex colours and var(--token)', () => {
    expect(swatchColor('#abc')).toBe('#abc')
    expect(swatchColor('#aabbcc')).toBe('#aabbcc')
    expect(swatchColor('#aabbccdd')).toBe('#aabbccdd')
    expect(swatchColor('var(--accent)')).toBe('var(--accent)')
    for (const bad of ['red', 'url(http://x)', 'rgb(1,2,3)', '#abcd', '#ggg', 'var(--a); x: y', 'var(--a, red)', '']) expect(swatchColor(bad)).toBeUndefined()
    const html = renderToStaticMarkup(
      <ChoiceCards label="C" variant="swatch" value="a" options={[{ value: 'a', label: 'A', color: 'url(http://evil)' }]} onChange={() => undefined} />
    )
    expect(html).not.toContain('--swatch')
  })

  it('option labels render as text', () => {
    const html = renderToStaticMarkup(<ChoiceCards label="x" value="a" options={[{ value: 'a', label: '<script>1</script>' }]} onChange={() => undefined} />)
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })
})

describe('SecretField', () => {
  it('shows Set as a static chip, not a button', () => {
    const html = renderToStaticMarkup(<SecretField name="API key" state="set" onSave={() => undefined} />)
    expect(html).toContain('<span class="ui-chip tone-neutral"')
    expect(html).toContain('Set')
    expect(html).toContain('data-testid="secret-field"')
  })
  it('shows Not set as a static chip', () => {
    const html = renderToStaticMarkup(<SecretField name="API key" state="notSet" onSave={() => undefined} />)
    expect(html).toContain('Not set')
    expect(html).toContain('type="password"')
  })
})
