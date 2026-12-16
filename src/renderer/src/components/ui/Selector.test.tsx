import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Cpu } from 'lucide-react'
import { typeAheadIndex } from '../../lib/contextMenu'
import { Selector, SelectorMenu, selectorPlacement, selectorTriggerClass, selectorTriggerName } from './Selector'
import { SettingsBar, settingsBarClass } from './SettingsBar'
import { Sentence, SentenceButton, sentenceButtonClass, sentenceButtonName } from './SentenceButton'
import { filterGroups, flattenGroups, initialOptionIndex, isRepeatActivation, labelFor, rovingTabStop, selectorKeyAction, triggerValue, typeAheadLabels } from './selectorNav'
import type { SelectorGroup } from './selectorNav'

const groups: SelectorGroup[] = [
  {
    label: 'Anthropic',
    options: [
      { value: 'opus', label: 'Opus', description: 'Hardest problems' },
      { value: 'sonnet', label: 'Sonnet', description: 'Everyday work' }
    ]
  },
  { options: [{ value: 'local', label: 'Local model', disabled: true }] }
]

describe('selectorNav: filtering', () => {
  it('returns every group for an empty query', () => {
    expect(filterGroups(groups, '  ')).toEqual(groups)
  })
  it('matches label, description and value, case-insensitively, all words', () => {
    expect(flattenGroups(filterGroups(groups, 'SON')).map((o) => o.value)).toEqual(['sonnet'])
    expect(flattenGroups(filterGroups(groups, 'hardest')).map((o) => o.value)).toEqual(['opus'])
    expect(flattenGroups(filterGroups(groups, 'everyday sonnet')).map((o) => o.value)).toEqual(['sonnet'])
    expect(flattenGroups(filterGroups(groups, 'everyday opus'))).toEqual([])
  })
  it('drops groups that end up empty', () => {
    expect(filterGroups(groups, 'local').map((g) => g.label)).toEqual([undefined])
    expect(filterGroups(groups, 'zzz')).toEqual([])
  })
  it('does not mutate the input', () => {
    const copy = JSON.parse(JSON.stringify(groups))
    filterGroups(groups, 'opus')
    expect(groups).toEqual(copy)
  })
  it('finds labels and the trigger value', () => {
    expect(labelFor(groups, 'sonnet')).toBe('Sonnet')
    expect(labelFor(groups, 'nope')).toBeUndefined()
    expect(triggerValue(groups, 'opus')).toBe('Opus')
    expect(triggerValue(groups, 'opus', 'Opus 5.5')).toBe('Opus 5.5')
    expect(triggerValue(groups, 'raw-id', undefined, 'Choose')).toBe('Choose')
  })
  it('the initial option is the chosen one, else the first enabled', () => {
    const flat = flattenGroups(groups)
    expect(initialOptionIndex(flat, 'sonnet')).toBe(1)
    expect(initialOptionIndex(flat, 'zzz')).toBe(0)
    expect(initialOptionIndex(flat, 'local')).toBe(0)
    expect(initialOptionIndex([], 'a')).toBe(-1)
  })
})

describe('selectorNav: keys', () => {
  const d = [false, true, false]
  it('arrows move among enabled options and wrap', () => {
    expect(selectorKeyAction('ArrowDown', { in: 'option', index: 0 }, d, false)).toEqual({ type: 'focus-option', index: 2 })
    expect(selectorKeyAction('ArrowDown', { in: 'option', index: 2 }, d, false)).toEqual({ type: 'focus-option', index: 0 })
    expect(selectorKeyAction('ArrowUp', { in: 'option', index: 0 }, d, false)).toEqual({ type: 'focus-option', index: 2 })
  })
  it('Home and End jump to the first and last enabled option', () => {
    expect(selectorKeyAction('Home', { in: 'option', index: 2 }, d, false)).toEqual({ type: 'focus-option', index: 0 })
    expect(selectorKeyAction('End', { in: 'option', index: 0 }, d, false)).toEqual({ type: 'focus-option', index: 2 })
  })
  it('from the search field ArrowDown enters the list; Home, End and ArrowUp stay with the field', () => {
    expect(selectorKeyAction('ArrowDown', { in: 'search' }, d, true)).toEqual({ type: 'focus-option', index: 0 })
    expect(selectorKeyAction('Home', { in: 'search' }, d, true)).toEqual({ type: 'none' })
    expect(selectorKeyAction('End', { in: 'search' }, d, true)).toEqual({ type: 'none' })
    expect(selectorKeyAction('ArrowUp', { in: 'search' }, d, true)).toEqual({ type: 'none' })
  })
  it('ArrowUp from the first enabled option returns to the search field when there is one', () => {
    expect(selectorKeyAction('ArrowUp', { in: 'option', index: 0 }, d, true)).toEqual({ type: 'focus-search' })
    expect(selectorKeyAction('ArrowUp', { in: 'option', index: 2 }, d, true)).toEqual({ type: 'focus-option', index: 0 })
  })
  it('an empty or all-disabled list does nothing', () => {
    expect(selectorKeyAction('ArrowDown', { in: 'search' }, [], true)).toEqual({ type: 'none' })
    expect(selectorKeyAction('ArrowDown', { in: 'option', index: 0 }, [true], false)).toEqual({ type: 'none' })
  })
  it('Tab closes when nothing tabbable lies ahead; other keys are left to the platform (Enter and Space click the option, Escape light-dismisses)', () => {
    expect(selectorKeyAction('Tab', { in: 'option', index: 0 }, d, false)).toEqual({ type: 'close' })
    expect(selectorKeyAction('Tab', { in: 'option', index: 2 }, d, true, { hasTabbableAfter: false })).toEqual({ type: 'close' })
    expect(selectorKeyAction('Tab', { in: 'search' }, d, true, { shift: true, hasTabbableBefore: false })).toEqual({ type: 'close' })
    expect(selectorKeyAction('Enter', { in: 'option', index: 0 }, d, false)).toEqual({ type: 'none' })
    expect(selectorKeyAction('Escape', { in: 'option', index: 0 }, d, false)).toEqual({ type: 'none' })
  })
})

describe('selectorNav: the roving tab stop follows focus', () => {
  it('after arrowing from the chosen option (3) to option 0, option 0 is the only stop, so Tab cannot land on option 3', () => {
    expect(rovingTabStop(null, 3, 5)).toBe(3)
    expect(rovingTabStop(0, 3, 5)).toBe(0)
    // With option 0 the stop and no footer, nothing tabbable lies ahead in the body: Tab closes.
    expect(selectorKeyAction('Tab', { in: 'option', index: 0 }, [false, false, false, false, false], false, { hasTabbableAfter: false })).toEqual({ type: 'close' })
  })
  it('a stale index after filtering falls back to the initial stop', () => {
    expect(rovingTabStop(4, 0, 2)).toBe(0)
    expect(rovingTabStop(-1, 1, 2)).toBe(1)
  })
})

describe('selectorNav: Tab into the footer', () => {
  const d = [false, false]
  it('Tab from the last option moves into the footer instead of closing when a footer control follows', () => {
    expect(selectorKeyAction('Tab', { in: 'option', index: 1 }, d, false, { hasTabbableAfter: true })).toEqual({ type: 'none' })
  })
  it('Shift+Tab from the footer goes back into the menu; from the first stop it closes', () => {
    expect(selectorKeyAction('Tab', { in: 'option', index: -1 }, d, false, { shift: true, hasTabbableBefore: true })).toEqual({ type: 'none' })
    expect(selectorKeyAction('Tab', { in: 'option', index: 0 }, d, false, { shift: true, hasTabbableBefore: false })).toEqual({ type: 'close' })
  })
  it('a Tab ahead does not keep Shift+Tab open, and the reverse', () => {
    expect(selectorKeyAction('Tab', { in: 'search' }, d, true, { shift: true, hasTabbableAfter: true })).toEqual({ type: 'close' })
    expect(selectorKeyAction('Tab', { in: 'option', index: 0 }, d, true, { hasTabbableBefore: true })).toEqual({ type: 'close' })
  })
  it('type-ahead labels blank out disabled options', () => {
    expect(typeAheadLabels(flattenGroups(groups))).toEqual(['Opus', 'Sonnet', ''])
    expect(typeAheadIndex(-1, 'l', typeAheadLabels(flattenGroups(groups)))).toBe(-1)
  })
  it('a searchable menu names the group once and the inner listbox "<label> options"', () => {
    const html = renderToStaticMarkup(<SelectorMenu label="Model" groups={groups} value="opus" search={{ label: 'Search' }} onChoose={() => undefined} onClose={() => undefined} />)
    expect(html).toContain('role="listbox" aria-label="Model options"')
    expect(html).not.toContain('aria-label="Model"')
  })
  it('the empty state sits outside the listbox', () => {
    const html = renderToStaticMarkup(<SelectorMenu label="Model" groups={[]} value="" search={{ label: 'Search' }} onChoose={() => undefined} onClose={() => undefined} />)
    expect(html.indexOf('role="status"')).toBeGreaterThan(html.indexOf('</div></div>') - 1)
    expect(/role="listbox"[^>]*><\/div><div class="ui-pop-empty" role="status">/.test(html)).toBe(true)
  })
})

describe('Selector trigger', () => {
  it('shows the label, the bold value and a chevron, and is a listbox popup button', () => {
    const html = renderToStaticMarkup(<Selector label="Model" value="opus" groups={groups} onChange={() => undefined} testId="sel" />)
    expect(html).toContain('class="ui-sel"')
    expect(html).toContain('aria-haspopup="listbox"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('<span class="ui-sel-label">Model</span>')
    expect(html).toContain('<span class="ui-sel-value">Opus</span>')
    expect(html).toContain('ui-sel-chevron')
    expect(html).toContain('data-testid="sel"')
    // The visible words are the name; only the panel carries aria-label.
    const trigger = /<button[^>]*>/.exec(html)?.[0] ?? ''
    expect(trigger).not.toContain('aria-label')
  })

  it('valueLabel wins over the option label', () => {
    expect(renderToStaticMarkup(<Selector label="Model" value="opus" valueLabel="Opus 5.5" groups={groups} onChange={() => undefined} />)).toContain('>Opus 5.5<')
  })

  it('compact is 28 px with a leading icon and carries label and value in its name', () => {
    const html = renderToStaticMarkup(<Selector label="Model" value="opus" groups={groups} icon={Cpu} compact onChange={() => undefined} />)
    expect(html).toContain('class="ui-sel compact"')
    expect(html).toContain('ui-sel-icon')
    expect(html).toContain('aria-label="Model: Opus"')
    expect(html).toContain('title="Model"')
    expect(html).not.toContain('ui-sel-label')
    expect(selectorTriggerClass(true)).toBe('ui-sel compact')
    expect(selectorTriggerName('Model', 'Opus', true)).toBe('Model: Opus')
    expect(selectorTriggerName('Model', 'Opus', false)).toBeUndefined()
  })

  it('disabled disables the trigger', () => {
    expect(renderToStaticMarkup(<Selector label="Model" value="opus" groups={groups} disabled onChange={() => undefined} />)).toContain('disabled=""')
  })

  it('opens up or down and aligns start or end', () => {
    expect(selectorPlacement(false, 'start')).toBe('bottom-start')
    expect(selectorPlacement(true, 'start')).toBe('top-start')
    expect(selectorPlacement(false, 'end')).toBe('bottom-end')
    expect(selectorPlacement(true, 'end')).toBe('top-end')
  })

  it('the panel is the listbox when plain, a group with an inner listbox when it has search or a footer, a dialog with a slot', () => {
    const plain = renderToStaticMarkup(<Selector label="Model" value="opus" groups={groups} onChange={() => undefined} menuTestId="m" />)
    expect(plain).toContain('role="listbox"')
    expect(plain).toContain('class="popover-panel ui-pop"')
    const withSearch = renderToStaticMarkup(<Selector label="Model" value="opus" groups={groups} search={{ label: 'Search models' }} onChange={() => undefined} />)
    expect(withSearch).toContain('role="group"')
    expect(withSearch).toContain('aria-haspopup="listbox"')
    const slot = renderToStaticMarkup(
      <Selector label="Model" value="opus" groups={[]} onChange={() => undefined}>
        <div>custom</div>
      </Selector>
    )
    expect(slot).toContain('role="dialog"')
  })

  it('width sets the panel width variable', () => {
    expect(renderToStaticMarkup(<Selector label="Model" value="opus" groups={groups} width={340} onChange={() => undefined} />)).toContain('--ui-pop-w:340px')
  })

  it('a SettingsBar makes its selectors open upward and names the group', () => {
    expect(settingsBarClass('row', false)).toBe('ui-setbar')
    expect(settingsBarClass('dock', true)).toBe('ui-setbar dock up')
    const html = renderToStaticMarkup(
      <SettingsBar label="Run settings" variant="dock" up testId="bar">
        <Selector label="Model" value="opus" groups={groups} onChange={() => undefined} />
      </SettingsBar>
    )
    expect(html).toContain('class="ui-setbar dock up"')
    expect(html).toContain('role="group"')
    expect(html).toContain('aria-label="Run settings"')
    expect(html).toContain('data-testid="bar"')
  })
})

describe('SelectorMenu', () => {
  const render = (extra: Partial<Parameters<typeof SelectorMenu>[0]> = {}): string =>
    renderToStaticMarkup(<SelectorMenu label="Model" groups={groups} value="sonnet" onChoose={() => undefined} onClose={() => undefined} {...extra} />)

  it('renders a listbox of options with aria-selected on the chosen one and a tick', () => {
    const html = render()
    expect(html).toContain('role="listbox"')
    expect(html).toContain('aria-label="Model options"')
    expect((html.match(/role="option"/g) ?? []).length).toBe(3)
    expect((html.match(/aria-selected="true"/g) ?? []).length).toBe(1)
    expect(html).toContain('ui-opt-tick')
    expect(html).toContain('<span class="ui-opt-desc">Everyday work</span>')
  })

  it('group labels are named groups; an unlabelled group is not', () => {
    const html = render()
    expect(html).toContain('role="group" aria-label="Anthropic"')
    expect(html).toContain('class="ui-pop-g"')
  })

  it('disabled options are aria-disabled and stay out of the tab order', () => {
    const html = render()
    expect(html).toContain('aria-disabled="true"')
    // Only the chosen option is a tab stop.
    expect((html.match(/tabindex="0"/g) ?? []).length).toBe(1)
    expect(html).toContain('data-popover-focus="true"')
  })

  it('a search field comes first and the footer last', () => {
    const html = render({ search: { label: 'Search models', placeholder: 'Find a model' }, footer: 'More in settings' })
    expect(html.indexOf('type="search"')).toBeGreaterThan(-1)
    expect(html.indexOf('type="search"')).toBeLessThan(html.indexOf('role="option"'))
    expect(html.indexOf('class="ui-pop-foot"')).toBeGreaterThan(html.lastIndexOf('role="option"'))
    expect(html).toContain('aria-label="Search models"')
    expect(html).toContain('placeholder="Find a model"')
  })

  it('plain drops the inner listbox role (the panel is the listbox)', () => {
    expect(render({ plain: true })).not.toContain('role="listbox"')
  })

  it('option text and descriptions are text, never markup', () => {
    const evil: SelectorGroup[] = [{ options: [{ value: 'x', label: '<img src=x onerror=1>', description: '<b>d</b>' }] }]
    const html = render({ groups: evil, value: 'x' })
    expect(html).toContain('&lt;img')
    expect(html).toContain('&lt;b&gt;d')
    expect(html).not.toContain('<img')
  })

  it('option test ids reach the buttons', () => {
    const html = render({ groups: [{ options: [{ value: 'a', label: 'A', testId: 'opt-a' }] }], value: 'a' })
    expect(html).toContain('data-testid="opt-a"')
  })
})

describe('SentenceButton', () => {
  it('names the clause by its slot and shows only the words', () => {
    expect(sentenceButtonName('When', 'weekdays at 9')).toBe('When: weekdays at 9')
    expect(sentenceButtonName('When', '')).toBe('When')
    const html = renderToStaticMarkup(
      <SentenceButton slot="When" value="wd" groups={[{ options: [{ value: 'wd', label: 'weekdays at 9' }] }]} onChange={() => undefined} testId="when" />
    )
    expect(html).toContain('class="ui-inl"')
    expect(html).toContain('aria-label="When: weekdays at 9"')
    expect(html).toContain('>weekdays at 9</button>')
    expect(html).toContain('aria-haspopup="listbox"')
    expect(html).toContain('data-testid="when"')
  })

  it('quiet is the 20 px variant', () => {
    expect(sentenceButtonClass(true)).toBe('ui-inl quiet')
    expect(sentenceButtonClass()).toBe('ui-inl')
    expect(renderToStaticMarkup(<SentenceButton slot="Who" valueLabel="the Reviewer" quiet menu={<div>x</div>} />)).toContain('class="ui-inl quiet"')
  })

  it('a custom menu makes the panel a dialog', () => {
    expect(renderToStaticMarkup(<SentenceButton slot="Who" valueLabel="me" menu={<div>x</div>} />)).toContain('role="dialog"')
  })

  it('Sentence wraps the clauses in the sentence block', () => {
    const html = renderToStaticMarkup(<Sentence label="Schedule">Every day</Sentence>)
    expect(html).toContain('class="ui-sent"')
    expect(html).toContain('aria-label="Schedule"')
  })
})

describe('Selector: F7 additions', () => {
  it('a held Enter or Space never chooses (key repeat is eaten); a fresh press is left to the button', () => {
    expect(isRepeatActivation('Enter', true)).toBe(true)
    expect(isRepeatActivation(' ', true)).toBe(true)
    expect(isRepeatActivation('Enter', false)).toBe(false)
    expect(isRepeatActivation('ArrowDown', true)).toBe(false)
  })
  it('the trigger can carry a value test id, a state word, its own name and title, and the panel an extra class', () => {
    const html = renderToStaticMarkup(
      <Selector label="Model" value="opus" groups={groups} onChange={() => undefined} valueTestId="sel-current" note="Changed" name="Conversation model: Opus (opus)" title="opus via Anthropic" panelClassName="tall" />
    )
    expect(html).toContain('<span class="ui-sel-value" data-testid="sel-current">Opus</span>')
    expect(html).toContain('<span class="ui-sel-note">Changed</span>')
    expect(html).toContain('aria-label="Conversation model: Opus (opus)"')
    expect(html).toContain('title="opus via Anthropic"')
  })
  it('an option can lead with an icon and carry a tone; the icon is hidden from the name', () => {
    const html = renderToStaticMarkup(
      <SelectorMenu label="Permissions" groups={[{ options: [{ value: 'acceptEdits', label: 'Edit freely', icon: Cpu, tone: 'warning' }, { value: 'default', label: 'Ask' }] }]} value="default" onChoose={() => undefined} onClose={() => undefined} />
    )
    expect(html).toContain('data-tone="warning"')
    expect(html).toContain('<span class="ui-opt-icon" aria-hidden="true">')
    expect((html.match(/ui-opt-icon/g) ?? []).length).toBe(1)
  })
})
