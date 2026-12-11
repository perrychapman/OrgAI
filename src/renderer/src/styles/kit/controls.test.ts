import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Normalise line endings: a Windows checkout with core.autocrlf has CRLF, and the selectors below use '\n'.
const read = (name: string): string => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const controls = read('controls.css')
const overlays = read('overlays.css')

/** The declarations of the first rule whose selector list is exactly `selector`. */
function rule(css: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`, 'm').exec(css)
  return m?.[1] ?? ''
}

describe('kit controls.css', () => {
  it('presses scale to 0.98 at 50 ms and nothing keeps the old 0.97', () => {
    expect(controls).not.toContain('scale(0.97)')
    expect(rule(controls, ".btn:active:not(:disabled):not([aria-disabled='true'])")).toContain('scale(0.98)')
    expect(rule(controls, ".icon-btn:active:not(:disabled):not([aria-disabled='true'])")).toContain('scale(0.98)')
    expect(rule(controls, 'button.ui-chip:active:not(:disabled)')).toContain('scale(0.98)')
    expect(rule(controls, '.btn')).toContain('var(--dur-instant) linear')
  })

  it('the button is 32 px with a 28 px small and the tile fill', () => {
    const btn = rule(controls, '.btn')
    expect(btn).toContain('min-height: var(--control-md)')
    expect(btn).toContain('background: var(--tile)')
    expect(btn).toContain('border: 1px solid var(--border-default)')
    expect(rule(controls, '.btn.sm')).toContain('min-height: var(--control-sm)')
    expect(rule(controls, '.btn.primary:hover')).toContain('var(--accent-hover)')
  })

  it('fields keep the 3:1 edge and draw no focus halo', () => {
    expect(rule(controls, '.input,\n.select,\n.textarea')).toContain('border: 1px solid var(--border-input)')
    expect(controls).not.toMatch(/\.input:focus/)
    expect(controls).not.toContain('0 0 0 3px var(--accent-soft)')
  })

  it('the switch is 36 x 20 with a 14 px thumb that travels 16 px on the spring', () => {
    expect(rule(controls, '.switch')).toContain('width: 36px')
    expect(rule(controls, '.switch')).toContain('height: 20px')
    expect(rule(controls, '.switch-thumb')).toContain('width: 14px')
    expect(rule(controls, '.switch-thumb')).toContain('var(--dur-base) var(--ease-spring)')
    expect(rule(controls, ".switch[aria-checked='true'] .switch-thumb")).toContain('translateX(16px)')
    expect(rule(controls, '.switch::after')).toContain('height: 24px')
  })

  it('the checkbox box is 16 px, radius 4, with a border tick that fades and scales in', () => {
    expect(rule(controls, '.checkbox-box')).toContain('width: 16px')
    expect(rule(controls, '.checkbox-box')).toContain('border: 1px solid var(--border-input)')
    expect(rule(controls, '.checkbox-box')).toContain('var(--radius-xs)')
    expect(rule(controls, '.checkbox-box::after')).toContain('scale(0.6)')
    expect(rule(controls, ".checkbox input:checked + .checkbox-box::after")).toContain('scale(1)')
  })

  it('the segmented control never changes weight, size or slides', () => {
    expect(rule(controls, '.seg-item.on')).not.toMatch(/font-weight/)
    expect(rule(controls, '.seg-item.on')).toContain('inset 0 0 0 1px var(--accent-border)')
    expect(rule(controls, '.seg-item')).toContain('height: 26px')
    expect(rule(controls, '.seg')).toContain('flex-wrap: nowrap')
    expect(rule(controls, '.seg-item')).toContain('var(--dur-base) linear')
    expect(rule(controls, '.seg.size-sm .seg-item')).toContain('height: 22px')
  })

  it('the selector chevron turns over --dur-fast and an open trigger takes the accent', () => {
    expect(rule(controls, '.ui-sel-chevron')).toContain('var(--dur-fast)')
    expect(rule(controls, ".ui-sel[aria-expanded='true'] .ui-sel-chevron")).toContain('rotate(180deg)')
    expect(rule(controls, ".ui-sel[aria-expanded='true']")).toContain('var(--accent-hover)')
    expect(rule(controls, '.ui-sel.compact')).toContain('height: var(--control-sm)')
  })

  it('under 760 px buttons, inputs and selects grow to 44 px', () => {
    // orgai.css uses max-width: 760px (inclusive), so a 760 px window gets the touch sizes too.
    const m = /@media \(max-width: 760px\) \{([\s\S]*?)\n\}/.exec(controls)
    expect(m).toBeTruthy()
    expect(m?.[1]).toContain('min-height: 44px')
    expect(m?.[1]).toContain('min-height: 36px')
    expect(m?.[1]).toMatch(/\.icon-btn \{\s*min-width: 36px;\s*min-height: 36px;/)
    expect(m?.[1]).toMatch(/\.ui-stepper button \{\s*width: 36px;\s*height: 36px;/)
  })

  it('every literal motion is a token', () => {
    const durations = [...controls.matchAll(/\b\d+(?:\.\d+)?m?s\b/g)].map((x) => x[0])
    // Only the spinner's own loops are literal.
    expect(durations.filter((d) => !['0.9s', '0.8s'].includes(d))).toEqual([])
  })
})

describe('kit overlays.css', () => {
  it('menus, the popover panel and the selector menu are 95% opaque with the pop shadow', () => {
    const fill = 'color-mix(in oklab, var(--surface-2) 95%, transparent)'
    expect(rule(overlays, '.popover-panel')).toContain(fill)
    expect(rule(overlays, '.ctx-menu')).toContain(fill)
    expect(rule(overlays, '.popover-panel')).toContain('box-shadow: var(--shadow-pop)')
    expect(rule(overlays, '.ctx-menu')).toContain('box-shadow: var(--shadow-pop)')
    expect(rule(overlays, '.popover-panel')).toContain('border-radius: var(--radius-lg)')
    expect(rule(overlays, '.popover-panel')).toContain('padding: 4px')
  })

  it('the selector menu is 300 wide unless told otherwise', () => {
    expect(rule(overlays, '.popover-panel.ui-pop')).toContain('width: var(--ui-pop-w, 300px)')
    expect(rule(overlays, '.ui-setbar.dock .ui-pop')).toContain('280px')
  })

  it('the menu item is 28 px with a 6 px radius, hover on the tile', () => {
    expect(rule(overlays, '.ctx-menu-item')).toContain('min-height: var(--control-sm)')
    expect(rule(overlays, '.ctx-menu-item')).toContain('padding: 2px 8px')
    expect(rule(overlays, '.ctx-menu-item')).toContain('border-radius: var(--radius-sm)')
    expect(rule(overlays, '.ctx-menu')).toContain('border-radius: var(--radius-md)')
    expect(rule(overlays, '.ctx-menu-item:hover,\n.ctx-menu-item:focus')).toContain('var(--tile)')
  })

  it('the dialog sizes are 440, 600, 720, 920 and 1080 as a max-width over 100% - 32px', () => {
    expect(rule(overlays, '.dialog.size-sm')).toContain('440px')
    expect(rule(overlays, '.dialog.size-md')).toContain('600px')
    expect(rule(overlays, '.dialog.size-lg')).toContain('720px')
    expect(rule(overlays, '.dialog.size-modal')).toContain('920px')
    expect(rule(overlays, '.dialog.size-wide')).toContain('1080px')
    // A max-width, not min() in width: a page rule that raises max-width (Import agents, 1040 px) must still widen it.
    expect(rule(overlays, '.dialog')).toContain('width: calc(100% - 32px)')
    expect(rule(overlays, '.dialog')).toContain('max-width: var(--dialog-w)')
    expect(rule(overlays, '.dialog')).toContain('box-shadow: var(--shadow-pop)')
    expect(rule(overlays, '.dialog')).toContain('border-radius: var(--radius-xl)')
    expect(rule(overlays, '.dialog::backdrop')).toContain('var(--overlay-scrim)')
  })

  it('the dialog foot is right aligned with a hairline, and the modal nav is 190 px', () => {
    const foot = rule(overlays, '.dialog-foot')
    expect(foot).toContain('justify-content: flex-end')
    expect(foot).toContain('gap: 8px')
    expect(foot).toContain('padding: 12px 16px')
    expect(foot).toContain('border-top: 1px solid var(--border-subtle)')
    expect(rule(overlays, '.dialog-split')).toContain('190px')
    expect(overlays).toMatch(/@media \(max-width: 760px\)[\s\S]*\.dialog-nav[\s\S]*overflow-x: auto/)
  })

  it('the resizer hit column straddles the panel edge and the segmented row scrolls inside itself', () => {
    const composer = read('composer.css')
    expect(rule(composer, '.resize-handle')).toContain('width: 8px')
    expect(rule(composer, ".resize-handle[data-edge='end']")).toContain('right: -4px')
    // A start edge sits beside the canvas and never overlaps it.
    expect(rule(composer, ".resize-handle[data-edge='start']")).toContain('left: 0')
    const seg = rule(controls, '.seg')
    expect(seg).toContain('flex-wrap: nowrap')
    expect(seg).toContain('max-width: 100%')
    expect(seg).toContain('overflow-x: auto')
    expect(rule(controls, '.seg-item:has(input:focus-visible)')).toContain('outline-offset: -2px')
  })

  it('a chat box and the ask bar draw the one focus ring on the box for keyboard focus', () => {
    const composer = read('composer.css')
    expect(rule(composer, '.ui-askbox:has(.ui-askbar-input:focus-visible),\n.ui-composer:has(textarea:focus-visible)')).toContain('outline: 2px solid var(--focus-ring)')
  })
})
