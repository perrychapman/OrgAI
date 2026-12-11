import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Dialog, dialogClass } from './Dialog'
import { Popover } from './Popover'
import { ariaKeyShortcuts, ContextMenu, menuItems } from './ContextMenu'
import type { ContextMenuControl, MenuEntry } from './ContextMenu'

describe('Dialog', () => {
  it('has the five sizes and keeps the old names working', () => {
    for (const s of ['sm', 'md', 'lg', 'modal', 'wide'] as const) expect(dialogClass(s)).toBe(`dialog size-${s}`)
    expect(dialogClass()).toBe('dialog size-md')
  })

  it('renders the head, body and foot inside the native dialog', () => {
    const html = renderToStaticMarkup(
      <Dialog open onClose={() => undefined} title="Delete branch" description="This cannot be undone" size="sm" footer={<button>Go</button>} testId="d">
        <p>Body</p>
      </Dialog>
    )
    expect(html).toContain('<dialog')
    expect(html).toContain('class="dialog size-sm"')
    expect(html).toContain('aria-labelledby=')
    expect(html).toContain('class="dialog-head"')
    expect(html).toContain('class="dialog-body"')
    expect(html).toContain('class="dialog-foot"')
    expect(html).toContain('data-testid="d"')
    expect(html).not.toContain('dialog-split')
  })

  it('the nav landmark is named "Sections" by default', () => {
    const html = renderToStaticMarkup(
      <Dialog open onClose={() => undefined} title="Settings" nav={<button>General</button>}>
        body
      </Dialog>
    )
    expect(html).toContain('<nav class="dialog-nav" aria-label="Sections">')
  })

  it('a nav makes the two-column modal with a named nav landmark', () => {
    const html = renderToStaticMarkup(
      <Dialog open onClose={() => undefined} title="Settings" size="wide" nav={<button>General</button>} navLabel="Sections">
        <p>Main</p>
      </Dialog>
    )
    expect(html).toContain('class="dialog size-wide"')
    expect(html).toContain('class="dialog-split"')
    expect(html).toContain('<nav class="dialog-nav" aria-label="Sections">')
    expect(html.indexOf('dialog-nav')).toBeLessThan(html.indexOf('class="dialog-body"'))
  })

  it('renders nothing inside while closed (children mount only while open)', () => {
    const html = renderToStaticMarkup(
      <Dialog open={false} onClose={() => undefined} title="T">
        <p>Body</p>
      </Dialog>
    )
    expect(html).not.toContain('dialog-panel')
  })
})

describe('Popover', () => {
  it('keeps the native popover wiring and an aria-haspopup from its role', () => {
    const html = renderToStaticMarkup(
      <Popover trigger="Open" label="Things" role="menu">
        <div>x</div>
      </Popover>
    )
    expect(html.toLowerCase()).toContain('popovertarget')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('popover="auto"')
    expect(html).toContain('class="popover-panel"')
  })

  it('hasPopup overrides the trigger popup type, false drops it, and the group role has none by default', () => {
    const over = renderToStaticMarkup(
      <Popover trigger="Open" label="L" role="group" hasPopup="listbox">
        <div />
      </Popover>
    )
    expect(over).toContain('aria-haspopup="listbox"')
    const none = renderToStaticMarkup(
      <Popover trigger="Open" label="L" role="dialog" hasPopup={false}>
        <div />
      </Popover>
    )
    expect(none).not.toContain('aria-haspopup')
    const group = renderToStaticMarkup(
      <Popover trigger="Open" label="L" role="group">
        <div />
      </Popover>
    )
    expect(group).not.toContain('aria-haspopup')
  })

  it('triggerDisabled disables the trigger and panelStyle reaches the panel', () => {
    const html = renderToStaticMarkup(
      <Popover trigger="Open" label="L" triggerDisabled panelStyle={{ ['--ui-pop-w' as string]: '320px' }}>
        <div />
      </Popover>
    )
    expect(html).toContain('disabled=""')
    expect(html).toContain('--ui-pop-w:320px')
  })
})

describe('ContextMenu rendering', () => {
  const fake = {
    state: { target: 1, invoker: null, placement: { kind: 'point', x: 0, y: 0 }, seq: 1 },
    close: () => undefined,
    fallback: () => null,
    dismissed: { el: null, at: 0 }
  } as unknown as ContextMenuControl<number>
  const items: MenuEntry[] = [
    { id: 'o', label: 'Open', onSelect: () => undefined },
    'separator',
    { heading: 'Share' },
    { id: 'c', label: 'Copy link', shortcut: 'Ctrl+K', onSelect: () => undefined },
    { id: 'm', label: 'Mail', onSelect: () => undefined },
    { heading: 'Danger' },
    { id: 'd', label: 'Delete', destructive: true, onSelect: () => undefined }
  ]
  const html = renderToStaticMarkup(<ContextMenu control={fake} label="Actions" items={() => items} testId="m" />)
  it('items after a heading sit in a group labelled by that heading, in one flat order', () => {
    const groups = [...html.matchAll(/<div role="group" aria-labelledby="([^"]+)"[^>]*>(.*?)<\/div>(?=<div|$|<\/div>)/g)]
    expect(groups.length).toBe(2)
    for (const g of groups) expect(html).toContain(`id="${g[1]}" class="ctx-menu-title"`)
    expect(groups[0][2]).toContain('Copy link')
    expect(groups[0][2]).toContain('Mail')
    expect(groups[0][2]).not.toContain('Delete')
    expect(groups[1][2]).toContain('Delete')
    expect(html.match(/role="menuitem"/g)?.length).toBe(4)
    expect(html.indexOf('Open')).toBeLessThan(html.indexOf('role="separator"'))
    expect(html).not.toContain('role="presentation"')
  })
  it('an item with a shortcut carries aria-keyshortcuts', () => {
    expect(html).toContain('aria-keyshortcuts="Control+K"')
    expect(html.match(/aria-keyshortcuts/g)?.length).toBe(1)
  })
})

describe('ariaKeyShortcuts', () => {
  it('turns display shortcuts into aria-keyshortcuts values', () => {
    expect(ariaKeyShortcuts('Ctrl+K')).toBe('Control+K')
    expect(ariaKeyShortcuts('Shift+Del')).toBe('Shift+Delete')
    expect(ariaKeyShortcuts('Cmd+Shift+P')).toBe('Meta+Shift+P')
    expect(ariaKeyShortcuts('Del')).toBe('Delete')
    expect(ariaKeyShortcuts('Ctrl++')).toBe('Control++')
    expect(ariaKeyShortcuts('+')).toBe('+')
  })
})

describe('ContextMenu entries', () => {
  it('menuItems drops separators and headings, so keyboard counts only actions', () => {
    const entries: MenuEntry[] = [
      { heading: 'Open' },
      { id: 'a', label: 'A', onSelect: () => undefined },
      'separator',
      { heading: 'Danger' },
      { id: 'b', label: 'B', destructive: true, shortcut: 'Del', onSelect: () => undefined }
    ]
    expect(menuItems(entries).map((i) => i.id)).toEqual(['a', 'b'])
    expect(menuItems(['separator'])).toEqual([])
    expect(menuItems([{ heading: 'Only a title' }])).toEqual([])
  })
})
