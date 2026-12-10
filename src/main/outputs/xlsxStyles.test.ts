import { describe, expect, it } from 'vitest'
import { EditRefusal } from './editCommon'
import { StyleBook } from './xlsxStyles'
import { STYLES } from './xlsxTestBook'

describe('StyleBook', () => {
  it('renders the very same text when nothing was derived or a change is already there', () => {
    const b = new StyleBook(STYLES)
    expect(b.xfCount).toBe(5)
    expect(b.derive(3, { numFmt: '0.0%' })).toBe(3)
    expect(b.derive(1, { bold: true })).toBe(1)
    expect(b.derive(1, { fill: '#ffff00' })).toBe(1)
    expect(b.dirty).toBe(false)
    expect(b.render()).toBe(STYLES)
  })

  it('appends one xf per distinct change and reuses it, keeping the rest of the cell format', () => {
    const b = new StyleBook(STYLES)
    const a = b.derive(2, { color: '#112233' })
    expect(a).toBe(5)
    expect(b.derive(2, { color: '#112233' })).toBe(5)
    const c = b.derive(2, { numFmt: '0.0%' })
    expect(c).not.toBe(3) // xf 3 has another font
    const out = b.render()
    expect(out).toContain('<cellXfs count="7">')
    expect(out).toContain('<xf numFmtId="4" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>')
    expect(out).toContain('<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>')
    expect(out.indexOf('<xf numFmtId="0" fontId="1"')).toBeLessThan(out.indexOf('<xf numFmtId="4" fontId="3"')) // old entries keep their index
  })

  it('creates numFmts when the part has none, and reuses a built-in id', () => {
    const none = STYLES.replace(/<numFmts[^]*?<\/numFmts>/, '').replace('<xf numFmtId="164"', '<xf numFmtId="9"')
    const b = new StyleBook(none)
    expect(b.derive(0, { numFmt: '0.00%' })).toBe(5)
    expect(b.derive(0, { numFmt: 'yyyy-mm-dd' })).toBe(6)
    const out = b.render()
    expect(out).toContain('<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts><fonts')
    expect(out).toContain('numFmtId="10"') // 0.00% is built-in 10
  })

  it('writes the border presets as thin lines in canonical order', () => {
    const b = new StyleBook(STYLES)
    const i = b.derive(0, { border: { top: true, left: true } })
    expect(i).toBe(5)
    expect(b.render()).toContain('<border><left style="thin"><color indexed="64"/></left><right/><top style="thin"><color indexed="64"/></top><bottom/><diagonal/></border></borders>')
    const none = new StyleBook(STYLES)
    expect(none.derive(1, { border: { clear: true } })).toBe(5)
    expect(none.render()).toContain('<borders count="2">') // the empty border is border 0
  })

  it('refuses a style table it cannot extend, and a cell format that does not exist', () => {
    expect(() => new StyleBook('<styleSheet xmlns="u"><fonts count="0"/></styleSheet>')).toThrow(EditRefusal)
    const b = new StyleBook(STYLES)
    expect(() => b.derive(99, { bold: true })).toThrow(EditRefusal)
  })

  it('writes with the prefix the styles part uses', () => {
    const p = STYLES.replace(/<(\/?)(?=[a-zA-Z])/g, '<$1x:').replace('xmlns="http', 'xmlns:x="http').replace(/<x:\?xml/, '<?xml')
    const b = new StyleBook(p)
    b.derive(0, { fill: '#010203' })
    expect(b.render()).toContain('<x:fill><x:patternFill patternType="solid"><x:fgColor rgb="FF010203"/>')
  })
})
