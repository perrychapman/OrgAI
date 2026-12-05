import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { EDIT_DOCUMENT_CELLS_MAX, OUTPUT_XLSX_CELL_MAX_CHARS, type DocumentEditCell } from '@shared/types'
import { EditRefusal, type XlsxEditOperation } from './editCommon'
import { editXlsx, sheetNameProblem } from './editXlsx'
import { loadXlsxWorkbook } from './preview'
import { documentText, type DocumentText } from './readDocument'
import { DOCUMENT_HEAD_BYTES, documentReadPlan } from './sniff'

// A 1x1 png.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

type Op = XlsxEditOperation
const cells = (sheet: string, start: string, values: DocumentEditCell[][]): Op => ({ op: 'set_cells', sheet, start, values })

async function write(wb: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await wb.xlsx.writeBuffer())
}

/** An ordinary two-sheet workbook with a bold header, a width, a number format and a hidden third sheet. */
async function basic(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Data')
  ws.addRow(['Name', 'Qty', 'Price'])
  ws.addRow(['bolt', 3, 1.5])
  ws.addRow(['nut', 4, 0.25])
  ws.getRow(1).font = { bold: true }
  ws.getColumn(1).width = 30
  ws.getCell('C2').numFmt = '0.00'
  wb.addWorksheet('Other').addRow(['keep', 'me'])
  wb.addWorksheet('Hidden', { state: 'hidden' }).addRow(['secret'])
  return write(wb)
}

async function open(buf: Buffer): Promise<ExcelJS.Workbook> {
  const r = await loadXlsxWorkbook(buf)
  if ('problem' in r) throw new Error(r.problem)
  return r.wb
}

async function mutate(buf: Buffer, fn: (z: JSZip) => Promise<void> | void): Promise<Buffer> {
  const z = await JSZip.loadAsync(buf)
  await fn(z)
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

async function addPart(z: JSZip, name: string, body: string | Buffer, contentType?: string): Promise<void> {
  z.file(name, body)
  if (contentType) {
    const ct = await z.file('[Content_Types].xml')!.async('string')
    z.file('[Content_Types].xml', ct.replace('</Types>', `<Override PartName="/${name}" ContentType="${contentType}"/></Types>`))
  }
}

async function addRel(z: JSZip, relsPath: string, id: string, type: string, target: string, external = false): Promise<void> {
  const base = z.file(relsPath) ? await z.file(relsPath)!.async('string') : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
  z.file(relsPath, base.replace('</Relationships>', `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"${external ? ' TargetMode="External"' : ''}/></Relationships>`))
}

async function sheetXml(buf: Buffer, n = 1): Promise<string> {
  const z = await JSZip.loadAsync(buf)
  return z.file(`xl/worksheets/sheet${n}.xml`)!.async('string')
}

async function refusal(buf: Buffer, ops: Op[]): Promise<EditRefusal> {
  try {
    await editXlsx(buf, ops)
  } catch (e) {
    if (e instanceof EditRefusal) return e
    throw e
  }
  throw new Error('expected a refusal')
}

const one = (op: Op): Op[] => [op]

describe('set_cells', () => {
  it('writes values, keeps untouched cells, styles, widths and other sheets, and lists what it did', async () => {
    const r = await editXlsx(await basic(), [cells('Data', 'B2', [[10, 'x', true], [null, 7.5]])])
    expect(r.summary).toEqual(['Set 5 cells on "Data" from B2 to D3.'])
    const ws = (await open(r.buffer)).getWorksheet('Data')!
    expect(ws.getCell('B2').value).toBe(10)
    expect(ws.getCell('C2').value).toBe('x')
    expect(ws.getCell('D2').value).toBe(true)
    expect(ws.getCell('B3').value).toBeNull()
    expect(ws.getCell('C3').value).toBe(7.5)
    // untouched
    expect(ws.getCell('A1').value).toBe('Name')
    expect(ws.getCell('A2').value).toBe('bolt')
    expect(ws.getCell('A3').value).toBe('nut')
    expect(ws.getCell('A1').font?.bold).toBe(true)
    expect(ws.getColumn(1).width).toBe(30)
    // a written cell keeps the style it already had
    expect(ws.getCell('C2').numFmt).toBe('0.00')
    const wb = await open(r.buffer)
    expect(wb.worksheets.map((w) => `${w.name}:${w.state}`)).toEqual(['Data:visible', 'Other:visible', 'Hidden:hidden'])
    expect(wb.getWorksheet('Other')!.getCell('A1').value).toBe('keep')
    expect(wb.getWorksheet('Hidden')!.getCell('A1').value).toBe('secret')
  })

  it('matches the sheet name without regard to case and reports the real name', async () => {
    const r = await editXlsx(await basic(), [cells('dAtA', 'A5', [['x']])])
    expect(r.summary[0]).toBe('Set 1 cell on "Data" from A5 to A5.')
  })

  it('keeps a string that starts with "=" as text, never a formula', async () => {
    const r = await editXlsx(await basic(), [cells('Data', 'E1', [['=cmd|\' /c calc\'!A1', '=1+1', '+SUM(A1)', '@x', '-1+2']])])
    const xml = await sheetXml(r.buffer)
    expect(xml).not.toMatch(/<f[ >]/)
    expect(xml).toMatch(/<c r="E1"[^>]*t="s"/)
    const ws = (await open(r.buffer)).getWorksheet('Data')!
    expect(ws.getCell('E1').value).toBe("=cmd|' /c calc'!A1")
    expect(ws.getCell('F1').value).toBe('=1+1')
    expect(ws.getCell('G1').value).toBe('+SUM(A1)')
    expect(ws.getCell('H1').value).toBe('@x')
    expect(ws.getCell('I1').value).toBe('-1+2')
    expect(typeof ws.getCell('E1').value).toBe('string')
  })

  it('writes { formula } as a formula with no stored result and asks Excel to recalculate', async () => {
    const r = await editXlsx(await basic(), [cells('Data', 'D2', [[{ formula: '=B2*C2' }], [{ formula: 'SUM(B2:B3)' }]])])
    const ws = (await open(r.buffer)).getWorksheet('Data')!
    const v = ws.getCell('D2').value as { formula: string; result?: unknown }
    expect(v.formula).toBe('B2*C2')
    expect(v.result).toBeUndefined()
    expect((ws.getCell('D3').value as { formula: string }).formula).toBe('SUM(B2:B3)')
    const z = await JSZip.loadAsync(r.buffer)
    expect(await z.file('xl/workbook.xml')!.async('string')).toMatch(/<calcPr[^>]*fullCalcOnLoad="1"/)
    expect(r.notes.join(' ')).toMatch(/without a stored result/)
  })

  it('shows the edited text through read_document', async () => {
    const r = await editXlsx(await basic(), [cells('Data', 'A4', [['washer', 9, 0.1]])])
    const plan = documentReadPlan(r.buffer.subarray(0, DOCUMENT_HEAD_BYTES), r.buffer.length)
    if ('refused' in plan) throw new Error(plan.refused)
    const t: DocumentText = await documentText(r.buffer.subarray(0, plan.maxBytes), plan, {}, r.buffer.length)
    if ('refused' in t) throw new Error(t.refused)
    expect(t.text).toContain('4\twasher\t9\t0.1')
    expect(t.text).toContain('1\tName\tQty\tPrice')
  })

  it('removes characters XML cannot hold and says so', async () => {
    const r = await editXlsx(await basic(), [cells('Data', 'A5', [['a\u0000b\u0001c']])])
    expect((await open(r.buffer)).getWorksheet('Data')!.getCell('A5').value).toBe('abc')
    expect(r.notes.join(' ')).toMatch(/2 characters that XML cannot hold/)
  })

  it('does not hand the sheet two values for one merged range', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('S')
    ws.getCell('A1').value = 'anchor'
    ws.mergeCells('A1:B2')
    const buf = await write(wb)
    const e = await refusal(buf, one(cells('S', 'B2', [['x']])))
    expect(e.message).toMatch(/merged range/)
    expect(e.message).toMatch(/A1/)
    const ok = await editXlsx(buf, one(cells('S', 'A1', [['new']])))
    expect((await open(ok.buffer)).getWorksheet('S')!.getCell('A1').value).toBe('new')
  })

  it('refuses to write into an array formula or over a shared formula anchor', async () => {
    const buf = await mutate(await basic(), async (z) => {
      let s = await z.file('xl/worksheets/sheet2.xml')!.async('string')
      s = s.replace(/<sheetData>[\s\S]*<\/sheetData>/, '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="array" ref="B1:B2">A1*2</f><v>2</v></c><c r="C1"><f t="shared" ref="C1:C2" si="0">A1+1</f><v>2</v></c></row><row r="2"><c r="B2"><v>2</v></c><c r="C2"><f t="shared" si="0"/><v>3</v></c></row></sheetData>')
      z.file('xl/worksheets/sheet2.xml', s)
    })
    expect((await refusal(buf, one(cells('Other', 'B2', [[5]])))).message).toMatch(/array formula/)
    expect((await refusal(buf, one(cells('Other', 'C1', [[5]])))).message).toMatch(/shared formula/)
    const ok = await editXlsx(buf, one(cells('Other', 'C2', [[5]])))
    expect((await open(ok.buffer)).getWorksheet('Other')!.getCell('C2').value).toBe(5)
    // and untouched array / shared formulas survive an edit elsewhere
    const kept = await editXlsx(buf, one(cells('Data', 'A9', [['z']])))
    const ws = (await open(kept.buffer)).getWorksheet('Other')!
    expect((ws.getCell('B1').value as { formula: string }).formula).toBe('A1*2')
    expect((ws.getCell('C1').value as { formula: string }).formula).toBe('A1+1')
  })
})

describe('append_rows', () => {
  it('adds rows after the last row that holds a value, ignoring styled empty rows', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('S')
    ws.addRow(['a', 'b'])
    ws.addRow(['c', 'd'])
    ws.getCell('A9').numFmt = '0.0' // a styled, empty cell far below
    const r = await editXlsx(await write(wb), one({ op: 'append_rows', sheet: 'S', rows: [['e', 1], ['f']] }))
    expect(r.summary).toEqual(['Appended 2 rows (3 cells) to "S" at rows 3 to 4.'])
    const out = (await open(r.buffer)).getWorksheet('S')!
    expect(out.getCell('A3').value).toBe('e')
    expect(out.getCell('B3').value).toBe(1)
    expect(out.getCell('A4').value).toBe('f')
    expect(out.getCell('A2').value).toBe('c')
  })

  it('starts at row 1 on an empty sheet and a later operation sees an earlier one', async () => {
    const wb = new ExcelJS.Workbook()
    wb.addWorksheet('E')
    const r = await editXlsx(await write(wb), [
      { op: 'append_rows', sheet: 'E', rows: [['x']] },
      { op: 'append_rows', sheet: 'E', rows: [['y']] }
    ])
    expect(r.summary).toEqual(['Appended 1 row (1 cell) to "E" at rows 1 to 1.', 'Appended 1 row (1 cell) to "E" at rows 2 to 2.'])
    const ws = (await open(r.buffer)).getWorksheet('E')!
    expect([ws.getCell('A1').value, ws.getCell('A2').value]).toEqual(['x', 'y'])
  })

  it('refuses when the rows would pass the last sheet row', async () => {
    const wb = new ExcelJS.Workbook()
    wb.addWorksheet('E').getCell('A1048575').value = 1
    const e = await refusal(await write(wb), one({ op: 'append_rows', sheet: 'E', rows: [['a'], ['b']] }))
    expect(e.message).toMatch(/past the last row/)
  })
})

describe('sheets', () => {
  it('adds a sheet at the end or at an index', async () => {
    const r = await editXlsx(await basic(), [
      { op: 'add_sheet', name: 'Summary' },
      { op: 'add_sheet', name: 'First', index: 0 },
      { op: 'add_sheet', name: 'Mid', index: 2 }
    ])
    expect(r.summary).toEqual(['Added sheet "Summary" at position 4.', 'Added sheet "First" at position 1.', 'Added sheet "Mid" at position 3.'])
    expect((await open(r.buffer)).worksheets.map((w) => w.name)).toEqual(['First', 'Data', 'Mid', 'Other', 'Hidden', 'Summary'])
  })

  it('keeps the open tab on the same sheet when a sheet is inserted before it', async () => {
    const wb = new ExcelJS.Workbook()
    for (const n of ['A', 'B', 'C']) wb.addWorksheet(n)
    wb.views = [{ x: 0, y: 0, width: 10000, height: 20000, firstSheet: 0, activeTab: 2, visibility: 'visible' }]
    const r = await editXlsx(await write(wb), one({ op: 'add_sheet', name: 'New', index: 0 }))
    const out = await open(r.buffer)
    expect(out.worksheets.map((w) => w.name)).toEqual(['New', 'A', 'B', 'C'])
    expect(out.views[0].activeTab).toBe(3)
  })

  it('treats a 3-D reference as a mention of every sheet it names', async () => {
    const wb = new ExcelJS.Workbook()
    for (const n of ['Jan', 'Feb', 'Mar']) wb.addWorksheet(n).getCell('A1').value = 1
    wb.addWorksheet('Sum').getCell('A1').value = { formula: 'SUM(Jan:Mar!A1)', result: 3 }
    const buf = await write(wb)
    for (const sheet of ['Jan', 'Mar']) expect((await refusal(buf, one({ op: 'delete_sheet', sheet }))).message).toMatch(/refers to this sheet/)
  })

  it('refuses bad, duplicate and out-of-range sheet names and indexes', async () => {
    const buf = await basic()
    for (const name of ['', 'x'.repeat(32), 'a:b', 'a/b', 'a\\b', 'a?b', 'a*b', 'a[b', 'a]b', "'lead", "trail'", 'History', 'history', 'a\u0007b', '   ']) {
      expect((await refusal(buf, one({ op: 'add_sheet', name }))).message, name).toMatch(/sheet name/)
    }
    const dup = await refusal(buf, one({ op: 'add_sheet', name: 'DATA' }))
    expect(dup.message).toMatch(/already exists/)
    expect(dup.data).toEqual(['Data', 'Other', 'Hidden'])
    expect((await refusal(buf, one({ op: 'add_sheet', name: 'N', index: 9 }))).message).toMatch(/past the end/)
    expect((await refusal(buf, one({ op: 'add_sheet', name: 'N', index: -1 }))).message).toMatch(/index/)
    expect((await refusal(buf, one({ op: 'add_sheet', name: 'N', index: 1.5 }))).message).toMatch(/index/)
    expect(sheetNameProblem('x'.repeat(31))).toBeNull()
    expect(sheetNameProblem("it's ok")).toBeNull()
  })

  it('stops at 255 sheets', async () => {
    const wb = new ExcelJS.Workbook()
    for (let i = 1; i <= 255; i++) wb.addWorksheet(`S${i}`)
    const e = await refusal(await write(wb), one({ op: 'add_sheet', name: 'One more' }))
    expect(e.message).toMatch(/more than 255 sheets/)
  })

  it('renames a sheet, including a change of case, and refuses a clash', async () => {
    const buf = await basic()
    const r = await editXlsx(buf, [{ op: 'rename_sheet', sheet: 'Other', name: 'Renamed' }, { op: 'rename_sheet', sheet: 'Data', name: 'DATA' }])
    expect(r.summary).toEqual(['Renamed sheet "Other" to "Renamed".', 'Renamed sheet "Data" to "DATA".'])
    const wb = await open(r.buffer)
    expect(wb.worksheets.map((w) => w.name)).toEqual(['DATA', 'Renamed', 'Hidden'])
    expect(wb.getWorksheet('Renamed')!.getCell('A1').value).toBe('keep')
    const e = await refusal(buf, one({ op: 'rename_sheet', sheet: 'Other', name: 'data' }))
    expect(e.message).toMatch(/another sheet already has that name/)
    expect((await refusal(buf, one({ op: 'rename_sheet', sheet: 'Other', name: 'a:b' }))).message).toMatch(/new sheet name/)
  })

  it('refuses to rename or delete a sheet a formula, name or validation still points at', async () => {
    const wb = new ExcelJS.Workbook()
    const a = wb.addWorksheet('Data')
    a.getCell('A1').value = 5
    const b = wb.addWorksheet('My Sheet')
    b.getCell('A1').value = 1
    const c = wb.addWorksheet('Calc')
    c.getCell('A1').value = { formula: 'Data!A1*2', result: 10 }
    c.getCell('A2').value = { formula: "'My Sheet'!A1+1", result: 2 }
    const buf = await write(wb)
    for (const sheet of ['Data', 'My Sheet']) {
      const r = await refusal(buf, one({ op: 'rename_sheet', sheet, name: 'Zed' }))
      expect(r.message).toMatch(/refers to this sheet/)
      expect(r.data[0]).toMatch(/^Calc!A[12]$/)
      expect((await refusal(buf, one({ op: 'delete_sheet', sheet }))).message).toMatch(/refers to this sheet/)
    }
    // nothing mentions "Calc", so it can go
    expect((await editXlsx(buf, one({ op: 'rename_sheet', sheet: 'Calc', name: 'Calc2' }))).summary[0]).toBe('Renamed sheet "Calc" to "Calc2".')
    // a defined name and a data validation count too
    const wb2 = new ExcelJS.Workbook()
    wb2.addWorksheet('Lists').getCell('A1').value = 'x'
    const t = wb2.addWorksheet('Target')
    wb2.definedNames.add('Lists!$A$1', 'MyList')
    t.getCell('B1').dataValidation = { type: 'list', allowBlank: true, formulae: ['Lists!$A$1:$A$3'] }
    const buf2 = await write(wb2)
    expect((await refusal(buf2, one({ op: 'rename_sheet', sheet: 'Lists', name: 'L2' }))).data[0]).toMatch(/^(Target!B1|name MyList)$/)
  })

  it('deletes a sheet, never the last visible one, and keeps the open tab on a real sheet', async () => {
    const buf = await basic()
    const r = await editXlsx(buf, one({ op: 'delete_sheet', sheet: 'Other' }))
    expect(r.summary).toEqual(['Deleted sheet "Other".'])
    expect((await open(r.buffer)).worksheets.map((w) => w.name)).toEqual(['Data', 'Hidden'])
    const e = await refusal(buf, [{ op: 'delete_sheet', sheet: 'Other' }, { op: 'delete_sheet', sheet: 'Data' }])
    expect(e.message).toMatch(/last visible sheet/)
    // a hidden sheet may go even when it is the only hidden one
    expect((await editXlsx(buf, one({ op: 'delete_sheet', sheet: 'Hidden' }))).summary[0]).toBe('Deleted sheet "Hidden".')
    // active tab beyond the end
    const wb = new ExcelJS.Workbook()
    wb.addWorksheet('A')
    wb.addWorksheet('B')
    wb.addWorksheet('C')
    wb.views = [{ x: 0, y: 0, width: 10000, height: 20000, firstSheet: 0, activeTab: 2, visibility: 'visible' }]
    const out = await editXlsx(await write(wb), one({ op: 'delete_sheet', sheet: 'C' }))
    const view = (await open(out.buffer)).views[0]
    expect(view.activeTab).toBe(0)
  })

  it('names the sheets as data when one does not exist', async () => {
    const e = await refusal(await basic(), one(cells('Nope', 'A1', [[1]])))
    expect(e.message).toMatch(/operation 1 \(set_cells\) names a sheet that is not in this workbook/)
    expect(e.data).toEqual(['Data', 'Other', 'Hidden'])
    expect(e.message).not.toContain('Data')
  })
})

describe('set_number_format and set_column_width', () => {
  it('formats a cell or a range and leaves its neighbours alone', async () => {
    const r = await editXlsx(await basic(), [
      { op: 'set_number_format', sheet: 'Data', range: 'B2:B3', format: '#,##0' },
      { op: 'set_number_format', sheet: 'Data', range: 'D4', format: '0.0%' }
    ])
    expect(r.summary).toEqual(['Set the number format of 2 cells on "Data" (B2:B3) to "#,##0".', 'Set the number format of 1 cell on "Data" (D4) to "0.0%".'])
    const ws = (await open(r.buffer)).getWorksheet('Data')!
    expect(ws.getCell('B2').numFmt).toBe('#,##0')
    expect(ws.getCell('B3').numFmt).toBe('#,##0')
    expect(ws.getCell('D4').numFmt).toBe('0.0%')
    expect(ws.getCell('B1').numFmt === '#,##0').toBe(false)
    expect(ws.getCell('C2').numFmt).toBe('0.00')
    expect(ws.getCell('A2').numFmt === '#,##0').toBe(false)
    expect(ws.getCell('A2').value).toBe('bolt')
  })

  it('normalises a reversed range and refuses bad ranges and formats', async () => {
    const r = await editXlsx(await basic(), one({ op: 'set_number_format', sheet: 'Data', range: 'C3:B2', format: '0.0' }))
    expect(r.summary[0]).toContain('(B2:C3)')
    const buf = await basic()
    const set = (range: string, format: string): Op => ({ op: 'set_number_format', sheet: 'Data', range, format })
    for (const range of ['', 'B', '2', 'B2:', 'B2:D9:E3', 'A0', 'XFE1', 'A1048577', '$B$2']) {
      expect((await refusal(buf, one(set(range, '0')))).message, range).toMatch(/"range"/)
    }
    expect((await refusal(buf, one(set('A1', '')))).message).toMatch(/"format"/)
    expect((await refusal(buf, one(set('A1', '0'.repeat(256))))).message).toMatch(/longer than 255/)
    expect((await refusal(buf, one(set('A1', '0\u0001')))).message).toMatch(/control or hidden/)
    expect((await refusal(buf, one(set('A1', '0"x')))).message).toMatch(/unbalanced/)
    expect((await refusal(buf, one(set('A1', '[Red]0]')))).message).toMatch(/unbalanced/)
    expect((await editXlsx(buf, one(set('A1', '0'.repeat(255))))).summary).toHaveLength(1)
    // a range that is too large counts against the cell cap
    expect((await refusal(buf, one(set('A1:XFD1048576', '0')))).message).toMatch(/cells/)
  })

  it('sets a column width by letter or number and refuses bad ones', async () => {
    const r = await editXlsx(await basic(), [
      { op: 'set_column_width', sheet: 'Data', column: 'C', width: 12.5 },
      { op: 'set_column_width', sheet: 'Data', column: 2, width: 40 },
      { op: 'set_column_width', sheet: 'Data', column: 'xfd', width: 255 },
      { op: 'set_column_width', sheet: 'Data', column: 4, width: 0 }
    ])
    expect(r.summary).toEqual(['Set the width of column C on "Data" to 12.5.', 'Set the width of column B on "Data" to 40.', 'Set the width of column XFD on "Data" to 255.', 'Set the width of column D on "Data" to 0.'])
    const ws = (await open(r.buffer)).getWorksheet('Data')!
    expect(ws.getColumn(3).width).toBe(12.5)
    expect(ws.getColumn(2).width).toBe(40)
    expect(ws.getColumn(1).width).toBe(30)
    const buf = await basic()
    const w = (column: string | number, width: unknown): Op => ({ op: 'set_column_width', sheet: 'Data', column, width: width as number })
    for (const column of ['', 'A1', 'XFE', 'AAAA', 0, -1, 16385, 1.5, 'é']) expect((await refusal(buf, one(w(column, 10)))).message, String(column)).toMatch(/"column"/)
    for (const width of [-1, 256, Number.NaN, Number.POSITIVE_INFINITY, '10', null]) expect((await refusal(buf, one(w('A', width)))).message, String(width)).toMatch(/"width"/)
  })
})

describe('validation and all or nothing', () => {
  it('refuses bad A1 references and out-of-range blocks', async () => {
    const buf = await basic()
    for (const start of ['', 'A', '1', 'A0', 'AAAA1', 'XFE1', 'A1048577', 'A-1', '$A$1', 'A1:B2', ' A1', 'A01']) {
      expect((await refusal(buf, one(cells('Data', start, [[1]])))).message, start).toMatch(/"start"/)
    }
    expect((await refusal(buf, one(cells('Data', 'XFD1', [[1, 2]])))).message).toMatch(/past the last row or column/)
    expect((await refusal(buf, one(cells('Data', 'A1048576', [[1], [2]])))).message).toMatch(/past the last row or column/)
    expect((await editXlsx(buf, one(cells('Data', 'XFD1048576', [[1]])))).summary[0]).toContain('XFD1048576')
  })

  it('refuses values it cannot write', async () => {
    const buf = await basic()
    const bad = async (v: unknown, re: RegExp): Promise<void> => expect((await refusal(buf, one(cells('Data', 'A1', [[v as DocumentEditCell]])))).message, String(v)).toMatch(re)
    await bad(Number.NaN, /not finite/)
    await bad(Number.POSITIVE_INFINITY, /not finite/)
    await bad(Number.NEGATIVE_INFINITY, /not finite/)
    await bad('x'.repeat(OUTPUT_XLSX_CELL_MAX_CHARS), /longer than/)
    await bad({ formula: 'A1', result: 5 }, /not \{ "formula"/)
    await bad({ text: 'x', hyperlink: 'http://evil' }, /not \{ "formula"/)
    await bad({ formula: 5 }, /formula that is not text/)
    await bad(new Date(), /must be text, a number/)
    await bad(undefined, /must be text, a number/)
    await bad([1], /must be text, a number/)
    await bad({ formula: 'WEBSERVICE("x")' }, /formula that calls WEBSERVICE/)
    await bad({ formula: "cmd|' /c calc'!A1" }, /DDE/)
    await bad({ formula: '[1]Sheet1!A1' }, /another workbook/)
    await bad({ formula: 'x'.repeat(8193) }, /longer than 8192/)
    const e = await refusal(buf, one(cells('Data', 'A1', [[1, 2], 'nope' as unknown as DocumentEditCell[]])))
    expect(e.message).toMatch(/row 2 is not a list/)
    expect((await refusal(buf, one(cells('Data', 'A1', [])))).message).toMatch(/non-empty list/)
    expect((await refusal(buf, [])).message).toMatch(/no operations/)
    expect((await refusal(buf, [{ op: 'replace_text', find: 'a', replace: 'b' } as unknown as Op])).message).toMatch(/not a spreadsheet operation/)
    expect((await refusal(buf, [null as unknown as Op])).message).toMatch(/not an object/)
  })

  it('enforces the cell cap per call, set_cells, append_rows and formats together', async () => {
    const buf = await basic()
    // 100 rows of 1,000 columns: the cap is on cells, and a result must also fit the preview's XML limit.
    const grid = (n: number): DocumentEditCell[][] => Array.from({ length: Math.ceil(n / 1000) }, (_, r) => Array.from({ length: Math.min(1000, n - r * 1000) }, (_, c) => r * 1000 + c))
    const e = await refusal(buf, one(cells('Data', 'A1', grid(EDIT_DOCUMENT_CELLS_MAX + 1))))
    expect(e.message).toMatch(/100,000 cells/)
    const split = await refusal(buf, [cells('Data', 'A1', grid(EDIT_DOCUMENT_CELLS_MAX)), { op: 'append_rows', sheet: 'Data', rows: [[1]] }])
    expect(split.message).toMatch(/100,000 cells/)
    const r = await editXlsx(buf, one(cells('Data', 'A1', grid(EDIT_DOCUMENT_CELLS_MAX))))
    expect(r.summary[0]).toBe(`Set ${EDIT_DOCUMENT_CELLS_MAX} cells on "Data" from A1 to ALL100.`)
    expect((await open(r.buffer)).getWorksheet('Data')!.getCell('ALL100').value).toBe(EDIT_DOCUMENT_CELLS_MAX - 1)
  }, 60_000)

  it('refuses a result too big for OrgAI to open again instead of writing it', async () => {
    // 100,000 rows of one number each is about 10 MB of sheet XML, over the 8 MB the preview and this editor load.
    const e = await refusal(await basic(), one(cells('Data', 'A1', Array.from({ length: EDIT_DOCUMENT_CELLS_MAX }, (_, i) => [i]))))
    expect(e.message).toMatch(/too large for OrgAI to open or preview again/)
  }, 60_000)

  it('bounds the text of one call', async () => {
    const buf = await basic()
    const big = 'x'.repeat(30_000)
    const e = await refusal(buf, one(cells('Data', 'A1', Array.from({ length: 200 }, () => [big]))))
    expect(e.message).toMatch(/characters of text/)
  })

  it('returns nothing when a later operation fails', async () => {
    const buf = await basic()
    const before = Buffer.from(buf)
    let result: unknown
    let error: unknown
    try {
      result = await editXlsx(buf, [cells('Data', 'A1', [['changed']]), { op: 'add_sheet', name: 'New' }, { op: 'delete_sheet', sheet: 'Nope' }])
    } catch (e) {
      error = e
    }
    expect(result).toBeUndefined()
    expect(error).toBeInstanceOf(EditRefusal)
    expect((error as EditRefusal).message).toMatch(/operation 3 \(delete_sheet\)/)
    expect(buf.equals(before)).toBe(true)
  })

  it('refuses a sheet that is protected in Excel', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Locked')
    ws.getCell('A1').value = 1
    await ws.protect('pw', {})
    wb.addWorksheet('Free')
    const buf = await write(wb)
    for (const op of [cells('Locked', 'A1', [[2]]), { op: 'append_rows', sheet: 'Locked', rows: [[1]] }, { op: 'set_number_format', sheet: 'Locked', range: 'A1', format: '0' }, { op: 'set_column_width', sheet: 'Locked', column: 'A', width: 5 }, { op: 'rename_sheet', sheet: 'Locked', name: 'X' }, { op: 'delete_sheet', sheet: 'Locked' }] as Op[]) {
      const e = await refusal(buf, one(op))
      expect(e.message).toMatch(/protected in Excel/)
      expect(e.data).toEqual(['Locked'])
    }
    const ok = await editXlsx(buf, [cells('Free', 'A1', [['fine']]), { op: 'add_sheet', name: 'More' }])
    // the lock itself is kept
    expect(await sheetXml(ok.buffer, 1)).toMatch(/<sheetProtection[^>]*sheet="1"/)
  })
})

describe('keeps an ordinary workbook', () => {
  /** Comments, a link, merged cells, validation, conditional formats, a frozen pane, a filter, a print area, a picture and a hidden sheet. */
  async function rich(): Promise<Buffer> {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Data')
    ws.addRow(['a', 'b', 'c'])
    ws.addRow([1, 2, 3])
    ws.addRow([4, 5, { formula: 'SUM(A3:B3)', result: 9 }])
    ws.mergeCells('E1:F2')
    ws.views = [{ state: 'frozen', ySplit: 1 }]
    ws.getCell('A1').note = 'a comment'
    ws.getCell('A2').dataValidation = { type: 'list', allowBlank: true, formulae: ['"x,y"'] }
    ws.addConditionalFormatting({ ref: 'A2:C3', rules: [{ type: 'cellIs', priority: 1, operator: 'greaterThan', formulae: [2], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFF0000' } } } }] })
    ws.getCell('B1').value = { text: 'link', hyperlink: 'https://example.com' }
    ws.autoFilter = 'A1:C1'
    ws.getCell('B2').numFmt = '0.00%'
    ws.getColumn(2).width = 30
    ws.properties.tabColor = { argb: 'FF00FF00' }
    ws.pageSetup.printArea = 'A1:C3'
    ws.pageSetup.orientation = 'landscape'
    wb.definedNames.add('Data!$A$1:$B$2', 'MyRange')
    const id = wb.addImage({ buffer: PNG as unknown as ExcelJS.Buffer, extension: 'png' })
    ws.addImage(id, 'A5:B6')
    wb.addWorksheet('Two', { state: 'hidden' })
    return write(wb)
  }

  it('is not refused and every feature survives an unrelated edit', async () => {
    const buf = await rich()
    const r = await editXlsx(buf, one(cells('Data', 'A10', [['added']])))
    const z = await JSZip.loadAsync(r.buffer)
    const names = Object.keys(z.files)
    expect(names).toEqual(expect.arrayContaining(['xl/comments1.xml', 'xl/drawings/drawing1.xml', 'xl/media/image1.png']))
    const wb = await open(r.buffer)
    const ws = wb.getWorksheet('Data')!
    expect(ws.getCell('A10').value).toBe('added')
    expect(ws.getCell('A1').note).toBeTruthy()
    expect(ws.getCell('A2').dataValidation).toMatchObject({ type: 'list' })
    expect(ws.getCell('B1').value).toMatchObject({ text: 'link', hyperlink: 'https://example.com' })
    expect(ws.getCell('E1').isMerged).toBe(true)
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })
    expect(ws.autoFilter).toBeTruthy()
    expect(ws.getCell('B2').numFmt).toBe('0.00%')
    expect(ws.getColumn(2).width).toBe(30)
    expect(ws.pageSetup.orientation).toBe('landscape')
    expect(ws.pageSetup.printArea).toBeTruthy()
    expect(ws.getImages()).toHaveLength(1)
    expect((ws.getCell('C3').value as { formula: string; result: number }).formula).toBe('SUM(A3:B3)')
    expect(await z.file('xl/worksheets/sheet1.xml')!.async('string')).toMatch(/<conditionalFormatting sqref="A2:C3"/)
    expect(wb.getWorksheet('Two')!.state).toBe('hidden')
    expect(await z.file('xl/workbook.xml')!.async('string')).toMatch(/<definedName name="MyRange">/)
  })

  it('lets an Excel-style sheet through: x14ac attributes, pageSetUpPr, selection, printer settings rel', async () => {
    const buf = await mutate(await basic(), async (z) => {
      z.file(
        'xl/worksheets/sheet1.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="x14ac xr xr2 xr3" xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac" xmlns:xr="http://schemas.microsoft.com/office/spreadsheetml/2014/revision" xr:uid="{00000000-0001-0000-0000-000000000000}">' +
          '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:B2"/><sheetViews><sheetView tabSelected="1" workbookViewId="0"><selection activeCell="B2" sqref="B2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15" x14ac:dyDescent="0.25"/>' +
          '<cols><col min="1" max="1" width="20.7109375" customWidth="1"/></cols><sheetData><row r="1" spans="1:2" x14ac:dyDescent="0.25"><c r="A1" t="inlineStr"><is><t>hello</t></is></c><c r="B1"><v>2</v></c></row></sheetData>' +
          '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait" r:id="rId1"/></worksheet>'
      )
      await addPart(z, 'xl/printerSettings/printerSettings1.bin', 'BIN')
      await addRel(z, 'xl/worksheets/_rels/sheet1.xml.rels', 'rId1', 'printerSettings', '../printerSettings/printerSettings1.bin')
    })
    const r = await editXlsx(buf, one(cells('Data', 'C1', [['x']])))
    const ws = (await open(r.buffer)).getWorksheet('Data')!
    expect(ws.getCell('A1').value).toBe('hello')
    expect(ws.getCell('C1').value).toBe('x')
    expect(ws.pageSetup.paperSize).toBe(9)
    expect(r.notes.join(' ')).toMatch(/Printer settings/)
  })

  it('notes the cache and device parts it drops, and nothing else', async () => {
    const buf = await mutate(await basic(), async (z) => {
      await addPart(z, 'xl/calcChain.xml', '<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="A1" i="1"/></calcChain>', 'application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml')
      await addRel(z, 'xl/_rels/workbook.xml.rels', 'rId90', 'calcChain', 'calcChain.xml')
      await addPart(z, 'docProps/thumbnail.jpeg', 'JPG')
      await addRel(z, '_rels/.rels', 'rId91', 'thumbnail', 'docProps/thumbnail.jpeg')
    })
    const r = await editXlsx(buf, one(cells('Data', 'A9', [['x']])))
    expect(r.notes.some((n) => /calcChain/.test(n))).toBe(true)
    expect(r.notes.some((n) => /thumbnail/.test(n))).toBe(true)
    const z = await JSZip.loadAsync(r.buffer)
    expect(z.file('xl/calcChain.xml')).toBeNull()
    expect(z.file('docProps/thumbnail.jpeg')).toBeNull()
  })

  it('drops the hidden per-sheet filter name instead of making it a visible global one', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Data')
    ws.addRow(['a', 'b'])
    ws.addRow([1, 2])
    ws.autoFilter = 'A1:B1'
    const buf = await mutate(await write(wb), async (z) => {
      let w = await z.file('xl/workbook.xml')!.async('string')
      w = w.includes('<definedNames>') ? w.replace('</definedNames>', '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Data!$A$1:$B$2</definedName></definedNames>') : w.replace('</sheets>', '</sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Data!$A$1:$B$2</definedName></definedNames>')
      z.file('xl/workbook.xml', w)
    })
    const r = await editXlsx(buf, one(cells('Data', 'A3', [[3, 4]])))
    const out = await JSZip.loadAsync(r.buffer)
    expect(await out.file('xl/workbook.xml')!.async('string')).not.toContain('_FilterDatabase')
    expect(await out.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('<autoFilter ref="A1:B1"')
  })
})

describe('blockers: parts exceljs would drop', () => {
  const add = (name: string, ct?: string) => async (z: JSZip): Promise<void> => addPart(z, name, '<x/>', ct)
  const cases: Array<[string, string, (z: JSZip) => Promise<void>]> = [
    ['charts', 'xl/charts/chart1.xml', add('xl/charts/chart1.xml', 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml')],
    ['chart sheets', 'xl/chartsheets/sheet1.xml', add('xl/chartsheets/sheet1.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.chartsheet+xml')],
    ['pivot tables', 'xl/pivotTables/pivotTable1.xml', add('xl/pivotTables/pivotTable1.xml')],
    ['pivot tables', 'xl/pivotCache/pivotCacheDefinition1.xml', add('xl/pivotCache/pivotCacheDefinition1.xml')],
    ['links to other workbooks', 'xl/externalLinks/externalLink1.xml', add('xl/externalLinks/externalLink1.xml')],
    ['slicers', 'xl/slicers/slicer1.xml', add('xl/slicers/slicer1.xml')],
    ['slicers', 'xl/slicerCaches/slicerCache1.xml', add('xl/slicerCaches/slicerCache1.xml')],
    ['timelines', 'xl/timelines/timeline1.xml', add('xl/timelines/timeline1.xml')],
    ['timelines', 'xl/timelineCaches/timelineCache1.xml', add('xl/timelineCaches/timelineCache1.xml')],
    ['threaded comments', 'xl/threadedComments/threadedComment1.xml', add('xl/threadedComments/threadedComment1.xml')],
    ['threaded comments', 'xl/persons/person.xml', add('xl/persons/person.xml')],
    ['form controls', 'xl/ctrlProps/ctrlProp1.xml', add('xl/ctrlProps/ctrlProp1.xml')],
    ['ActiveX controls', 'xl/activeX/activeX1.xml', add('xl/activeX/activeX1.xml')],
    ['custom XML data', 'customXml/item1.xml', add('customXml/item1.xml')],
    ['custom document properties', 'docProps/custom.xml', add('docProps/custom.xml', 'application/vnd.openxmlformats-officedocument.custom-properties+xml')],
    ['embedded objects', 'xl/embeddings/oleObject1.bin', add('xl/embeddings/oleObject1.bin')],
    ['data connections', 'xl/queryTables/queryTable1.xml', add('xl/queryTables/queryTable1.xml')],
    ['data connections', 'xl/connections.xml', add('xl/connections.xml')],
    ['dynamic array formulas', 'xl/metadata.xml', add('xl/metadata.xml')],
    ['pictures in cells', 'xl/richData/rdrichvalue.xml', add('xl/richData/rdrichvalue.xml')],
    ['macros', 'xl/vbaProject.bin', add('xl/vbaProject.bin')],
    ['SmartArt diagrams', 'xl/diagrams/data1.xml', add('xl/diagrams/data1.xml')],
    ['a data model', 'xl/model/item.data', add('xl/model/item.data')],
    ['pictures in a format OrgAI cannot keep', 'xl/media/image1.emf', add('xl/media/image1.emf')],
    ["content OrgAI's editor does not know how to keep", 'xl/somethingNew/part1.xml', add('xl/somethingNew/part1.xml')]
  ]
  for (const [what, part, fn] of cases) {
    it(`refuses ${part}`, async () => {
      const e = await refusal(await mutate(await basic(), fn), one(cells('Data', 'A9', [['x']])))
      expect(e.message).toContain(`This workbook has ${what === 'custom document properties' ? 'custom document properties (such as a sensitivity label)' : what}`)
      expect(e.message).toMatch(/would drop or damage\. Edit it in Excel, or ask the user to; read_document still reads it\.$/)
      expect(e.data).toContain(part)
      expect(e.message).not.toContain(part)
    })
  }

  it('names several blockers in one sentence and caps the data', async () => {
    const buf = await mutate(await basic(), async (z) => {
      for (let i = 1; i <= 20; i++) await addPart(z, `xl/charts/chart${i}.xml`, '<x/>')
      await addPart(z, 'xl/pivotTables/p.xml', '<x/>')
      await addPart(z, 'customXml/item1.xml', '<x/>')
    })
    const e = await refusal(buf, one(cells('Data', 'A9', [['x']])))
    expect(e.message).toMatch(/has charts, pivot tables and custom XML data, which/)
    expect(e.data.length).toBeLessThanOrEqual(12)
  })

  it('refuses a relationship type it cannot keep even with no part behind it (external OLE or link)', async () => {
    const buf = await mutate(await basic(), (z) => addRel(z, 'xl/worksheets/_rels/sheet1.xml.rels', 'rId77', 'oleObject', 'file:///C:/x.xls', true))
    const e = await refusal(buf, one(cells('Data', 'A9', [['x']])))
    expect(e.message).toMatch(/relationships OrgAI's editor does not keep/)
    expect(e.data).toEqual(['xl/worksheets/_rels/sheet1.xml.rels: oleObject'])
  })

  it('refuses Excel tables (header row, filter buttons and calculated columns do not survive exceljs)', async () => {
    const table =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="T1" displayName="T1" ref="A1:C3" totalsRowShown="0"><autoFilter ref="A1:C3"/><tableColumns count="3"><tableColumn id="1" name="Name"/><tableColumn id="2" name="Qty"/><tableColumn id="3" name="Price"/></tableColumns><tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>'
    const buf = await mutate(await basic(), async (z) => {
      await addPart(z, 'xl/tables/table1.xml', table, 'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml')
      await addRel(z, 'xl/worksheets/_rels/sheet1.xml.rels', 'rId5', 'table', '../tables/table1.xml')
      const s = await z.file('xl/worksheets/sheet1.xml')!.async('string')
      z.file('xl/worksheets/sheet1.xml', s.replace('</worksheet>', '<tableParts count="1"><tablePart r:id="rId5"/></tableParts></worksheet>'))
    })
    const e = await refusal(buf, one(cells('Data', 'A9', [['x']])))
    expect(e.message).toContain('has Excel tables')
    expect(e.data).toContain('xl/tables/table1.xml')
    // the reason, shown against exceljs itself: an Excel table without headerRowCount comes back with the header row OFF
    const wb = await open(buf)
    const out = await JSZip.loadAsync(Buffer.from(await wb.xlsx.writeBuffer()))
    const t = await out.file('xl/tables/table1.xml')!.async('string')
    expect(t).toContain('headerRowCount="0"')
    expect(t).toContain('hiddenButton="1"')
  })
})

describe('blockers: parts that stay but would be damaged', () => {
  const drawingFor = (inner: string): string =>
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">${inner}</xdr:wsDr>`
  const anchor = (inner: string, kind = 'twoCellAnchor'): string =>
    kind === 'absoluteAnchor'
      ? `<xdr:absoluteAnchor><xdr:pos x="0" y="0"/><xdr:ext cx="100" cy="100"/>${inner}<xdr:clientData/></xdr:absoluteAnchor>`
      : `<xdr:${kind}><xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>4</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>${inner}<xdr:clientData/></xdr:${kind}>`
  const pic = (opts: { cnv?: string; blipExtra?: string; fillExtra?: string; sp?: string; cnvInner?: string } = {}): string =>
    `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Picture 1"${opts.cnv ?? ''}>${opts.cnvInner ?? ''}</xdr:cNvPr><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1">${opts.blipExtra ?? ''}</a:blip>${opts.fillExtra ?? ''}<a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr>${opts.sp ?? '<a:xfrm><a:off x="0" y="0"/><a:ext cx="10" cy="10"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'}</xdr:spPr></xdr:pic>`
  const sp = '<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="3" name="Box"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr><xdr:txBody><a:bodyPr/><a:p><a:r><a:t>text box</a:t></a:r></a:p></xdr:txBody></xdr:sp>'
  const grp = '<xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="4" name="G"/><xdr:cNvGrpSpPr/></xdr:nvGrpSpPr><xdr:grpSpPr/></xdr:grpSp>'
  const cxn = '<xdr:cxnSp macro=""><xdr:nvCxnSpPr><xdr:cNvPr id="5" name="C"/><xdr:cNvCxnSpPr/></xdr:nvCxnSpPr><xdr:spPr><a:prstGeom prst="line"><a:avLst/></a:prstGeom></xdr:spPr></xdr:cxnSp>'
  const frame = '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="6" name="Chart"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId9"/></a:graphicData></a:graphic></xdr:graphicFrame>'

  /** A workbook whose first sheet has this drawing (its picture rel points at a real png). */
  async function withDrawing(inner: string): Promise<Buffer> {
    return mutate(await basic(), async (z) => {
      await addPart(z, 'xl/drawings/drawing1.xml', drawingFor(inner), 'application/vnd.openxmlformats-officedocument.drawing+xml')
      z.file('xl/media/image1.png', PNG)
      await addRel(z, 'xl/drawings/_rels/drawing1.xml.rels', 'rId1', 'image', '../media/image1.png')
      await addRel(z, 'xl/worksheets/_rels/sheet1.xml.rels', 'rId8', 'drawing', '../drawings/drawing1.xml')
      const s = await z.file('xl/worksheets/sheet1.xml')!.async('string')
      z.file('xl/worksheets/sheet1.xml', s.replace('</worksheet>', '<drawing r:id="rId8"/></worksheet>'))
    })
  }
  const shapesNoun = 'shapes, text boxes, charts or other drawings (not plain pictures)'
  const picNoun = 'pictures with cropping, rotation, borders or other effects'

  it('accepts a plain picture, in a two-cell or a one-cell anchor, and keeps it', async () => {
    for (const kind of ['twoCellAnchor', 'oneCellAnchor']) {
      const inner = kind === 'oneCellAnchor' ? '<xdr:oneCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="100" cy="100"/>' + pic() + '<xdr:clientData/></xdr:oneCellAnchor>' : anchor(pic(), kind)
      const r = await editXlsx(await withDrawing(inner), one(cells('Data', 'A9', [['x']])))
      expect((await open(r.buffer)).getWorksheet('Data')!.getImages()).toHaveLength(1)
    }
  })

  it('refuses shapes, text boxes, groups, connectors, chart frames and absolute anchors beside a picture', async () => {
    for (const inner of [anchor(sp), anchor(grp), anchor(cxn), anchor(frame), anchor(sp, 'oneCellAnchor'), anchor(pic(), 'absoluteAnchor'), `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="a14">${anchor(pic())}</mc:Choice></mc:AlternateContent>`]) {
      const buf = await withDrawing(anchor(pic()) + inner)
      const e = await refusal(buf, one(cells('Data', 'A9', [['x']])))
      expect(e.message, inner.slice(0, 40)).toContain(shapesNoun)
      expect(e.data).toContain('xl/drawings/drawing1.xml')
    }
  })

  it('shows exceljs really drops what the drawing check refuses (shape text, extra anchors)', async () => {
    const buf = await withDrawing(anchor(pic()) + anchor(sp))
    const wb = await open(buf)
    const out = await JSZip.loadAsync(Buffer.from(await wb.xlsx.writeBuffer()))
    const d = await out.file('xl/drawings/drawing1.xml')!.async('string')
    expect(d).not.toContain('text box')
    expect(d.match(/<xdr:twoCellAnchor/g)).toHaveLength(1)
  })

  it('refuses pictures with cropping, rotation, flips, borders, effects or a link', async () => {
    const inners = [
      pic({ fillExtra: '<a:srcRect l="10000"/>' }),
      pic({ sp: '<a:xfrm rot="5400000"><a:off x="0" y="0"/><a:ext cx="10" cy="10"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' }),
      pic({ sp: '<a:xfrm flipH="1"><a:off x="0" y="0"/><a:ext cx="10" cy="10"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' }),
      pic({ sp: '<a:xfrm><a:off x="0" y="0"/><a:ext cx="10" cy="10"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln w="9525"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:ln>' }),
      pic({ sp: '<a:xfrm><a:off x="0" y="0"/><a:ext cx="10" cy="10"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>' }),
      pic({ blipExtra: '<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"/></a:extLst>' }),
      pic({ cnvInner: '<a:hlinkClick r:id="rId1"/>' })
    ]
    for (const inner of inners) {
      const e = await refusal(await withDrawing(anchor(inner)), one(cells('Data', 'A9', [['x']])))
      expect(e.message, inner.slice(0, 120)).toContain(picNoun)
    }
  })

  it('keeps going when a picture has alt text but says it was not kept', async () => {
    const r = await editXlsx(await withDrawing(anchor(pic({ cnv: ' descr="A chart of sales"' }))), one(cells('Data', 'A9', [['x']])))
    expect(r.notes.join(' ')).toMatch(/alt text was not kept/)
  })

  it('refuses a legacy drawing with a button or a picture shape, accepts one with notes', async () => {
    const vml = (inner: string): string => `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel"><v:shapetype id="_x0000_t202"/>${inner}</xml>`
    const note = '<v:shape id="_x0000_s1025" type="#_x0000_t202"><x:ClientData ObjectType="Note"><x:Row>0</x:Row><x:Column>0</x:Column></x:ClientData></v:shape>'
    const button = '<v:shape id="_x0000_s1026" type="#_x0000_t201"><x:ClientData ObjectType="Button"/></v:shape>'
    const picture = '<v:shape id="_x0000_s1027" type="#_x0000_t75"><v:imagedata o:relid="rId1"/></v:shape>'
    const basicBuf = await basic()
    const withVml = (body: string): Promise<Buffer> =>
      mutate(basicBuf, async (z) => {
        await addPart(z, 'xl/drawings/vmlDrawing1.vml', body)
        await addRel(z, 'xl/worksheets/_rels/sheet1.xml.rels', 'rId6', 'vmlDrawing', '../drawings/vmlDrawing1.vml')
        const s = await z.file('xl/worksheets/sheet1.xml')!.async('string')
        z.file('xl/worksheets/sheet1.xml', s.replace('</worksheet>', '<legacyDrawing r:id="rId6"/></worksheet>'))
      })
    for (const body of [vml(note + button), vml(note + picture), vml(button)]) {
      const e = await refusal(await withVml(body), one(cells('Data', 'A9', [['x']])))
      expect(e.message).toContain('form controls, buttons or pictures in a legacy drawing')
      expect(e.data).toEqual(['xl/drawings/vmlDrawing1.vml'])
    }
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('N')
    ws.getCell('A1').value = 'text'
    ws.getCell('A1').note = 'kept note'
    const r = await editXlsx(await write(wb), one(cells('N', 'B1', [['x']])))
    expect((await open(r.buffer)).getWorksheet('N')!.getCell('A1').note).toBeTruthy()
  })

  it('refuses a note on an empty cell, which exceljs does not load and would lose', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('N')
    ws.getCell('B2').value = 1
    ws.getCell('A1').note = 'a note on nothing'
    const buf = await write(wb)
    const e = await refusal(buf, one(cells('N', 'C1', [['x']])))
    expect(e.message).toContain('notes (comments) on empty cells')
    expect(e.data).toEqual(['sheet 1: legacyDrawing'])
    // the reason: loading and saving with exceljs alone loses it
    const again = new ExcelJS.Workbook()
    await again.xlsx.load(buf as unknown as ExcelJS.Buffer)
    const out = await JSZip.loadAsync(Buffer.from(await again.xlsx.writeBuffer()))
    expect(Object.keys(out.files).some((n) => n.startsWith('xl/comments'))).toBe(false)
  })
})

describe('blockers: sheet and workbook XML', () => {
  const inSheet = (tail: string, before = '</worksheet>') => (buf: Promise<Buffer> | Buffer) =>
    Promise.resolve(buf).then((b) =>
      mutate(b, async (z) => {
        const s = await z.file('xl/worksheets/sheet1.xml')!.async('string')
        z.file('xl/worksheets/sheet1.xml', s.replace(before, tail + before))
      })
    )
  const kinds: Array<[string, string, string, string?]> = [
    ['extLst', '<extLst><ext uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:dataValidations count="0"/></ext></extLst>', 'newer Excel features'],
    ['AlternateContent', '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="x14"/></mc:AlternateContent>', 'form controls or newer drawing features'],
    ['controls', '<controls><control shapeId="1" r:id="rId9"/></controls>', 'form controls'],
    ['oleObjects', '<oleObjects><oleObject progId="x" shapeId="1"/></oleObjects>', 'embedded objects'],
    ['legacyDrawingHF', '<legacyDrawingHF r:id="rId9"/>', 'header or footer pictures'],
    ['picture', '<picture r:id="rId9"/>', 'a sheet background picture'],
    ['scenarios', '<scenarios><scenario name="s" count="1" user="u"><inputCells r="A1" val="1"/></scenario></scenarios>', 'scenarios', '<pageMargins'],
    ['protectedRanges', '<protectedRanges><protectedRange sqref="A1" name="r"/></protectedRanges>', 'protected ranges', '<pageMargins'],
    ['customSheetViews', '<customSheetViews><customSheetView guid="{00000000-0000-0000-0000-000000000001}"/></customSheetViews>', 'custom sheet views', '<pageMargins'],
    ['dataConsolidate', '<dataConsolidate/>', 'sheet settings that OrgAI cannot keep', '<pageMargins'],
    ['customProperties', '<customProperties><customPr name="x"/></customProperties>', 'sheet settings that OrgAI cannot keep'],
    ['smartTags', '<smartTags><cellSmartTags r="A1"><cellSmartTag type="0"/></cellSmartTags></smartTags>', 'sheet settings that OrgAI cannot keep'],
    ['webPublishItems', '<webPublishItems count="1"><webPublishItem id="1" divId="d" sourceType="sheet" destinationFile="x.htm"/></webPublishItems>', 'sheet settings that OrgAI cannot keep']
  ]
  for (const [el, xml, noun, before] of kinds) {
    it(`refuses a sheet element exceljs drops: ${el}`, async () => {
      const buf = await inSheet(xml, before)(basic())
      const e = await refusal(buf, one(cells('Data', 'A9', [['x']])))
      expect(e.message).toContain(noun)
      expect(e.data.join(' ')).toMatch(/sheet 1: /)
    })
  }

  it('drops only hint elements, with a note: ignoredErrors, phoneticPr, sheetCalcPr, cellWatches, sortState, breaks', async () => {
    let buf = await basic()
    for (const [xml, before] of [
      ['<sheetCalcPr fullCalcOnLoad="1"/>', '<pageMargins'],
      ['<sortState ref="A1:A2"><sortCondition ref="A1:A2"/></sortState>', '<pageMargins'],
      ['<phoneticPr fontId="1"/>', '<pageMargins'],
      ['<rowBreaks count="1" manualBreakCount="1"><brk id="5" max="16383" man="1"/></rowBreaks>', '</worksheet>'],
      ['<ignoredErrors><ignoredError sqref="A1" numberStoredAsText="1"/></ignoredErrors>', '</worksheet>'],
      ['<cellWatches><cellWatch r="A1"/></cellWatches>', '</worksheet>']
    ] as const) buf = await inSheet(xml, before)(buf)
    const r = await editXlsx(buf, one(cells('Data', 'A9', [['x']])))
    expect(r.notes.join(' ')).toMatch(/sheet hints were dropped/)
    expect(r.notes.join(' ')).toMatch(/ignoredErrors/)
    expect((await open(r.buffer)).getWorksheet('Data')!.getCell('A9').value).toBe('x')
  })

  it('refuses dynamic array cells, rich values and data tables', async () => {
    const withCells = (row: string): Promise<Buffer> =>
      basic().then((b) =>
        mutate(b, async (z) => {
          const s = await z.file('xl/worksheets/sheet1.xml')!.async('string')
          z.file('xl/worksheets/sheet1.xml', s.replace('<sheetData>', `<sheetData>${row}`))
        })
      )
    for (const [row, noun] of [
      ['<row r="20"><c r="A20" cm="1"><f t="array" ref="A20:A21">SEQUENCE(2)</f><v>1</v></c></row>', 'dynamic array or rich value cells'],
      ['<row r="20"><c r="A20" t="e" vm="1"><v>#VALUE!</v></c></row>', 'dynamic array or rich value cells'],
      ['<row r="20"><c r="A20"><f t="dataTable" ref="A20:B21" dt2D="1" dtr="1" r1="A1" r2="B1"/><v>1</v></c></row>', 'what-if data tables']
    ]) {
      expect((await refusal(await withCells(row), one(cells('Data', 'A9', [['x']])))).message).toContain(noun)
    }
  })

  const inWorkbook = (find: string, replacement: string) => async (z: JSZip): Promise<void> => {
    const w = await z.file('xl/workbook.xml')!.async('string')
    if (!w.includes(find)) throw new Error(`fixture: ${find} not in workbook.xml`)
    z.file('xl/workbook.xml', w.replace(find, replacement))
  }

  it('refuses workbook elements exceljs drops', async () => {
    const tests: Array<[string, string]> = [
      ['<workbookProtection lockStructure="1"/>', 'workbook structure protection'],
      ['<fileSharing readOnlyRecommended="1"/>', 'a write-reservation or read-only recommendation'],
      ['<customWorkbookViews><customWorkbookView name="v" guid="{00000000-0000-0000-0000-000000000001}" windowWidth="1" windowHeight="1"/></customWorkbookViews>', 'custom workbook views'],
      ['<oleSize ref="A1:B2"/>', 'an embedded object size'],
      ['<webPublishing/>', 'web publishing settings'],
      ['<extLst><ext uri="{BBE1A952-AA13-448e-AADC-164F8A28A991}"/></extLst>', 'newer Excel features in the workbook'],
      ['<somethingNew/>', 'workbook settings OrgAI cannot keep']
    ]
    for (const [xml, noun] of tests) {
      const buf = await mutate(await basic(), inWorkbook('<sheets>', `${xml}<sheets>`))
      expect((await refusal(buf, one(cells('Data', 'A9', [['x']])))).message, xml).toContain(noun)
    }
  })

  it('lets through the workbook elements Excel always writes that hold nothing worth keeping', async () => {
    const buf = await mutate(await basic(), inWorkbook('<sheets>', '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="x15"><x15ac:absPath xmlns:x15ac="http://schemas.microsoft.com/office/spreadsheetml/2010/11/ac" url="C:\\Users\\me\\"/></mc:Choice></mc:AlternateContent><xr:revisionPtr xmlns:xr="http://schemas.microsoft.com/office/spreadsheetml/2014/revision" revIDLastSave="0"/><sheets>'))
    const withExt = await mutate(buf, inWorkbook('</workbook>', '<extLst><ext uri="{140A7094-0E35-4892-8432-C4D2E57EDEB5}" xmlns:x15="http://schemas.microsoft.com/office/spreadsheetml/2010/11/main"><x15:workbookPr chartTrackingRefBase="1"/></ext></extLst></workbook>'))
    const r = await editXlsx(withExt, one(cells('Data', 'A9', [['x']])))
    expect((await open(r.buffer)).getWorksheet('Data')!.getCell('A9').value).toBe('x')
    expect(Buffer.from(await JSZip.loadAsync(r.buffer).then((z) => z.file('xl/workbook.xml')!.async('string'))).toString()).not.toContain('absPath')
  })

  it('refuses an AlternateContent in the workbook that holds more than a path', async () => {
    const buf = await mutate(await basic(), inWorkbook('<sheets>', '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="x15"><x15:something xmlns:x15="http://schemas.microsoft.com/office/spreadsheetml/2010/11/main"/></mc:Choice></mc:AlternateContent><sheets>'))
    expect((await refusal(buf, one(cells('Data', 'A9', [['x']])))).message).toContain('settings in the workbook that OrgAI cannot keep')
  })

  it('refuses a workbook whose calculation settings would change', async () => {
    const tests: Array<[string, string]> = [
      ['calcMode="manual"', 'calcMode'],
      ['iterate="1"', 'iterate'],
      ['iterate="1" iterateCount="50"', 'iterateCount'],
      ['iterateDelta="0.01"', 'iterateDelta'],
      ['fullPrecision="0"', 'fullPrecision'],
      ['refMode="R1C1"', 'refMode']
    ]
    for (const [attrs, name] of tests) {
      const buf = await mutate(await basic(), async (z) => {
        const w = await z.file('xl/workbook.xml')!.async('string')
        z.file('xl/workbook.xml', /<calcPr[^>]*\/>/.test(w) ? w.replace(/<calcPr[^>]*\/>/, `<calcPr calcId="171027" ${attrs}/>`) : w.replace('</workbook>', `<calcPr calcId="171027" ${attrs}/></workbook>`))
      })
      const e = await refusal(buf, one(cells('Data', 'A9', [['x']])))
      expect(e.message, attrs).toContain(name)
      expect(e.message).toContain('calculation setting')
    }
  })

  it('lets through calcPr values that equal the defaults, however they are written', async () => {
    const buf = await mutate(await basic(), async (z) => {
      const w = await z.file('xl/workbook.xml')!.async('string')
      z.file('xl/workbook.xml', w.replace(/<calcPr[^>]*\/>/, '<calcPr calcId="191029" calcMode="auto" iterate="0" iterateCount="100" iterateDelta="1E-3" fullPrecision="true" refMode="A1" fullCalcOnLoad="1"/>'))
    })
    const r = await editXlsx(buf, one(cells('Data', 'A9', [['x']])))
    expect((await open(r.buffer)).getWorksheet('Data')!.getCell('A9').value).toBe('x')
  })

  it('refuses a custom color palette and notes flattened named styles', async () => {
    const pal = await mutate(await basic(), async (z) => {
      const s = await z.file('xl/styles.xml')!.async('string')
      z.file('xl/styles.xml', s.replace('</styleSheet>', '<colors><indexedColors><rgbColor rgb="FF000000"/></indexedColors></colors></styleSheet>'))
    })
    expect((await refusal(pal, one(cells('Data', 'A9', [['x']])))).message).toContain('a custom color palette')
    const named = await mutate(await basic(), async (z) => {
      const s = await z.file('xl/styles.xml')!.async('string')
      z.file('xl/styles.xml', s.replace(/<cellStyles[\s\S]*?<\/cellStyles>/, '<cellStyles count="2"><cellStyle name="Normal" xfId="0" builtinId="0"/><cellStyle name="Heading 1" xfId="0" builtinId="16"/></cellStyles>'))
    })
    expect((await editXlsx(named, one(cells('Data', 'A9', [['x']])))).notes.join(' ')).toMatch(/Named cell styles/)
  })
})

describe('defined names', () => {
  const withNames = async (body: string): Promise<Buffer> =>
    mutate(await basic(), async (z) => {
      const w = await z.file('xl/workbook.xml')!.async('string')
      z.file('xl/workbook.xml', w.includes('<definedNames>') ? w.replace('<definedNames>', `<definedNames>${body}`) : w.replace('</sheets>', `</sheets><definedNames>${body}</definedNames>`))
    })

  it('keeps names with one absolute reference and print areas', async () => {
    const buf = await withNames(
      '<definedName name="Total">Data!$A$1:$B$2</definedName><definedName name="Sheeted">\'Other\'!$A$1</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">Data!$A$1:$C$3</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">Data!$1:$1</definedName>'
    )
    const r = await editXlsx(buf, one(cells('Data', 'A9', [['x']])))
    const w = await (await JSZip.loadAsync(r.buffer)).file('xl/workbook.xml')!.async('string')
    expect(w).toMatch(/<definedName name="Total">Data!\$A\$1:\$B\$2<\/definedName>/)
    expect(w).toMatch(/<definedName name="Sheeted">[^<]*Other[^<]*!\$A\$1<\/definedName>/)
    expect(w).toMatch(/<definedName name="_xlnm\.Print_Area" localSheetId="0">/)
    expect(w).toMatch(/<definedName name="_xlnm\.Print_Titles" localSheetId="0">/)
  })

  it('refuses every shape of name exceljs rewrites or drops', async () => {
    const bad: Array<[string, string]> = [
      ['<definedName name="Scoped" localSheetId="1">Other!$A$1</definedName>', 'Scoped'],
      ['<definedName name="Hid" hidden="1">Data!$A$1</definedName>', 'Hid'],
      ['<definedName name="Cmt" comment="c">Data!$A$1</definedName>', 'Cmt'],
      ['<definedName name="Const">0.5</definedName>', 'Const'],
      ['<definedName name="Txt">"abc"</definedName>', 'Txt'],
      ['<definedName name="Fn">SUM(Data!$A$1:$B$1)</definedName>', 'Fn'],
      ['<definedName name="Plus">Data!$A$1+1</definedName>', 'Plus'],
      ['<definedName name="Union">Data!$A$1,Data!$B$1</definedName>', 'Union'],
      ['<definedName name="Cols">Data!$A:$B</definedName>', 'Cols'],
      ['<definedName name="Rows">Data!$1:$2</definedName>', 'Rows'],
      ['<definedName name="Rel">Data!A1</definedName>', 'Rel'],
      ['<definedName name="Ext">[1]Sheet1!$A$1</definedName>', 'Ext'],
      ['<definedName name="Ref">#REF!</definedName>', 'Ref'],
      ['<definedName name="_xlnm.Print_Area" localSheetId="0" hidden="1">Data!$A$1:$C$3</definedName>', '_xlnm.Print_Area'],
      ['<definedName name="_xlnm.Criteria" localSheetId="0">Data!$A$1</definedName>', '_xlnm.Criteria']
    ]
    for (const [xml, name] of bad) {
      const e = await refusal(await withNames(xml), one(cells('Data', 'A9', [['x']])))
      expect(e.message, xml).toContain('named ranges or names that OrgAI cannot keep exactly')
      expect(e.data, xml).toContain(name)
    }
  })

  it('shows exceljs really rewrites a name the check refuses', async () => {
    const wb = await open(await withNames('<definedName name="Plus">Data!$A$1+1</definedName><definedName name="Union">Data!$A$1,Data!$B$1</definedName><definedName name="Scoped" localSheetId="1">Other!$A$1</definedName>'))
    const w = await (await JSZip.loadAsync(Buffer.from(await wb.xlsx.writeBuffer()))).file('xl/workbook.xml')!.async('string')
    expect(w).toMatch(/<definedName name="Plus">Data!\$A\$1<\/definedName>/)
    expect(w).toMatch(/<definedName name="Union">Data!\$A\$1:\$B\$1<\/definedName>/)
    expect(w).toMatch(/<definedName name="Scoped">/)
  })
})

describe('guards that run before the edit', () => {
  it('refuses a package it cannot open and an oversized result', async () => {
    expect((await refusal(Buffer.from('not a zip at all'), one(cells('Data', 'A1', [[1]])))).message).toMatch(/could not open|package|read/i)
  })

  it('refuses a result OrgAI could not open again (an 8 MB limit on XML)', async () => {
    const buf = await basic()
    // 100 cells of 30,000 distinct characters each is 3 MB; 4 calls worth of unique strings do not fit one workbook's XML limit
    const big = (n: number): DocumentEditCell[][] => Array.from({ length: 150 }, (_, r) => [`${r}-${n}-`.padEnd(30_000, String.fromCharCode(97 + ((r + n) % 26)))])
    const e = await refusal(buf, [cells('Data', 'A10', big(1)), cells('Data', 'B10', big(2))])
    expect(e.message).toMatch(/characters of text|too large/)
  }, 60_000)
})
