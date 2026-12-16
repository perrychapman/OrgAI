import { describe, expect, it } from 'vitest'
import { EditRefusal } from './editCommon'
import { SheetDoc, cellInfo, cleanText, stripBad } from './xlsxSheet'

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
const sheet = (data: string, before = '', after = ''): string => `<?xml version="1.0" encoding="UTF-8"?>\n<worksheet ${NS}><dimension ref="A1:B2"/>${before}${data}${after}</worksheet>`
const stripped = (): { n: number } => ({ n: 0 })

describe('SheetDoc', () => {
  const data = '<sheetData><row r="1" spans="1:2"><c r="A1" s="3"><v>1</v></c><c r="C1" t="inlineStr"><is><t>x</t></is></c></row><row r="3"><c r="B3"/></row></sheetData>'

  it('renders the very same text when nothing changed', () => {
    const text = sheet(data, '<cols><col min="1" max="1" width="9"/></cols>', '<pageMargins left="1"/>')
    const doc = SheetDoc.parse(text)
    expect(doc.dirty).toBe(false)
    expect(doc.render()).toBe(text)
    expect(doc.rowNumbers()).toEqual([1, 3])
    expect(doc.lastUsedRow()).toBe(1) // B3 is styled and empty
  })

  it('rebuilds only the touched row, keeps untouched cells verbatim and grows the dimension', () => {
    const doc = SheetDoc.parse(sheet(data))
    doc.put(1, 2, 5, undefined, stripped())
    doc.put(2, 1, 'new', undefined, stripped())
    expect(doc.render()).toContain('<dimension ref="A1:B2"/>') // inside the old box: unchanged
    doc.put(4, 4, 9, undefined, stripped())
    const out = doc.render()
    expect(out).toContain('<row r="1"><c r="A1" s="3"><v>1</v></c><c r="B1"><v>5</v></c><c r="C1" t="inlineStr"><is><t>x</t></is></c></row>')
    expect(out).toContain('<row r="2"><c r="A2" t="inlineStr"><is><t>new</t></is></c></row><row r="3"><c r="B3"/></row>')
    expect(out).toContain('<dimension ref="A1:D4"/>')
  })

  it('reports cell facts: style, text formulas, shared anchors, dynamic arrays', () => {
    const i = cellInfo('<c r="A1" s="7" t="str" cm="1"><f t="shared" ref="A1:A3" si="0">B1</f><v>x</v></c>')
    expect(i.s).toBe(7)
    expect(i.t).toBe('str')
    expect(i.cm).toBe(true)
    expect(i.vm).toBe(false)
    expect(i.hasValue).toBe(true)
    expect(i.f?.hasText).toBe(true)
    expect(cellInfo('<c r="A1"/>').hasValue).toBe(false)
    expect(cellInfo('<c r="A1"><v></v></c>').hasValue).toBe(false)
    expect(cellInfo('<c r="A1" s="x"/>').s).toBe(0)
  })

  it('writes a sheet whose elements carry a namespace prefix, and a self-closed sheetData and row', () => {
    const text = '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData><x:row r="1"/></x:sheetData></x:worksheet>'
    const doc = SheetDoc.parse(text)
    doc.put(1, 1, true, undefined, stripped())
    doc.put(2, 1, { formula: '=1+1' }, undefined, stripped())
    expect(doc.render()).toBe('<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData><x:row r="1"><x:c r="A1" t="b"><x:v>1</x:v></x:c></x:row><x:row r="2"><x:c r="A2"><x:f>1+1</x:f></x:c></x:row></x:sheetData></x:worksheet>')
    const empty = SheetDoc.parse('<worksheet xmlns="u"><sheetData/></worksheet>')
    empty.put(1, 1, 1, undefined, stripped())
    expect(empty.render()).toBe('<worksheet xmlns="u"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>')
  })

  it('keeps a byte order mark and the whitespace outside sheetData', () => {
    const text = `﻿<?xml version="1.0"?>\r\n<worksheet ${NS}>\r\n  <sheetData>\r\n    <row r="1"><c r="A1"><v>1</v></c></row>\r\n  </sheetData>\r\n  <pageMargins left="1"/>\r\n</worksheet>`
    const doc = SheetDoc.parse(text)
    doc.put(1, 2, 2, undefined, stripped())
    const out = doc.render()
    expect(out.startsWith('﻿<?xml')).toBe(true)
    expect(out).toContain('</sheetData>\r\n  <pageMargins left="1"/>\r\n</worksheet>')
    expect(out).toContain('<c r="B1"><v>2</v></c>')
  })

  it('splits and sets column widths, and finds column and row formats for new cells', () => {
    const doc = SheetDoc.parse(sheet('<sheetData><row r="1" s="2" customFormat="1"/></sheetData>', '<cols><col min="2" max="4" width="8" style="5"/></cols>'))
    expect(doc.newCellStyle(1, 1)).toBe(2)
    expect(doc.newCellStyle(9, 3)).toBe(5)
    expect(doc.newCellStyle(9, 1)).toBeUndefined()
    expect(doc.columnWidth(3)).toBe(8)
    expect(doc.columnWidth(9)).toBeUndefined()
    doc.setColumnWidth(3, 20)
    expect(doc.render()).toContain('<cols><col min="2" max="2" width="8" style="5"/><col min="3" max="3" width="20" style="5" customWidth="1"/><col min="4" max="4" width="8" style="5"/></cols>')
  })

  it('refuses rows or cells it cannot address when asked to edit', () => {
    expect(() => SheetDoc.parse(sheet('<sheetData><row><c r="A1"/></row></sheetData>')).assertEditable()).toThrow(EditRefusal)
    expect(() => SheetDoc.parse(sheet('<sheetData><row r="1"><c r="B1"/><c r="A1"/></row></sheetData>')).assertEditable()).toThrow(EditRefusal)
    expect(() => SheetDoc.parse('<chartsheet/>')).toThrow(EditRefusal)
    expect(() => SheetDoc.parse('<worksheet><dimension ref="A1"/></worksheet>')).toThrow(EditRefusal)
    expect(() => SheetDoc.parse(sheet(data0())).assertEditable()).not.toThrow()
  })

  it('knows merges, array ranges, shared anchors and protection', () => {
    const doc = SheetDoc.parse(
      sheet(
        '<sheetData><row r="1"><c r="A1"><f t="array" ref="A1:A2">1</f></c><c r="C1"><f t="shared" ref="C1:C3" si="1">1</f></c></row></sheetData>',
        '',
        '<sheetProtection sheet="true"/><mergeCells count="1"><mergeCell ref="E1:F2"/></mergeCells>'
      )
    )
    expect(doc.isProtected).toBe(true)
    expect(doc.writeProblem(2, 1)).toMatchObject({ kind: 'array' })
    expect(doc.writeProblem(1, 3)).toMatchObject({ kind: 'shared', ref: { br: { row: 3, col: 3 } } })
    expect(doc.writeProblem(2, 3)).toBeNull()
    expect(doc.writeProblem(1, 5)).toBeNull()
    expect(doc.writeProblem(2, 6)).toEqual({ kind: 'merged', anchor: 'E1' })
    expect(doc.hasTop('mergeCells')).toBe(true)
    expect(doc.hasTop('autoFilter')).toBe(false)
  })

  it('creates a row like another (format, fixed height) only when it does not exist', () => {
    const doc = SheetDoc.parse(sheet('<sheetData><row r="1" s="4" customFormat="1" ht="30" customHeight="1" hidden="1" outlineLevel="2"><c r="A1"><v>1</v></c></row><row r="5"/></sheetData>'))
    doc.createRowLike(2, 1)
    doc.createRowLike(5, 1)
    doc.put(2, 1, 1, undefined, stripped())
    const out = doc.render()
    expect(out).toContain('<row r="2" s="4" customFormat="1" ht="30" customHeight="1">')
    expect(out).toContain('<row r="5"/>')
  })
})

function data0(): string {
  return '<sheetData><row r="1"><c r="A1"/></row></sheetData>'
}

describe('text helpers', () => {
  it('counts removed characters and escapes a literal _xHHHH_', () => {
    const n = stripped()
    expect(stripBad('a\u0000b\ud800c', n)).toBe('ab�c')
    expect(n.n).toBe(1) // one removed, one replaced character
    expect(cleanText('_x0041_', stripped())).toBe('_x005F_x0041_')
    expect(cleanText('_x41_ x0041_ _X0041_', stripped())).toBe('_x41_ x0041_ _X0041_')
  })
})
